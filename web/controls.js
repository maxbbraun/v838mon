const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));

function createControls(renderer,prior,hdr=null){
  const D=Math.PI/180;
  const bounds=cfg.max.map((x,i)=>x-cfg.min[i]);
  const presets={earth:[0,0],oblique:[-35,-12],side:[90,0]};
  const home=[0,0,0]; // V838 Monocerotis is the origin of the dust grid.
  let center=home.slice();
  let yaw=0,pitch=0,zoom=1,star=cfg.star??true,coverage=false,colorOn=true,ev=0;
  const defaultDetail=cfg.detail;
  let detail=defaultDetail;
  $('detail').value=detail;
  let motion=null,pending=0,settle=0,endpoint=null,fastFrame=false,refining=false;
  const steps=2000,gap=8;
  let slice={axis:2,lo:0,hi:steps},drag=null,tonePointer=null;
  // Keep the star at the midpoint with a uniform light-year scale. The
  // slider extends beyond the back of the Z grid, where there is no data.
  const radius=cfg.max.map((v,i)=>Math.max(v,-cfg.min[i]));
  function position(q){
    return (q-steps/2)/(steps/2)*radius[slice.axis];
  }
  function sliceBounds(){
    const {axis,lo,hi}=slice;
    const lower=cfg.min.slice(),upper=cfg.max.slice();
    lower[axis]=Math.max(lower[axis],position(lo));
    upper[axis]=Math.min(upper[axis],position(hi));
    return [lower,upper];
  }
  function syncSlice(){
    const {axis,lo,hi}=slice;
    const value=q=>String(Math.round(position(q)*100)/100).replace('-','−');
    const name='XYZ'[axis];
    ['axisX','axisY','axisZ'].forEach((id,i)=>$(id).setAttribute('aria-pressed',axis===i));
    for(const [id,q] of [['sliceLow',lo],['sliceHigh',hi]]){
      $(id).value=q;
      $(id).setAttribute('aria-valuetext',name+' '+value(q)+' light-years');
    }
    for(const [key,q] of [['from',lo],['to',hi]]){
      $('track').style.setProperty('--'+key,(100*q/steps)+'%');
    }
    $('extent').textContent=lo===0&&hi===steps?'':name+'   '+value(lo)+' to '+value(hi)+' ly';
  }
  const snapshot=()=>({yaw,pitch,zoom,center,star,colorOn,coverage,detail,ev,slice:{...slice},quiet:document.body.classList.contains('quiet')});
  function basis(){
    const co=Math.cos(yaw),si=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
    return [[co,0,-si],[-si*sp,cp,-co*sp],[si*cp,sp,co*cp]];
  }
  function frame(h=stage.clientHeight,w=stage.clientWidth){
    const base=cfg.span||Math.max(...bounds)*1.10;
    // Keep the same light-years per pixel as the camera orbits.
    return Math.max(base,base*h/w)/zoom;
  }
  function currentView(){
    return Object.keys(presets).find(id=>{
      const [a,b]=presets[id];
      return Math.cos(yaw-a*D)>.9999999&&Math.abs(pitch-b*D)<.0001;
    })??'custom';
  }
  function selectView(view){
    for(const id of Object.keys(presets)){
      const button=$(id),pressed=String(id===view);
      if(button.getAttribute('aria-pressed')!==pressed)button.setAttribute('aria-pressed',pressed);
    }
  }
  // Snapshot the rendered frame before toBlob yields to new input.
  function exportSettings(span,lo,hi,containsStar,reductions){
    const {axis}=slice;
    return {
      modelId:cfg.modelId,
      camera:{view:currentView(),yawDeg:yaw/D,pitchDeg:pitch/D,zoom,centerLy:center.slice(),verticalSpanLy:span},
      exposureStops:ev,contrast:detail,contrastRadiusLy:cfg.contrastRadiusLy,interpolate:!coverage,color:colorOn,star,
      slice:{axis:'XYZ'[axis],active:slice.lo!==0||slice.hi!==steps,containsStar,
        handles:[slice.lo,slice.hi],steps,rangeLy:[position(slice.lo),position(slice.hi)],
        clippedRangeLy:lo[axis]<=hi[axis]?[lo[axis],hi[axis]]:null},
      render:{widthPx:canvas.width,heightPx:canvas.height,dynamicRange:'HDR',
        projection:'volume',
        grid:[cfg.nx>>reductions,cfg.ny>>reductions,cfg.nz]}
    };
  }
  function readout(span){
    const height=stage.clientHeight;
    const targetLy=span/height*clamp(stage.clientWidth*.09,59,133);
    const unit=Math.pow(10,Math.floor(Math.log10(targetLy)));
    const ly=([1,2,5,10].reduce((r,x)=>Math.abs(targetLy/unit-x)<Math.abs(targetLy/unit-r)?x:r))*unit;
    $('bar').style.width=ly*height/span+'px';
    $('length').textContent=+ly.toPrecision(3)+' ly';
    // Keep the selected destination while passing through other angles.
    if(!motion)selectView(currentView());
  }
  function syncTone(){
    $('exposure').style.setProperty('--pos',((ev+5)*10)+'%');
    $('detail').style.setProperty('--pos',(100*detail/Number($('detail').max))+'%');
    const value=v=>Number.isInteger(v)?v.toFixed(1):String(v);
    $('exposure').setAttribute('aria-valuetext',(ev>0?'+':'')+value(ev)+' stops');
    $('detail').setAttribute('aria-valuetext',detail>0?value(detail):'Off');
  }
  function draw(preview,save=false){
    const [lo,hi]=sliceBounds();
    const containsStar=lo[slice.axis]<=0&&hi[slice.axis]>=0;
    const scene={yaw,pitch,zoom,center,coverage,colorOn,ev,detail,star,lo,hi,frame,axes:basis(),containsStar};
    const displayed=renderer.draw(scene,{preview,hdr,refinePreview,settings:save?exportSettings:null});
    if(displayed!==false)readout(frame());
    return displayed;
  }
  function restore(prior){
    const saved=prior?.state;
    if(saved&&Array.isArray(saved.center)&&saved.center.length===3&&
       [saved.yaw,saved.pitch,saved.zoom,saved.detail,saved.ev,...saved.center].every(Number.isFinite)){
      yaw=saved.yaw;pitch=clamp(saved.pitch,-Math.PI/2,Math.PI/2);
      center=saved.center;zoom=clamp(saved.zoom,.24,20);
      star=!!saved.star;colorOn=!!saved.colorOn;coverage=!!saved.coverage;
      $('exposure').value=ev=clamp(saved.ev,-5,5);
      $('detail').value=detail=clamp(saved.detail,0,Number($('detail').max));
      if(saved.slice&&[0,1,2].includes(saved.slice.axis)
         &&[saved.slice.lo,saved.slice.hi].every(q=>Number.isInteger(q)&&q>=0&&q<=steps)
         &&saved.slice.hi-saved.slice.lo>=gap){
        const {axis,lo,hi}=saved.slice;
        slice={axis,lo,hi};
      }
      if(saved.quiet){document.body.classList.add('quiet');$('hud').inert=true;}
    }
    syncSlice();syncTone();syncToggles();
  }
  restore(prior);
  const dragging=()=>pointers.size>0||!!drag||tonePointer!==null;
  function displayChanged(){
    if(!pending&&!settle)refresh(!!motion);
  }

  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const resets=new Map();
  function animateReset(id,apply){
    if(reduced.matches){
      resets.delete(id);
      apply(1);
    }else resets.set(id,{apply,elapsed:0,last:performance.now()});
    refresh(!reduced.matches);
  }
  let intro=prior?.state||reduced.matches?null:new AbortController();
  function turn(a,b){
    const delta=a-yaw;
    motion={from:yaw,elev:pitch,fromCenter:center,fromZoom:zoom,
      toYaw:a,toPitch:b,elapsed:0,last:intro?null:performance.now(),
      arc:intro?2*Math.PI:Math.atan2(Math.sin(delta),Math.cos(delta))};
  }
  function stopTurn(){
    motion=null;
    intro?.abort();intro=null;
  }
  function finishTurn(a,b){
    yaw=a;pitch=b;center=home.slice();zoom=1;
    stopTurn();
  }
  // Cancel the opening orbit on the first input without consuming the gesture.
  if(intro){
    turn(0,0);
    const stop=e=>{
      if(stage.inert)return;
      stopTurn();
      // Avoid a full render between touching the control and releasing it.
      refresh(e.type==='pointerdown');
    };
    const options={capture:true,passive:true,signal:intro.signal};
    for(const type of ['pointerdown','wheel','keydown','click','input'])window.addEventListener(type,stop,options);
    reduced.addEventListener?.('change',stop,options);
  }
  // Integrate smoothstep velocity ramps. Presets start at a fraction of
  // cruising speed so the first preview moves, then ease to a stop.
  function travel(t,ramp,initial=0){
    const u=Math.min(t,1-t),x=u/ramp;
    const distance=u<ramp?u*x*x*(1-.5*x):u-ramp/2;
    const total=1-ramp+initial*ramp/2;
    return t<.5?(initial*t+(1-initial)*distance)/total:1-distance/total;
  }
  // Advance only on rendered frames and limit jumps after a GPU stall.
  function progress(m,now,duration){
    // The first frame timestamp can precede the click that requested it.
    if(m.last!==null)m.elapsed+=clamp(now-m.last,!intro&&m.elapsed===0?16:0,38);
    m.last=now;
    return Math.min(1,m.elapsed/duration);
  }
  function advance(now){
    for(const [id,reset] of resets){
      const t=progress(reset,now,240);
      reset.apply(travel(t,.38,.35));
      if(t===1)resets.delete(id);
    }
    // Start the orbit only once the first frame has replaced the loader.
    if(!motion||stage.inert)return;
    const m=motion,t=progress(m,now,intro?1400:520);
    if(t===1){
      finishTurn(m.toYaw,m.toPitch);
    }else{
      const f=intro?travel(t,.22):travel(t,.38,.35);
      yaw=m.from+m.arc*f;pitch=m.elev+(m.toPitch-m.elev)*f;
      center=m.fromCenter.map((x,i)=>x+(home[i]-x)*f);
      zoom=m.fromZoom**(1-f);
    }
  }
  // A pause during a drag should not put a full raycast ahead of the next move.
  function refine(){
    if(pending)return;
    if(dragging()){fastFrame=true;return;}
    refresh(false);
    refining=true;
  }
  function refineAfter(delay){
    clearTimeout(settle);
    settle=setTimeout(()=>{settle=0;refine();},delay);
  }
  // Let the last animation frame or a toggle preview reach the screen
  // before starting the full projection. New input cancels refinement.
  function refinePreview(displayed){
    if(!displayed)return refineAfter(80);
    endpoint=displayed;
    displayed.then(()=>{
      if(endpoint!==displayed)return;
      endpoint=null;refineAfter(80);
    });
  }
  // If the GPU is already working, resume as soon as the projection is ready.
  function resume(){
    pending=renderer.waiting
      ?renderer.waiting.then(()=>nextFrame(performance.now()))
      :requestAnimationFrame(nextFrame);
  }
  function nextFrame(now){
    pending=0;
    if(stopped||document.hidden||renderer.lost())return;
    // Contact can postpone extra detail, but an input still needs a visible frame.
    if(dragging()){
      fastFrame=true;
      if(refining)return;
    }
    // Defer rendering while the GPU or HDR encoder is busy. The next frame
    // uses the latest camera position without blocking input.
    if(renderer.waiting||hdr?.current?.full||renderer.busy())return resume();
    const animating=!!motion||resets.size>0;
    if(animating){advance(now);fastFrame=true;}
    const displayed=draw(fastFrame);
    if(stopped||pending)return;
    // Show the destination at interactive quality before refining it.
    if(displayed===false)resume();
    else if(motion||resets.size)pending=requestAnimationFrame(nextFrame);
    else if(animating)refinePreview(displayed);
    else if(fastFrame)refineAfter(120);
  }
  function refresh(fast=true){
    if(stopped)return;
    // A new gesture supersedes pending full-size images. Let previews
    // finish between moves so continuous input cannot starve the display.
    if(fast&&!fastFrame)hdr?.current?.cancelPending();
    clearTimeout(settle);settle=0;endpoint=null;
    refining=false;
    fastFrame=fast;
    if(!pending)pending=requestAnimationFrame(nextFrame);
  }
  function finishAnimations(){
    if(motion)finishTurn(motion.toYaw,motion.toPitch);
    for(const reset of resets.values())reset.apply(1);
    resets.clear();
  }
  // A tab or window switch can interrupt a gesture without a pointerup.
  function cancelInput(){
    cancelGestures();
    drag=null;tonePointer=null;
  }
  window.addEventListener('blur',()=>{
    const active=dragging();
    cancelInput();
    if(active)refresh(false);
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){
      cancelInput();
      if(intro)motion.last=null;
      else finishAnimations();
    }else refresh(!!intro);
  });
  reduced.addEventListener?.('change',()=>{
    if(reduced.matches){finishAnimations();refresh(false);}
  });
  function interrupt(){
    if(motion){stopTurn();refresh();}
    $('help').classList.add('fade');
  }
  function orbit(dx,dy){
    yaw-=dx*.006;pitch=clamp(pitch+dy*.006,-Math.PI/2,Math.PI/2);
  }
  function pan(dx,dy,from=center){
    const [r,v]=basis(),k=frame()/stage.clientHeight;
    center=from.map((x,i)=>x+k*(dy*v[i]-dx*r[i]));
  }
  function dolly(f,from=zoom){
    const prev=zoom;
    zoom=clamp(from*f,.24,20);
    return zoom!==prev;
  }
  function beginPinch(x,y,distance){
    // Pointer events arrive one finger at a time. Measure translation from
    // the initial midpoint so a symmetric pinch leaves the pivot in place.
    const pivot=center,scale=zoom;
    return (cx,cy,d)=>{
      dolly(d/distance,scale);
      pan(cx-x,cy-y,pivot);
    };
  }
  function preset(id){
    const [a,b]=presets[id].map(v=>v*D);
    if(!intro&&motion?.toYaw===a&&motion.toPitch===b)return;
    interrupt();
    selectView(id);
    if(yaw===a&&pitch===b&&zoom===1&&center.every((x,i)=>x===home[i]))return;
    if(reduced.matches){finishTurn(a,b);refresh(false);return;}
    turn(a,b);refresh();
  }

  // A quick tap can end before the first preview. Let that frame finish.
  function onRelease(){
    if(fastFrame&&!settle&&!endpoint)refine();
  }
  const {onDouble,pointers,hud,quiet,cancelGestures}=bindGestures({
    interrupt,refresh,pan,dolly,orbit,beginPinch,onRelease
  });
  const info=$('info');
  $('about').onclick=e=>{
    // The dialog restores focus to the viewer after a pointer click.
    if(e.detail>0)canvas.focus({preventScroll:true});
    info.showModal();
    info.focus({preventScroll:true});
    info.scrollTop=0;
  };
  $('dismiss').onclick=()=>info.close();
  info.onclick=e=>{
    if(e.target!==info)return;
    const b=info.getBoundingClientRect();
    if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)info.close();
  };
  $('full').hidden=!document.fullscreenEnabled;
  $('full').onclick=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    }catch(error){report('fullscreen_error',error);}
  };
  const save=$('save');
  save.onclick=async()=>{
    interrupt();
    save.disabled=true;
    try{
      const image=draw(false,true);
      if(!image)return;
      refresh(false);
      const {blob,filename}=await image;
      const url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;link.download=filename;link.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(error){
      if(!stopped){
        report('export_error',error);
        refresh(false);
        alert('Could not save the JPEG. Please try again.');
      }
    }finally{save.disabled=false;}
  };
  // Leave time for a tap to complete before refining the previous view.
  for(const id of [...Object.keys(presets),'coverage','color','star']){
    $(id).onpointerdown=()=>{if(settle)refineAfter(190);};
  }
  // A second tap can suppress the browser's click for the first one.
  // Activate once on release, unless the finger has left the button.
  $('controls').ontouchend=e=>{
    const button=e.target.closest('button');
    if(!button||!e.cancelable)return;
    e.preventDefault();
    const {clientX,clientY}=e.changedTouches[0];
    if(button.contains(document.elementFromPoint(clientX,clientY)))button.click();
  };
  for(const id of Object.keys(presets))$(id).onclick=()=>preset(id);
  function syncToggles(){
    $('coverage').setAttribute('aria-pressed',!coverage);
    $('color').setAttribute('aria-pressed',colorOn);
    $('star').setAttribute('aria-pressed',star);
  }
  function refreshToggles(fast=fastFrame){
    syncToggles();
    hdr?.current?.cancelPending();
    refresh(fast);
  }
  $('coverage').onclick=()=>{coverage=!coverage;refreshToggles();};
  $('color').onclick=()=>{colorOn=!colorOn;refreshToggles();};
  $('star').onclick=()=>{star=!star;refreshToggles();};
  // A native slider can release the pointer outside its bounds.
  function endToneDrag(e){
    if(tonePointer===null||e.pointerId!==tonePointer)return;
    tonePointer=null;
    onRelease();
  }
  document.addEventListener('pointerup',endToneDrag,true);
  document.addEventListener('pointercancel',endToneDrag,true);
  function toneSlider(id,initial,set){
    const slider=$(id);
    // Native touch drags may only start on the thumb. Capture the whole
    // rail, retaining the grab offset when a finger lands on the knob.
    let left,scale;
    function move(e){
      const before=slider.value;
      slider.value=Number(slider.min)+(e.clientX-left)*scale;
      if(slider.value!==before)slider.dispatchEvent(new Event('input',{bubbles:true}));
    }
    slider.ontouchstart=e=>e.preventDefault();
    slider.onpointerdown=e=>{
      if(tonePointer!==null||e.button>0)return;
      resets.delete(id);tonePointer=e.pointerId;
      if(e.pointerType!=='touch')return;
      slider.setPointerCapture(e.pointerId);
      const box=slider.getBoundingClientRect();
      const knob=parseFloat(getComputedStyle(slider).getPropertyValue('--knob'));
      scale=(slider.max-slider.min)/(box.width-knob);
      left=box.left+knob/2;
      const offset=e.clientX-left-(slider.value-slider.min)/scale;
      if(Math.abs(offset)<=knob/2)left+=offset;
      else move(e);
    };
    slider.onpointermove=e=>{
      if(e.pointerType==='touch'&&e.pointerId===tonePointer)move(e);
    };
    slider.onlostpointercapture=endToneDrag;
    slider.oninput=e=>{
      resets.delete(id);
      set(Number(e.target.value));
      syncTone();
      refresh(tonePointer!==null);
    };
    function reset(){
      const from=Number(slider.value);
      if(from===initial)return;
      animateReset(id,f=>{
        slider.value=initial+(from-initial)*(1-f);
        set(Number(slider.value));
        syncTone();
      });
    }
    onDouble($(id+'Group'),reset);
    return reset;
  }
  const resetContrast=toneSlider('detail',defaultDetail,v=>detail=v);
  const resetExposure=toneSlider('exposure',0,v=>ev=v);
  const track=$('track'),low=$('sliceLow'),high=$('sliceHigh');
  function resetSlice(axis=slice.axis){
    drag=null;
    const {lo,hi}=slice;
    if(lo===0&&hi===steps){
      resets.delete('slice');
      slice.axis=axis;syncSlice();return;
    }
    animateReset('slice',f=>{
      slice.lo=Math.round(lo*(1-f));
      slice.hi=steps-Math.round((steps-hi)*(1-f));
      if(f===1)slice.axis=axis;
      syncSlice();
    });
  }
  ['axisX','axisY','axisZ'].forEach((id,i)=>{
    $(id).onclick=()=>{
      if(slice.axis===i)return;
      resets.delete('slice');
      drag=null;slice.axis=i;syncSlice();
      if(slice.lo!==0||slice.hi!==steps)refresh();
      else onRelease();
    };
  });
  function moveSlice(which,q){
    resets.delete('slice');
    if(which==='lo')slice.lo=clamp(q,0,slice.hi-gap);
    else if(which==='hi')slice.hi=clamp(q,slice.lo+gap,steps);
    else{
      const width=slice.hi-slice.lo;
      slice.lo=clamp(q,0,steps-width);slice.hi=slice.lo+width;
    }
    syncSlice();refresh();
  }
  low.oninput=()=>moveSlice('lo',Number(low.value));
  high.oninput=()=>moveSlice('hi',Number(high.value));
  function trackPoint(e){
    const box=track.firstElementChild.getBoundingClientRect();
    return {q:Math.round(steps*(e.clientX-box.left)/box.width),scale:steps/box.width};
  }
  track.onpointerdown=e=>{
    if(e.button!==0||drag)return;
    resets.delete('slice');
    interrupt();e.preventDefault();
    const {q,scale}=trackPoint(e),full=slice.lo===0&&slice.hi===steps;
    const pad=Math.min(scale*(e.pointerType==='touch'?15:9),(slice.hi-slice.lo)*.3);
    let which='lo',offset=0;
    if(!full&&q>slice.lo+pad&&q<slice.hi-pad){
      which='band';offset=q-slice.lo;
    }else{
      if(q>(slice.lo+slice.hi)/2)which='hi';
      const handle=slice[which];
      if(Math.abs(q-handle)<pad)offset=q-handle;
      (which==='hi'?high:low).focus({preventScroll:true});
    }
    track.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,which,offset,start:q,threshold:scale*(e.pointerType==='touch'?4:2),moved:false};
    if(!offset)moveSlice(which,q);
  };
  track.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    const {q}=trackPoint(e);
    if(drag.which==='band'&&!drag.moved&&Math.abs(q-drag.start)<drag.threshold)return;
    drag.moved=true;
    moveSlice(drag.which,q-drag.offset);
  };
  track.onpointerup=track.onpointercancel=track.onlostpointercapture=e=>{
    if(drag?.id!==e.pointerId)return;
    const {which,start,moved}=drag;
    drag=null;
    // Drag the band to translate it, or tap within it to bring in the nearer edge.
    if(e.type==='pointerup'&&which==='band'&&!moved){
      moveSlice(start>(slice.lo+slice.hi)/2?'hi':'lo',start);
    }else onRelease();
  };
  onDouble(track,()=>resetSlice());
  onDouble($('sliceLabel'),()=>resetSlice());
  function resetViewer(){
    cancelInput();
    if(hud.inert)quiet();
    coverage=false;colorOn=true;star=cfg.star??true;
    preset('earth');
    resetExposure();resetContrast();resetSlice(2);
    refreshToggles(false);
  }
  const shortcuts=new Map();
  for(const button of document.querySelectorAll('button[aria-keyshortcuts]')){
    shortcuts.set(button.getAttribute('aria-keyshortcuts').toLowerCase(),button);
  }
  window.addEventListener('keydown',e=>{
    if(stage.inert||e.metaKey||e.ctrlKey||e.altKey)return;
    // A shortcut can trigger :focus-visible without moving focus to the canvas.
    if(e.key!=='Shift')canvas.toggleAttribute('data-tab-focus',e.key==='Tab');
    const button=shortcuts.get(e.key.toLowerCase());
    if(info.open){if(!e.repeat&&button===$('about'))info.close();return;}
    if(button?.offsetWidth||(button===$('full')&&document.fullscreenElement)){
      e.preventDefault();if(!e.repeat)button.click();return;
    }
    if(e.target.type==='range'&&e.key.startsWith('Arrow')){
      // Move by 0.1 on the tone sliders, or 0.5% along the slice axis.
      // Shift preserves the slider's native step.
      if(e.shiftKey)return;
      e.preventDefault();
      const slider=e.target,before=slider.value,n=slider===low||slider===high?10:Math.round(.1/Number(slider.step));
      if(e.key==='ArrowRight'||e.key==='ArrowUp')slider.stepUp(n);else slider.stepDown(n);
      if(slider.value!==before){
        slider.dispatchEvent(new Event('input',{bubbles:true}));
        slider.dispatchEvent(new Event('change',{bubbles:true}));
      }
      return;
    }
    if(e.key==='Escape'){
      if(document.fullscreenElement||e.repeat)return;
      e.preventDefault();resetViewer();return;
    }
    if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','_'].includes(e.key)){
      e.preventDefault();interrupt();
      const dx=(e.key==='ArrowLeft')-(e.key==='ArrowRight'),dy=(e.key==='ArrowUp')-(e.key==='ArrowDown');
      if(dx||dy)orbit(dx*11,dy*11);else if(!dolly((e.key==='-'||e.key==='_') ? .88 : 1/.88))return;
      refresh();
    }
  });
  // Crossing displays may change the pixel ratio without changing the CSS
  // viewport. Keep the sharp frame until the new dimensions settle.
  let resizeTimer;
  function resized(){
    clearTimeout(resizeTimer);
    resizeTimer=setTimeout(()=>refresh(false),120);
  }
  function watchPixelRatio(){
    const query=matchMedia('(resolution: '+(devicePixelRatio||1)+'dppx)');
    query.addEventListener?.('change',()=>{
      if(!stopped){watchPixelRatio();resized();}
    },{once:true});
  }
  function start(){
    watchPixelRatio();
    window.addEventListener('resize',resized);
    setTimeout(()=>$('help').classList.add('fade'),10000);
    refresh(false);
  }
  return {start,refresh,displayChanged,snapshot,restore,frame,position,sliceBounds,readout,exportSettings,travel};
}
