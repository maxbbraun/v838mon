// Each displayed brightness map is a linear combination of single-band,
// time-resolved responses. Combine before normalizing by the unit signal.
#include "vol.cpp"
extern "C" void combineRows(System *m, int k, const float *coeff){
 int original=m->k;
 vector<Response> rows(m->nb*k);
 #pragma omp parallel for num_threads(10) schedule(dynamic,32)
 for(int b=0;b<m->nb;b++){
  for(int t=0;t<k;t++){
   auto& row=rows[b*k+t];
   const float *w=coeff+t*original;
   int first=m->nz,last=0;
   for(int h=0;h<original;h++){
    if(!w[h])continue;
    auto& r=m->tbl[b*original+h];
    if(!r.len)continue;
    first=min(first,r.start);last=max(last,r.start+r.len);
   }
   if(last<=first)continue;
   row.start=first;row.len=last-first;row.a.resize(row.len,0.f);
   double total=0,ss=0,mass=0;
   for(int h=0;h<original;h++){
    if(!w[h])continue;
    auto& r=m->tbl[b*original+h];if(!r.len)continue;
    mass+=w[h]*r.mass;
    for(int j=0;j<r.len;j++)row.a[r.start-first+j]+=w[h]*r.sum*r.a[j];
   }
   for(double x:row.a){total+=x;ss+=x*x;}
   row.sum=total;row.mass=mass;row.scale=total*total/ss;
   for(auto &x:row.a)x/=total;
  }
 }
 for(auto &addr:m->address)addr=addr/original*k;
 m->k=k;m->tbl.swap(rows);
}
// Native-grid sensitivity of fitted cells, averaged only for display.
// Output remains in ray coordinates until resampling.
extern "C" void sensitivity(System *m,const float *w,float *out,int xy,int zz){
 int n=m->n,nz=m->nz,k=m->k,ny=n/xy;
 vector<float> inv(m->tbl.size());
 for(size_t i=0;i<inv.size();i++){
  auto &r=m->tbl[i];if(r.len)inv[i]=1.f/(*max_element(r.a.begin(),r.a.end()));
 }
 #pragma omp parallel for num_threads(10) schedule(dynamic,1)
 for(int y=0;y<ny;y++){
  vector<float> u(nz);
  for(int i=y*xy;i<(y+1)*xy;i++)for(int j=0;j<n;j++){
   fill(u.begin(),u.end(),0.f);
   int p=i*n+j,a=m->address[p];
   for(int h=0;h<k;h++){
    float val=w[p*k+h];if(val<=0.f)continue;
    auto &r=m->tbl[a+h];val*=inv[a+h];
    for(int z=0;z<r.len;z++)u[z+r.start]=max(u[z+r.start],val*r.a[z]);
   }
   for(int z=0;z<nz;z+=zz){
    float v=0;for(int q=0;q<zz;q++)v+=u[z+q];
    out[(idx(z/zz)*ny+y)*ny+j/xy]+=v/(xy*xy*zz);
   }
  }
 }
}
