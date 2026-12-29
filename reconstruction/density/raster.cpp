#include <algorithm>
#include <cmath>
#include <cstddef>
#include <vector>
using namespace std;
using idx=ptrdiff_t;
inline float lin(float a,float b,float t){return a+t*(b-a);}

// Resample telescope rays [y, x, z] onto a Cartesian grid [z, y, x].
// The display grid averages F814W emissivity toward +z over each depth block.
extern "C" void rasterVolume(const float *field,int n,int nz,float W,float H,float lo,float D,
                             float *vol,float *web,int depthBlock){
 float dx=W/n,dz=H/nz,half=(n-1)*.5f;
 // Each plane has one depth and perspective scale for every sightline.
 struct Depth{float z,z2,scale;};
 vector<Depth> depth(nz);
 for(int k=0;k<nz;k++){
  float z=fmaf(k+.5f,dz,lo);
  depth[k]={z,z*z,1.f-z/D};
 }
 #pragma omp parallel for schedule(dynamic,1) num_threads(12)
 for(int iy=0;iy<n;iy++){
  float y=(iy-half)*dx;
  for(int ix=0;ix<n;ix++){
   float x=(ix-half)*dx,q2=x*x+y*y;
   for(int iz=0;iz<nz;iz++){
    auto [z,z2,scale]=depth[iz];
    // Clamp to the field before interpolation to avoid extrapolating at a coarse edge.
    float sx=clamp((ix-half)/scale+half,0.f,n-1.f),sy=clamp((iy-half)/scale+half,0.f,n-1.f);
    int X=clamp(int(sx),0,n-2),Y=clamp(int(sy),0,n-2);
    const float *src=field+(idx(Y)*n+X)*nz+iz;
    float d=lin(lin(src[0],src[nz],sx-X),lin(src[n*nz],src[(n+1)*nz],sx-X),sy-Y);
    vol[(idx(iz)*n+iy)*n+ix]=d;
    if(d<=1.e-10f)continue;
    // Inverse-square illumination and Henyey–Greenstein scattering with g = 0.56.
    float R=q2+z2,b=1.3136f-1.12f*z/sqrtf(R);
    float J=.6864f*d/(b*sqrtf(b)*R);
    web[(idx(iz/depthBlock)*n+iy)*n+ix]+=J/depthBlock;
   }
  }
 }
}
