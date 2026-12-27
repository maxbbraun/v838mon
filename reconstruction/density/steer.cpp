// A local continuation direction across the constant-travel-time surfaces.
// Coordinates in cells. Two symmetric samples cancel a linear ramp exactly.
#include <cmath>
#include <algorithm>
#include <cstddef>
using namespace std;
inline float mix3(float a,float b,float w){return a+w*(b-a);}
extern "C" void steer(const float *in,float *out,int n,int nz,float W,float H,float zmin,float skew,float strength,float step) {
 const float dx=W/n,dz=H/nz,c=(n-1)*.5f;
 const ptrdiff_t stride=ptrdiff_t(n)*nz;
 #pragma omp parallel for schedule(dynamic,5) num_threads(9)
 for(int j=0;j<n;j++)for(int i=0;i<n;i++){
  float x=(i-c)*dx, y=(j-c)*dx, r2=x*x+y*y;
  ptrdiff_t base=j*stride+i*nz;
  auto interp=[&](float u,float v,float w){
   u=clamp(u,0.f,n-1.f);v=clamp(v,0.f,n-1.f);w=clamp(w,0.f,nz-1.f);
   int ix=min(int(u),n-2),iy=min(int(v),n-2),iz=min(int(w),nz-2);
   u-=ix;v-=iy;w-=iz;
   const float *t=in+iy*stride+ix*nz+iz;
   auto row=[&](const float*p){return mix3(mix3(p[0],p[1],w),mix3(p[nz],p[nz+1],w),u);};
   return mix3(row(t),row(t+stride),v);
  };
  for(int k=0;k<nz;k++){
   float z=zmin+dz*(k+.5f);
   float s=sqrtf(r2+z*z)-z;
   float a=skew*s*(dx/dz),u=step/sqrtf(1.e-8f+r2+a*a);
   float xi=x*u,yj=y*u,zk=-a*u;
   float l=interp(i+xi,j+yj,k+zk),r=interp(i-xi,j-yj,k-zk);
   out[base+k]=mix3(in[base+k],.5f*(l+r),strength);
  }
 }
}
