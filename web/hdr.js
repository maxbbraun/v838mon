// The WebGL canvas remains visible through a transparent HDR highlight layer.
// Copy both inputs before the drawing buffer is discarded. Any failure leaves SDR.
function highRange(onChange){
  if(!window.isSecureContext || !navigator.gpu)return null;
  const range=matchMedia('(dynamic-range: high)');
  let active=null, generation=0;
  async function update(){
    const ticket=++generation;
    active?.close();active=null;
    if(!range.matches || stopped)return;
    const screen=document.createElement('canvas');
    screen.width=screen.height=1;
    screen.setAttribute('aria-hidden','true');
    screen.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    let device,context,image,gains,group,closed=false;
    function close(){
      if(closed)return;
      closed=true;
      screen.remove();
      if(active?.close===close)active=null;
      try{context?.unconfigure();image?.destroy();gains?.destroy();device?.destroy();}catch{}
    }
    try{
      context=screen.getContext('webgpu');
      if(!context?.getConfiguration)return;
      const adapter=await navigator.gpu.requestAdapter();
      if(!adapter||ticket!==generation||stopped)return;
      device=await adapter.requestDevice();
      if(ticket!==generation||stopped)return close();
      device.lost.then(close,close);
      device.addEventListener('uncapturederror',close);
      const format='rgba16float';
      device.pushErrorScope('validation');
      context.configure({device,format,colorSpace:'srgb',alphaMode:'premultiplied',toneMapping:{mode:'extended'}});
      const config=context.getConfiguration();
      const error=await device.popErrorScope();
      if(error||config?.toneMapping?.mode!=='extended'||config.format!==format||
         config.alphaMode!=='premultiplied')return close();
      const module=device.createShaderModule({code:`
        @vertex fn vs(@builtin(vertex_index) i:u32) -> @builtin(position) vec4f {
          let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));
          return vec4f(p[i],0,1);
        }
        @group(0) @binding(0) var inputFrame:texture_2d<f32>;
        @group(0) @binding(1) var gainMap:texture_2d<f32>;
        @fragment fn fs(@builtin(position) p:vec4f) -> @location(0) vec4f {
          let extra=textureLoad(gainMap,vec2i(p.xy),0).r;
          // Leave unchanged pixels on the original SDR surface. Only replace
          // highlights, avoiding any blending in gamma-encoded space.
          if(extra==0.){return vec4f(0.);}
          let c=textureLoad(inputFrame,vec2i(p.xy),0).rgb;
          // One common gain on linear light keeps all RGB ratios fixed.
          let linear=select(c/12.92,pow((c+.055)/1.055,vec3f(2.4)),c>vec3f(.04045));
          // Limit all three channels together before a display can clip the
          // strongest one. Only the stellar core requests more than 35% gain.
          let peak=max(linear.r,max(linear.g,linear.b));
          let ceiling=1.20+.80*smoothstep(.35,1.,extra);
          let light=linear*min(1.+extra,ceiling/max(peak,1e-6));
          let result=select(12.92*light,1.055*pow(light,vec3f(1./2.4))-.055,light>vec3f(.0031308));
          return vec4f(result,1.);
        }`});
      const pipeline=await device.createRenderPipelineAsync({layout:'auto',
        vertex:{module,entryPoint:'vs'},fragment:{module,entryPoint:'fs',targets:[{format}]}});
      if(closed||ticket!==generation||stopped)return close();
      function captureGain(){
        try{
          const {width,height}=canvas;
          if(!image||screen.width!==width||screen.height!==height){
            image?.destroy();gains?.destroy();
            sizeCanvas(screen,width,height);
            const allocate=()=>device.createTexture({size:[width,height],format:'rgba8unorm',
              usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT});
            image=allocate();gains=allocate();
            group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
              {binding:0,resource:image.createView()},{binding:1,resource:gains.createView()}]});
          }
          device.queue.copyExternalImageToTexture({source:canvas},{texture:gains,colorSpace:'srgb'},[width,height]);
        }catch{close();}
      }
      function show(){
        try{
          const {width,height}=canvas;
          device.queue.copyExternalImageToTexture({source:canvas},{texture:image,colorSpace:'srgb'},[width,height]);
          const encoder=device.createCommandEncoder();
          const pass=encoder.beginRenderPass({colorAttachments:[{view:context.getCurrentTexture().createView(),
            loadOp:'clear',clearValue:[0,0,0,0],storeOp:'store'}]});
          pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.draw(3);pass.end();
          device.queue.submit([encoder.finish()]);
          if(!screen.isConnected)stage.append(screen);
        }catch{close();}
      }
      active={show,captureGain,close};
      onChange();
    }catch{close();}
  }
  range.addEventListener('change',update);
  const ready=update();
  return {ready,get current(){return active;},stop(){++generation;range.removeEventListener('change',update);active?.close();}};
}
