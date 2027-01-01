function sizeCanvas(element,width,height){
  // Shrink the longer side first to limit memory use during screen rotation.
  if(element.height>height)element.height=height;
  if(element.width!==width)element.width=width;
  if(element.height!==height)element.height=height;
  element.className=height>width?'portrait':'';
}

function shaderError(log){
  console.error(log);
  throw Error('Could not start 3D graphics.');
}

function compile(gl,type,src){
  const shader=gl.createShader(type);gl.shaderSource(shader,src);gl.compileShader(shader);
  if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))shaderError(gl.getShaderInfoLog(shader));
  return shader;
}

const graphicsInterrupted='Graphics interrupted.';
const insufficientGraphicsMemory='Insufficient graphics memory.';
async function upload(gl,id,{nx,ny,nz},reductions){
  // Decompress into depth slabs to avoid a second full copy of the volume.
  const pair=id==='bandRatios';
  const slice=nx*ny*(pair?2:1);
  const {raw,restore}=deltaSlab(slice);
  let z=0,pos=0;
  gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
  const w=nx>>reductions,h=ny>>reductions;
  function check(){
    const error=gl.getError();
    if(error===gl.OUT_OF_MEMORY)throw new RangeError(insufficientGraphicsMemory);
    if(error!==gl.NO_ERROR){
      console.error('WebGL upload error',error);
      throw Error('Could not load the 3D model.');
    }
  }
  gl.texStorage3D(gl.TEXTURE_3D,1,pair?gl.RG8:gl.R8,w,h,nz);
  check();
  const stream=decompress(id).getReader();
  function transfer(){
    if(z+pos/slice>nz)throw Error(modelReadError);
    let bytes=restore(pos);
    for(let i=0;i<reductions;i++)bytes=reduceSlab(bytes,nx>>i,ny>>i,pos/slice,id);
    gl.texSubImage3D(gl.TEXTURE_3D,0,0,0,z,w,h,pos/slice,pair?gl.RG:gl.RED,gl.UNSIGNED_BYTE,bytes);
    z+=pos/slice;pos=0;
  }
  while(true){
    if(stopped||gl.isContextLost()){
      stream.cancel().catch(()=>{});
      throw Error(graphicsInterrupted);
    }
    let chunk;
    try{chunk=await stream.read();}
    catch(error){
      console.error(error);
      throw Error(modelReadError);
    }
    if(chunk.done)break;
    const {value}=chunk;
    let i=0;
    while(i<value.length){
      const n=Math.min(value.length-i,raw.length-pos);
      raw.set(value.subarray(i,i+n),pos);i+=n;pos+=n;
      if(pos===raw.length)transfer();
    }
  }
  if(pos)transfer();
  if(z!==nz)throw Error(modelReadError);
  check();
}

async function createRenderer(gl,compact,reductions,recover){
  function outOfMemory(){
    if(!compact&&!gl.isContextLost()&&recover())stopped=true;
    else fail(insufficientGraphicsMemory,'graphics_memory');
  }
  function program(src){
    const id=gl.createProgram();
    gl.attachShader(id,compile(gl,gl.VERTEX_SHADER,vert));
    gl.attachShader(id,compile(gl,gl.FRAGMENT_SHADER,src));
    gl.linkProgram(id);
    if(!gl.getProgramParameter(id,gl.LINK_STATUS))shaderError(gl.getProgramInfoLog(id));
    const u={id};
    for(let i=0;i<gl.getProgramParameter(id,gl.ACTIVE_UNIFORMS);i++){
      const n=gl.getActiveUniform(id,i).name;u[n]=gl.getUniformLocation(id,n);
    }
    return u;
  }
  gl.disable(gl.DITHER);
  const ray=program(frag),stretch=program(tone),downsample=program(reduce),display=program(finish);
  function texture(target){
    const t=gl.createTexture();
    gl.bindTexture(target,t);
    for(const mode of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(target,mode,gl.CLAMP_TO_EDGE);
    if(target===gl.TEXTURE_3D)gl.texParameteri(target,gl.TEXTURE_WRAP_R,gl.CLAMP_TO_EDGE);
    for(const f of [gl.TEXTURE_MAG_FILTER,gl.TEXTURE_MIN_FILTER])gl.texParameteri(target,f,gl.LINEAR);
    return t;
  }
  gl.useProgram(stretch.id);
  gl.uniform1f(stretch.knee,cfg.knee);
  // Cache the projected bands so display adjustments can reuse the ray integral.
  // WebGL 2 supports RGBA8 buffers with two 16-bit luminance moments per pixel.
  const fbo=gl.createFramebuffer();
  const maxEdge=Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE),...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
  let buffer=[],interactive=null;
  let dims='',full=compact?1500000:9000000,lastToggles=null;
  // Only the ray integral depends on Interpolate. Keep one per setting
  // for the current view, even while a preview uses the drawing buffers.
  const projections=new Map();
  function release(buffers){
    for(const b of buffers)gl.deleteTexture(b.texture);
  }
  function allocate(w,h,preview,projection){
    // Retain only the small interactive targets between turns.
    if(buffer!==interactive)release(buffer);
    if(preview&&interactive){
      if(interactive[0].w===w&&interactive[0].h===h){
        buffer=interactive;
        return false;
      }
      release(interactive);interactive=null;
    }
    buffer=[];
    gl.activeTexture(gl.TEXTURE2);
    function blank(){
      const t=texture(gl.TEXTURE_2D);
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,w,h);
      return {texture:t,w,h,key:''};
    }
    buffer.push(projection??blank(),blank());
    for(let i=2;i<=10;i++){
      w=Math.max(1,Math.ceil(w/2));h=Math.max(1,Math.ceil(h/2));buffer.push(blank());
    }
    if(preview&&!compact)interactive=buffer;
    return true;
  }
  function targetPass(u,i){
    gl.useProgram(u.id);
    if(i==null){
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.viewport(0,0,buffer[1].w,buffer[1].h);gl.uniform2f(u.res,buffer[1].w,buffer[1].h);
    }else{
      const b=buffer[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,b.texture,0);
      gl.viewport(0,0,b.w,b.h);if(u.res)gl.uniform2f(u.res,b.w,b.h);
    }
  }
  function bind(loc,i,unit){
    gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,buffer[i].texture);
    gl.uniform1i(loc,unit);
  }
  const render=()=>gl.drawArrays(gl.TRIANGLES,0,3);
  let toneKey='';
  let fence=null,waiting=null,blockedSince=null,blurReady=false;
  function submit(){
    if(fence)gl.deleteSync(fence);
    fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    blockedSince=null;
    waiting=null;
  }
  function busy(){
    if(!fence||gl.clientWaitSync(fence,0,0)!==gl.TIMEOUT_EXPIRED)return false;
    // Fences throttle submission. WebGL preserves draw order even if a
    // driver never signals one. Count time waiting, excluding idle frames.
    const now=performance.now();
    blockedSince??=now;
    if(now-blockedSince<8000)return true;
    gl.deleteSync(fence);
    fence=null;
    report('gpu_timeout');
    return false;
  }
  // Wait for the projection without blocking input or paint. The same fence
  // gates the next band of the volume and the two JPEG snapshots.
  function waitForProjection(valid=()=>true){
    submit();
    gl.flush();
    const projection=fence;
    waiting=new Promise(resolve=>{
      function check(){
        // A direct export can supersede the screen render between polls.
        if(projection!==fence)return resolve(false);
        const current=valid()&&!stopped&&!document.hidden&&!gl.isContextLost();
        if(current&&busy())return setTimeout(check,4);
        // A suspended or timed-out HDR frame must not gate the next draw.
        if(!current&&fence){gl.deleteSync(fence);fence=null;}
        waiting=null;
        resolve(current);
      }
      setTimeout(check,0);
    });
    return waiting;
  }
  function releaseExport(){
    // Detach the last pass even when the next view comes from the HDR cache.
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,null,0);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    release(buffer);
    buffer=[];dims='';toneKey='';
  }
  function matches(buffer,key,coverage){
    return buffer?.key===key&&buffer.coverage===coverage;
  }
  function draw(scene,options){
    const {preview,hdr,refinePreview,settings,large=true}=options;
    const {yaw,pitch,zoom,center,coverage,colorOn,ev,detail,star,lo,hi,frame,containsStar}=scene;
    const save=!!settings;
    if(stopped||gl.isContextLost())return;
    const cw=stage.clientWidth,ch=stage.clientHeight;
    if(Math.min(cw,ch)<32)return;
    const moving=hdr?.current?280000:360000;
    const edge=Math.max(cw,ch),limit=maxEdge/edge;
    const native=Math.min(limit,devicePixelRatio||1,compact?2:3,Math.sqrt((preview?moving:full)/(cw*ch)));
    const dpr=save&&large&&!compact?Math.min(limit,Math.max(native,3000/edge)):native;
    const oversized=dpr>native;
    const w=Math.max(1,Math.round(cw*dpr)),h=Math.max(1,Math.round(ch*dpr));
    const pose=[zoom,yaw,pitch,...center,...lo,...hi].join(',');
    const projectionKey=(width,height,fast)=>[width,height,fast,pose].join(',');
    const key=projectionKey(w,h,preview);
    const span=frame(h,w);
    // A toggle comparison can include an intermediate, lower-resolution preview.
    const comparison=!save&&hdr?.current?[cw,ch,pose,ev,detail].join(':'):null;
    const view=!preview&&comparison?[comparison,w,h,coverage,star&&containsStar].join(':'):null;
    const toggles=[coverage,colorOn,star&&containsStar].join(',');
    const switched=!save&&lastToggles!==null&&lastToggles!==toggles;
    // Restore a cached HDR image before queuing any GPU work.
    if(view){
      const cached=hdr.current.reuse(view,colorOn);
      if(cached){lastToggles=toggles;return cached;}
    }
    for(const [mode,b] of projections){
      if(b.key===(preview?projectionKey(b.w,b.h,false):key))continue;
      gl.deleteTexture(b.texture);projections.delete(mode);
    }
    const projection=preview?null:projections.get(coverage);
    // A cached projection is enough for an immediate SDR update. HDR still
    // needs a new JPEG, so show a preview while the full image is prepared.
    if(switched&&!preview){
      const ready=view?hdr.current.reusePreview(view,colorOn)
        :matches(buffer[0],key,coverage)||projection;
      if(!ready){
        const displayed=draw(scene,{...options,preview:true,previewFor:view});
        if(displayed!==false)refinePreview(displayed);
        return displayed;
      }
    }
    // Retry with the latest input before spending GPU time on a blocked capture.
    if(!save&&hdr?.current?.encoderBusy(w,h))return false;
    if(!save)lastToggles=toggles;
    const next=[w,h,preview].join(',');
    const current=buffer[0];
    if(projection)projections.delete(coverage);
    if(preview&&current&&current.key===projectionKey(current.w,current.h,false))
      projections.set(current.coverage,buffer.shift());
    // Include the export surface in the allocation check for oversized images.
    if(save)sizeCanvas(canvas,w,h);
    if(dims!==next){
      const allocated=allocate(w,h,preview,projection);
      toneKey='';dims='';
      if(gl.isContextLost())return;
      if(allocated&&gl.getError()===gl.OUT_OF_MEMORY){
        if(save){
          releaseExport();
          if(oversized){
            report('export_fallback');
            return draw(scene,{...options,large:false});
          }
          throw Error(insufficientGraphicsMemory);
        }
        if(!compact&&full>3600000&&!preview){
          report('resolution_reduced');
          full=3600000;
          return draw(scene,options);
        }
        return outOfMemory();
      }
      dims=next;
    }else if(projection){
      if(current.key===key)projections.set(current.coverage,current);
      else gl.deleteTexture(current.texture);
      buffer[0]=projection;
      toneKey='';
    }
    let displayed;
    try{
      displayed=project(scene,{preview,hdr,settings,span,h,key,comparison,view,previewFor:options.previewFor});
    }finally{
      // Both export passes snapshot the canvas before encoding yields.
      // A cached HDR frame can bypass the next WebGL draw entirely.
      if(oversized){
        releaseExport();
        if(hdr?.current)sizeCanvas(canvas,Math.round(cw*native),Math.round(ch*native));
      }
    }
    if(displayed===false){
      waitForProjection();
    }else if(save||!hdr?.current){
      submit();
      if(save)gl.flush();
    }else if(!preview&&native*native*cw*ch>moving){
      // Once the HDR image covers the canvas, prepare the smaller drawing
      // surface for the next gesture without discarding the full projection.
      const frame=fence,presenter=hdr.current;
      displayed.then(()=>{
        if(frame!==fence||hdr.current!==presenter||stopped||!stage.querySelector('img'))return;
        const scale=Math.sqrt(moving/(cw*ch));
        sizeCanvas(canvas,Math.round(cw*scale),Math.round(ch*scale));
      });
    }
    if(stage.inert){
      if(displayed)displayed.then(ready);
      else ready();
    }
    return displayed;
  }
  function ready(){
    // Keep the loader visible until the first frame is on screen.
    if(!stage.inert||stopped||canvas.style.visibility==='hidden')return;
    stage.inert=false;
    $('status').hidden=true;$('hud').hidden=false;document.body.dataset.ready='true';
  }
  function project(scene,{preview,hdr,settings,span,h,key,comparison,view,previewFor}){
    const {axes:[r,v,d],lo,hi,center,coverage,ev,detail,star,colorOn,containsStar}=scene;
    const b=buffer[0];
    if(!matches(b,key,coverage)){
      targetPass(ray,0);
      gl.uniform3fv(ray.clipMin,lo);gl.uniform3fv(ray.clipMax,hi);
      gl.uniform3fv(ray.center,center);gl.uniform3fv(ray.rightAxis,r);gl.uniform3fv(ray.upAxis,v);gl.uniform3fv(ray.eyeDir,d);
      gl.uniform1f(ray.span,span);
      gl.uniform1f(ray.maxCount,preview?144:2048);gl.uniform1f(ray.stepFactor,preview ? .72 : 1.48);
      gl.uniform1i(ray.coverage,coverage);
      // Limit each refinement pass by pixel count. A fast preview can
      // still be followed by a long raycast on a high-resolution display.
      if(!stage.inert&&!preview&&!settings){
        const row=b.partial===key&&b.coverage===coverage?b.row:0;
        const rows=Math.min(h-row,Math.ceil(240000/b.w));
        gl.viewport(0,row,b.w,rows);
        render();
        if(row+rows<h){
          b.key='';b.partial=key;b.row=row+rows;b.coverage=coverage;
          return false;
        }
      }else render();
      b.partial=null;b.key=key;b.coverage=coverage;toneKey='';
    }
    // A blur level spans roughly 0.74 times its pixel spacing in the image.
    const lod=clamp(Math.log2((h/span)*cfg.contrastRadiusLy/.74),3,8);
    const firstLevel=Math.floor(lod);
    if(toneKey!==ev){
      targetPass(stretch,1);bind(stretch.source,0,2);
      gl.uniform1f(stretch.gain,Math.pow(2,ev));render();
      toneKey=ev;
      blurReady=false;
    }
    if(detail>0&&!blurReady){
      for(let i=2;i<=firstLevel+2;i++){
        targetPass(downsample,i);bind(downsample.source,i-1,2);render();
      }
      blurReady=true;
    }
    // Keep the previous frame visible until every row is ready, including in SDR.
    if(canvas.width!==b.w||canvas.height!==h)sizeCanvas(canvas,b.w,h);
    targetPass(display);
    bind(display.source,0,2);bind(display.fullRes,1,3);
    bind(display.blur0,firstLevel+1,4);bind(display.blur1,firstLevel+2,5);
    gl.uniform3fv(display.center,center);gl.uniform3fv(display.rightAxis,r);gl.uniform3fv(display.upAxis,v);
    gl.uniform1f(display.span,span);gl.uniform1i(display.star,star&&containsStar);gl.uniform1i(display.colorOn,colorOn);
    gl.uniform1f(display.frac,lod-firstLevel);gl.uniform1f(display.detail,detail);
    const drawPass=extended=>{
      gl.uniform1i(display.extended,extended);
      if(extended){
        gl.uniform1f(display.exposureGain,Math.pow(2,ev));
        gl.uniform1f(display.knee,cfg.knee);
      }
      render();
    };
    if(settings)return exportJPEG(drawPass,cfg.source,settings(span,lo,hi,containsStar,reductions));
    if(hdr?.current)return hdr.current.present(drawPass,view,colorOn,comparison,
      {previewFor,prepare:waitForProjection});
    drawPass(false);
    hdr?.renderedSDR(preview);
  }
  try{
    gl.activeTexture(gl.TEXTURE0);
    texture(gl.TEXTURE_3D);
    await upload(gl,'data',cfg,reductions);
    gl.activeTexture(gl.TEXTURE1);
    texture(gl.TEXTURE_3D);
    const nSupport=cfg.supportSize;
    await upload(gl,'sampling',{nx:nSupport,ny:nSupport,nz:nSupport},Number(compact));
    gl.activeTexture(gl.TEXTURE6);
    texture(gl.TEXTURE_3D);
    await upload(gl,'bandRatios',{nx:360,ny:360,nz:360},Number(compact));
  }catch(e){
    if(e instanceof RangeError)return outOfMemory();
    throw e;
  }
  gl.useProgram(ray.id);
  gl.uniform1i(ray.chromatic,6);
  gl.uniform1i(ray.tex,0);gl.uniform1i(ray.support,1);
  gl.uniform3fv(ray.bmin,cfg.min);gl.uniform3fv(ray.bmax,cfg.max);
  gl.uniform1f(ray.g,referenceG);
  gl.uniform1f(ray.scale,cfg.emissivityScale*cfg.exposure);
  return {
    draw,
    lost:()=>gl.isContextLost(),
    busy,
    get waiting(){return waiting;}
  };
}
