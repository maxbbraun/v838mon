#include <algorithm>
#include <cmath>
#include <cstddef>
using namespace std;
using idx=ptrdiff_t;
inline float lin(float a,float b,float t){return a+t*(b-a);}
// Resample telescope rays [y, x, z] onto a Cartesian grid [z, y, x].
// Both projections use the Henyey–Greenstein phase function with g = 0.56.
// The front image uses finite-distance rays. Web emissivity uses parallel rays toward +z.
extern "C" void raster(const float *field,int n,int nz,float W,float H,float lo,float D,float *vol,float *web,float *front,int xy,int zz){
 float dx=W/n,dz=H/nz,half=(n-1)*.5f;
 int stride=n/xy;
 #pragma omp parallel for schedule(dynamic,1) num_threads(12)
 for(int ty=0;ty<stride;ty++){
  for(int iy=ty*xy;iy<(ty+1)*xy;iy++){
   float y=(iy-half)*dx;
   for(int ix=0;ix<n;ix++){
    float x=(ix-half)*dx,q2=(x*x+y*y),q=sqrtf(1.f+q2/(D*D));
    float *f=front+iy*n+ix;
    const float *p=field+(idx(iy)*n+ix)*nz;
    for(int iz=0;iz<nz;iz++){
     float z=lo+(iz+.5f)*dz;
     float a=1.f-z/D;
     float r2=q2*a*a+z*z,r=sqrtf(r2);
     if(p[iz]>1e-10f){
      float mu=(z-q2*a/D)/(q*r),b=1.3136f-1.12f*mu;
      *f+=p[iz]*.6864f*q*dz/(r2*b*sqrtf(b));
     }
     // Clamp to the field before interpolation to avoid extrapolating at a coarse edge.
     float sx=clamp((ix-half)/a+half,0.f,n-1.f),sy=clamp((iy-half)/a+half,0.f,n-1.f);
     int X=clamp(int(sx),0,n-2),Y=clamp(int(sy),0,n-2);
     const float *src=field+(idx(Y)*n+X)*nz+iz;
     float d=lin(lin(src[0],src[nz],sx-X),lin(src[n*nz],src[(n+1)*nz],sx-X),sy-Y);
     vol[(idx(iz)*n+iy)*n+ix]=d;
     if(d<=1.e-10f)continue;
     float R=q2+z*z,b=1.3136f-1.12f*z/sqrtf(R);
     float J=.6864f*d/(b*sqrtf(b)*R);
     web[(idx(iz/zz)*stride+ty)*stride+ix/xy]+=J/(xy*xy*zz);
    }
   }
  }
 }
}
