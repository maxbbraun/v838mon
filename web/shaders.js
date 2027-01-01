const vert=`#version 300 es
void main() {
  vec2 pos=vec2(gl_VertexID==1 ? 3.0:-1.0, gl_VertexID==2 ? 3.0:-1.0);
  gl_Position=vec4(pos,0,1);
}`;
// Store log luminance in two bytes and two log band ratios in the other two.
// Channel gains follow F814W, F606W, F435W order. See tests/optics.py.
const bandCodec=`
const vec3 bandGain=vec3(${cfg.bandGain.join(',')});
const vec3 yweights=vec3(.2126,.7152,.0722);
vec3 relativeColor(vec2 ba){
  return vec3(1.,exp((ba*255.-128.)/112.))*bandGain;
}
vec4 packLight(vec3 bands){
  float y=dot(bands,yweights);
  vec2 ratio=(clamp(log(max(bands.gb,vec2(1.e-18))/max(bands.r,1.e-18)*(1./bandGain.gb)),-1.12,1.12)*112.+128.)/255.;
  float v=floor(clamp(log2(1.+4096.*y)/24.,0.,1.)*65535.+.5);
  return vec4(floor(v/256.)/255.,mod(v,256.)/255.,ratio);
}
`;
// The stored emissivity uses F814W as the reference for both other bands.
const [referenceG,...otherG]=cfg.g;
const phaseTerms=(bands,term)=>bands.map(g=>term(g).toFixed(8)).join(',');
const frag=`#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler3D tex;
uniform highp sampler3D support,chromatic;
${bandCodec}
uniform vec3 bmin,bmax,center,rightAxis,upAxis,eyeDir;
uniform vec3 clipMin,clipMax;
uniform vec2 res;
uniform float span,scale,maxCount,stepFactor;
uniform float g;
const vec3 phaseNumerator=vec3(${phaseTerms(cfg.g,g=>1-g*g)});
uniform bool coverage;
out vec4 outColor;
float noise(vec2 p) {
  return fract(52.9829189*fract(dot(p, vec2(.06711056,.00583715))));
}
// Decode cube-root emissivity at each voxel before trilinear interpolation.
float voxel(ivec3 i){
  float v=texelFetch(tex,i,0).r;
  return v*v*v;
}
float sampleJ(vec3 st,ivec3 size){
  vec3 p=clamp(st*vec3(size)-.5,vec3(0),vec3(size-1));
  ivec3 i=min(ivec3(p),size-2);
  vec3 f=p-vec3(i);
  float a=mix(voxel(i),voxel(i+ivec3(1,0,0)),f.x);
  float b=mix(voxel(i+ivec3(0,1,0)),voxel(i+ivec3(1,1,0)),f.x);
  float c=mix(voxel(i+ivec3(0,0,1)),voxel(i+ivec3(1,0,1)),f.x);
  float d=mix(voxel(i+ivec3(0,1,1)),voxel(i+ivec3(1,1,1)),f.x);
  return mix(mix(a,b,f.y),mix(c,d,f.y),f.z);
}
void main(){
  vec2 uv=(gl_FragCoord.xy-.5*res)/res.y;
  vec3 offset=rightAxis*uv.x+upAxis*uv.y;
  vec3 origin=center+span*offset;
  vec3 invD=1./mix(eyeDir,vec3(1e-8),lessThan(abs(eyeDir),vec3(1e-8)));
  // Intersect the retained box in light-years. The sampling grid never moves.
  if(any(lessThanEqual(clipMax,clipMin))){
    outColor=packLight(vec3(0.));return;
  }
  vec3 a=(clipMin-origin)*invD,b=(clipMax-origin)*invD;
  vec3 back=min(a,b),front=max(a,b);
  float nearT=max(back.x,max(back.y,back.z)),farT=min(front.x,min(front.y,front.z));
  vec3 totals=vec3(0);
  if(farT>nearT){
    vec3 ext=bmax-bmin;
    vec3 dp=eyeDir/ext;
    ivec3 size=textureSize(tex,0);
    vec3 vox=abs(dp)*vec3(size);
    float speed=max(vox.x,max(vox.y,vox.z));
    bool axial=maxCount>500. && max(abs(eyeDir.x),max(abs(eyeDir.y),abs(eyeDir.z)))>.9999999;
    float count=clamp(axial?floor((farT-nearT)*speed+.5):ceil((farT-nearT)*speed*stepFactor),1.,maxCount);
    // Aim for two samples per voxel when displaying the sampling mask.
    if(coverage&&maxCount>500.)count=max(count,min(maxCount,ceil(2.*(farT-nearT)*speed)));
    float dt=(farT-nearT)/count;
    float t0=nearT+dt*(.5+(noise(gl_FragCoord.xy)-.5)*(maxCount<500.?.94:0.));
    vec3 tc0=(origin+eyeDir*t0-bmin)/ext;
    vec3 delta=dt*dp;
    for(int i=0;i<2048;i++){
      if(float(i)>=count) break;
      vec3 st=tc0+float(i)*delta;
      // With interpolation off, skip unobserved samples before reading the dust grid.
      float weight=coverage?min(1.,2.3*textureLod(support,st,0.).r):1.;
      if(weight<=0.)continue;
      float code=textureLod(tex,st,0.).r;
      if(code<=0.)continue;
      vec3 p=origin+eyeDir*(t0+float(i)*dt);
      float r=length(p);
      float j=maxCount<500.?code*code*code:sampleJ(st,size);
      j*=weight;
      // The grid includes scattering toward Earth in F814W. For each band,
      // multiply by the ratio of the new phase function to that reference.
      float mu=clamp(dot(p/max(r,1e-7),eyeDir),-1.,1.);
      vec3 denom=vec3(1.+g*g,${phaseTerms(otherG,g=>1+g*g)})
                -vec3(2.*g,${phaseTerms(otherG,g=>2*g)})*mu;
      float base=1.+g*g-2.*g*p.z/max(r,1e-7);
      vec3 rel=base/denom;
      vec2 logOffset=(textureLod(chromatic,st,0.).rg*255.-128.)/160.;
      vec3 band=vec3(1.,exp(logOffset))*bandGain;
      totals+=j*band*((phaseNumerator/phaseNumerator.r)*rel*sqrt(rel));
    }
    totals*=scale*dt;
  }
  outColor=packLight(totals);
}`;
const head=`#version 300 es
precision highp float;
precision highp sampler2D;
out vec4 outColor;
float decode(vec2 p){return dot(p,vec2(256.,1.))/257.;}
vec2 encode(float v){float x=floor(clamp(v,0.,1.)*65535.+.5);return vec2(floor(x/256.),mod(x,256.))/255.;}
// Interpolate in high precision. Hardware filtering can round the high
// and low bytes of a luminance moment independently.
vec4 decodedBilinear(sampler2D src,vec2 uv) {
  ivec2 n=textureSize(src,0);
  vec2 p=clamp(uv*vec2(n)-0.5,vec2(0),vec2(n-1));
  ivec2 i=ivec2(floor(p)),j=min(i+1,n-1);
  vec2 f=fract(p);
  return mix(mix(texelFetch(src,i,0),texelFetch(src,ivec2(j.x,i.y),0),f.x),mix(texelFetch(src,ivec2(i.x,j.y),0),texelFetch(src,j,0),f.x),f.y);
}
vec2 unpackPair(vec4 v){return vec2(decode(v.rg),decode(v.ba));}
vec4 packPair(vec2 v){return vec4(encode(v.r),encode(v.g));}
`;
const displayCurve=`
float stretchLight(float y,float knee){
  return max(0.,asinh(knee*y)/asinh(knee)-.027);
}`;
const tone=head+displayCurve+`
uniform sampler2D source;
uniform float knee,gain;
void main(){
  float y=(exp2(24.*decode(texelFetch(source,ivec2(gl_FragCoord.xy),0).rg))-1.)*(gain/4096.);
  float v=stretchLight(y,knee);
  // Roll the highlights smoothly toward white.
  const float shoulder=.87,width=1.-shoulder;
  if(v>shoulder)v=shoulder+width*(1.-exp(-(v-shoulder)/width));
  outColor=packPair(vec2(v,v*v));
}`;
// Reduce luminance and its square together to estimate local variance at each scale.
const reduce=head+`
uniform sampler2D source;
uniform vec2 res;
void main(){
  vec2 st=gl_FragCoord.xy/res,stepUV=(5./3.)/vec2(textureSize(source,0));
  vec4 m=vec4(0);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
    float a=(i==0?.625:.1875)*(j==0?.625:.1875);
    m+=a*decodedBilinear(source,st+vec2(float(i),float(j))*stepUV);
  }
  outColor=packPair(unpackPair(m));
}`;
const finish=head+bandCodec+displayCurve+`
uniform sampler2D source,fullRes,blur0,blur1;
uniform vec3 center,rightAxis,upAxis;
uniform vec2 res;
uniform float span,frac,detail;
uniform bool star,colorOn,extended;
uniform float exposureGain,knee;
// Boost the difference from the local mean. The variance guard suppresses
// near-uniform regions and tempers strong edges. Limit the change near black and white.
float localContrast(float lum,vec2 moments,float core){
  float variance=max(0.,moments.y-moments.x*moments.x);
  float guard=smoothstep(.003*.003,.012*.012,variance)/(1.+variance/(.185*.185));
  float gate=smoothstep(.008,.083,lum),attenuation=.12+.88*smoothstep(.21,.68,core);
  float boost=detail*(lum-moments.x)*guard*gate*attenuation;
  float cap=max(.001,min(.23,boost>0.?.78*(1.-lum):.84*lum));
  return lum+cap*tanh(boost/cap);
}
void main(){
  vec2 pixel=gl_FragCoord.xy;
  vec2 st=pixel/res,uv=(pixel-.5*res)/res.y;
  float lum=decode(texelFetch(fullRes,ivec2(pixel),0).rg);
  // Evaluate the palette at a fixed reference luma, independent of display tone.
  vec4 light=texelFetch(source,ivec2(pixel),0);
  vec2 x=log(relativeColor(light.ba).gb);
  float y=(exp2(24.*decode(light.rg))-1.)/4096.;
  float referenceLuma=pow(max(asinh(176.*y)/asinh(176.),0.),1./1.022)*1.035-.003;
  float t=sqrt(clamp(referenceLuma,.15,.8));
__COEFFICIENTS__
  vec2 logRatios=(offset+t*slope)*vec2(1.09,1.45);
  vec3 hue=vec3(1.,exp(clamp(logRatios,-1.3,1.3)));
  vec2 starXY=-vec2(dot(center,rightAxis),dot(center,upAxis))/span;
  float core=length(uv-starXY)*span;
  if(detail>0.&&lum>.008){
    vec2 moments=unpackPair(mix(decodedBilinear(blur0,st),decodedBilinear(blur1,st),frac));
    lum=localContrast(lum,moments,core);
  }
  vec3 rgb=hue*(lum/dot(hue,yweights));
  // Increase saturation at fixed luma, stopping before a channel goes negative.
  float lowest=min(rgb.r,min(rgb.g,rgb.b));
  float saturation=min(1.66,lum/max(1.e-8,lum-lowest));
  rgb=mix(vec3(lum),rgb,saturation);
  float weight=0.;
  if(extended){
    float flux=smoothstep(0.,1.,stretchLight(y*exposureGain,knee));
    weight=smoothstep(0.,1.,lum)*flux;
  }
  if(star){
    // The star marker is illustrative. Its diffraction spikes stay fixed in
    // screen coordinates and its size is capped to keep nearby dust visible.
    float pp=min(res.y*.0085,max(.64,res.y*.0932938/span));
    vec2 xy=(uv-starXY)*res.y/pp;
    float r=length(xy);
    if(r<96.){
      vec2 ax=abs(mat2(.9063078,-.4226183,.4226183,.9063078)*xy);
      float q=min(ax.x,ax.y);
      float s=1.39*(.106+.07*exp(-r/10.));
      float sig=sqrt(s*s+1./(12.*pp*pp));
      float line=exp(-.5*q*q/(sig*sig))*s/sig+.10*exp(-q/(.35*1.39));
      line*=.15*exp(-pow(r/28.05,3.));
      float halo=.965*exp(-.5*pow(r/6.23,1.69));
      float disc=exp(-.5*pow(r/(.76*2.13),3.875));
      if(extended)weight=mix(weight,1.,min(1.,disc*1.05));
      rgb=mix(rgb*(1.-.92*halo)+halo*vec3(1.005,.015,.065),vec3(1.),disc);
      rgb+=line*vec3(1.,.093,.048)+(.48*line*exp(-r/6.3))*vec3(.8,1.72,1.12);
    }
  }
  if(!colorOn) rgb=vec3(dot(clamp(rgb,0.,1.),yweights));
  // The HDR gain map stores a fraction of the available stops.
  if(extended)rgb=vec3(weight);
  outColor=vec4(rgb,1.);
}`;
