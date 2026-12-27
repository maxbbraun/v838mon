#include <cmath>
#include <algorithm>
#include <vector>
#include <cstddef>
using namespace std;
using idx=ptrdiff_t;
constexpr int threads=12;
inline float sat(float x){return fminf(1.f,fmaxf(0.f,x));}
inline float ease(float x){float t=sat(x);return t*t*(3-2*t);}
inline float lerp(float a,float b,float t){return a+t*(b-a);}
inline double phase(double mu,double g){double den=1+g*g-2*g*mu;return (1-g*g)/(den*sqrt(den));}
// Each row stores the illuminated interval and normalized depth weights.
// sum is the unit-density signal, mass the fraction of the pulse inside the grid.
struct Response{
 int start,len;
 float sum,scale,mass;
 vector<float> a;
};
struct System{
 int n,nz,k,nb;
 float dx,dz,lo;
 vector<Response> tbl;
 vector<int> address;
};
extern "C" System *setup(int n,int nz,float width,float depth,float lo,float D,int k,int nb,int nd,float *days,float *mix,float *cr,float *cv,float *cb,float gr,float gv){
 auto *sys=new System{n,nz,k,nb,width/n,depth/nz,lo};
 sys->tbl.resize(nb*k);
 sys->address.resize(n*n);
 double dr=width*.71/nb;
 for(int j=0;j<n;j++)for(int i=0;i<n;i++){
  double x=(i-.5*(n-1))*sys->dx,y=(j-.5*(n-1))*sys->dx;
  sys->address[j*n+i]=k*min(nb-1,int(sqrt(x*x+y*y)/dr));
 }
 double dz=sys->dz;
 auto cdf=[&](float *c,double d){
  if(d<=0)return 0.;
  if(d>=nd)return 1.;
  int i=int(d);return c[i]+(d-i)*(c[i+1]-c[i]);
 };
 #pragma omp parallel for schedule(dynamic,16) num_threads(threads)
 for(int a=0;a<nb;a++){
  double rho=dr*(a+.5),u=rho/D,q=sqrt(1+u*u);
  // Observer at (0,0,D), (x,y) are transverse coordinates at the star's distance.
  auto event=[&](double z){double h=(D-z)*u,r=sqrt(z*z+h*h);return (r-z+(D-z)*(q-1))*365.25;};
  auto delayZ=[&](double d){double s=d/365.25;return D-s*(2*D+s)/(2*q*(s+D*(1-1/q)));};
  for(int t=0;t<k;t++){
   Response &R=sys->tbl[a*k+t];
   double tmax=days[t],tmin=days[t]-nd;
   double zmin=delayZ(tmax),zmax=(tmin>0)?delayZ(tmin):1e6;
   int z0=clamp((int)floor((zmin-lo)/dz),0,nz);
   int z1=clamp((int)ceil((zmax-lo)/dz),0,nz);
   R.start=z0;R.len=z1-z0;R.sum=R.scale=R.mass=0;
   if(R.len<=0)continue;
   R.a.resize(R.len,0.f);
   double total=0,sq=0,mass=0;
   for(int z=z0;z<z1;z++){
    const int sub=clamp(int(ceil(dz/.012)),2,64);
    double v=0;
    for(int h=0;h<sub;h++){
     double za=lo+(z+double(h)/sub)*dz,zb=za+dz/sub;
     double da=tmax-event(za),db=tmax-event(zb);
     if(da>=nd||db<=0)continue;
     bool blue=mix[t]<0;
     double dc1=blue?0.:(1-mix[t])*(cdf(cr,db)-cdf(cr,da));
     double dc2=blue?(cdf(cb,db)-cdf(cb,da)):mix[t]*(cdf(cv,db)-cdf(cv,da));
     mass+=dc1+dc2;
     double zz=.5*(max(za,zmin)+min(zb,zmax)),hat=(D-zz)*u,r=sqrt(zz*zz+hat*hat);
     double mu=(zz-u*hat)/(q*r);
     // Convert excess path length to distance along the ray. mu is the scattering cosine.
     v+=(dc1*phase(mu,gr)+dc2*phase(mu,blue?.64:gv))/(r*r*max(1.e-12,1-mu));
    }
    R.a[z-z0]=float(v);total+=v;sq+=v*v;
   }
   if(total>1.e-13){
    R.sum=total;R.mass=mass;R.scale=total*total/sq;
    for(auto &v:R.a)v/=total;
   }else R.len=0;
  }
 }
 return sys;
}
extern "C" void destroy(System *m){delete m;}
extern "C" void norm(System *m,float *out,float *rel){
 int k=m->k;
 #pragma omp parallel for schedule(static) num_threads(threads)
 for(int i=0;i<m->n*m->n;i++)for(int h=0;h<k;h++){
  auto &r=m->tbl[m->address[i]+h];
  out[i*k+h]=r.sum;rel[i*k+h]=r.mass;
 }
}
// Row-scaled simultaneous algebraic update, relaxed at low-confidence pixels.
// Results are clipped to the nonnegative orthant. A constant field is a fixed point for
// matching observations, including finite pulse overlap and arbitrarily large gaps.
extern "C" void fit(System *m,float *x,float *obs,float *wt,float rate,int mode,float *out,int radius,float blend){
 const int nz=m->nz,k=m->k,nn=m->n*m->n;
 #pragma omp parallel num_threads(threads)
 {
  vector<float> sums(nz),increments(nz),smoothin(nz),tmp(nz);
  auto tent=[&](const float *u,float *v){
   float inv=1.f/(radius+1);
   // Forward and reverse box filters give a triangular kernel.
   float q=0.f;
   for(int j=0;j<nz;j++){
    q+=u[j];if(j>radius)q-=u[j-radius-1];
    tmp[j]=q*inv;
   }
   q=0.f;
   for(int j=nz-1;j>=0;j--){
    q+=tmp[j];if(j+radius+1<nz)q-=tmp[j+radius+1];
    v[j]=q*inv;
   }
  };
  #pragma omp for schedule(dynamic,96)
  for(int i=0;i<nn;i++){
   float *p=x+idx(i)*nz;int first=nz,last=0;
   if(mode!=0){fill(sums.begin(),sums.end(),0);fill(increments.begin(),increments.end(),0);}
   for(int h=0;h<k;h++){
    auto &R=m->tbl[m->address[i]+h];int k0=i*k+h;
    float u=0.f;
    if(mode!=0 && wt[k0]<=0.f)continue;
    const float *a=R.a.data();
    const float *r=p+R.start;
    for(int j=0;j<R.len;j++)u+=r[j]*a[j];
    if(!mode){out[k0]=u*R.sum;continue;}
    if(R.len==0)continue;
    float v=obs[k0]-u;
    float w=wt[k0]*R.scale;
    first=min(first,R.start);last=max(last,R.start+R.len);
    for(int j=0;j<R.len;j++){
     float f=a[j]*w;
     increments[R.start+j]+=v*f;sums[R.start+j]+=f;
    }
   }
   if(mode && radius>0 && first<last){
    tent(increments.data(),smoothin.data());
    first=max(first-radius,0);last=min(last+radius,nz);
    for(int j=first;j<last;j++)increments[j]=lerp(increments[j],smoothin[j],blend);
    tent(sums.data(),smoothin.data());
    for(int j=first;j<last;j++)sums[j]=lerp(sums[j],smoothin[j],blend);
   }
   if(mode!=0)for(int j=first;j<last;j++){
    float update=increments[j]/max(1.f,sums[j]);
    p[j]=max(0.f,p[j]+rate*update);
   }
  }
 }
}
extern "C" void smooth(System *m,float *x,float *lap,float *dst,float c1,float c2,float decay,float zrel){
 // L is neighbor mean minus center. The two terms penalize gradient and curvature.
 const int n=m->n,nz=m->nz;const idx stride=idx(n)*nz;
 float a=zrel*m->dx*m->dx/(m->dz*m->dz);
 float wx=1/(4+2*a),wz=a*wx;
 for(int pass=0;pass<2;pass++){
  float *base=pass?lap:x,*out=pass?dst:lap;
  #pragma omp parallel for schedule(static) num_threads(threads)
  for(int y=0;y<n;y++)for(int i=0;i<n;i++){
   idx p=(idx(y)*n+i)*nz;
   float *b=base+p,*to=out+p;
   float *u=(y==0?b:b-stride),*d=(y==n-1?b:b+stride),*l=(i==0?b:b-nz),*r=(i==n-1?b:b+nz);
   for(int z=0;z<nz;z++){
    float L=wx*(u[z]+d[z]+l[z]+r[z])+wz*(b[max(0,z-1)]+b[min(nz-1,z+1)])-b[z];
    if(pass==0)to[z]=L;
    else to[z]=max(0.f,(1-decay)*x[p+z]+c1*b[z]-c2*L);
   }
  }
 }
}
extern "C" void expand(const float *a,int n,int nz,float *b,int w,int wz){
 #pragma omp parallel for schedule(static) num_threads(threads)
 for(int j=0;j<w;j++)for(int i=0;i<w;i++){
  float x=clamp((i+.5f)*n/w-.5f,0.f,n-1.f),y=clamp((j+.5f)*n/w-.5f,0.f,n-1.f);
  int ix=min(n-2,int(x)),iy=min(n-2,int(y));float tx=x-ix,ty=y-iy;
  const float *p=a+(idx(iy)*n+ix)*nz;
  float *q=b+(idx(j)*w+i)*wz;
  for(int z=0;z<wz;z++){
   float f=clamp((z+.5f)*nz/wz-.5f,0.f,nz-1.f);int iz=min(nz-2,int(f));float t=f-iz;
   auto get=[&](int dy){const float *v=p+idx(dy)*n*nz+iz;
    return lerp(lerp(v[0],v[1],t),lerp(v[nz],v[nz+1],t),tx);};
   q[z]=lerp(get(0),get(1),ty);
  }
 }
}
// Smooth boundary apodization tied to Cartesian field limits and the masked stellar core.
extern "C" void window3(float *v,int n,int nz,float W,float H,float lo){
 #pragma omp parallel for schedule(static) num_threads(threads)
 for(int j=0;j<n;j++)for(int i=0;i<n;i++){
  float x=(i+.5f-n*.5f)*(W/n),y=(j+.5f-n*.5f)*(W/n),p=x*x+y*y;
  float radial=ease((.47f*W-sqrtf(p))/1.44f);
  float *b=v+(idx(j)*n+i)*nz;
  for(int k=0;k<nz;k++){
   float z=lo+(k+.5f)*H/nz,r=sqrtf(p+z*z);
   b[k]*=radial*ease((r-.195f)/.21f)*ease((z-lo)/3.05f)*ease((lo+H-z)/2.7f);
  }
 }
}
