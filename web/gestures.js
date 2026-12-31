function bindGestures({interrupt,refresh,pan,dolly,orbit,beginPinch,onRelease}){
  // Touch browsers may send a dblclick after two taps or omit it entirely.
  // Recognize touch pairs directly and leave mouse double-clicks to the browser.
  const doubleActions=new Map();
  let touchInput=false,contact=null,previousTap=null;
  function onDouble(element,action){
    doubleActions.set(element,action);
    element.ondblclick=()=>{if(!touchInput)action();};
  }
  const pointers=new Map(),hud=$('hud');
  function cancelTaps(){contact=previousTap=null;}
  const distance=(a,b)=>Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
  window.addEventListener('pointerdown',e=>{
    canvas.toggleAttribute('data-tab-focus',false);
    touchInput=e.pointerType==='touch';
    if(!touchInput||!e.isPrimary||e.button!==0||hud.inert)return cancelTaps();
    const target=e.target.closest('#stage,.slider label,.slider input,#sliceLabel,#track');
    if(!target)return cancelTaps();
    contact={start:e,target};
  },true);
  window.addEventListener('pointermove',e=>{
    if(contact&&distance(contact.start,e)>8)cancelTaps();
  },true);
  window.addEventListener('pointercancel',cancelTaps,true);
  window.addEventListener('lostpointercapture',e=>{
    if(contact?.start.pointerId===e.pointerId)cancelTaps();
  },true);
  window.addEventListener('pointerup',e=>{
    if(!contact)return;
    const {start,target}=contact;
    if(e.pointerId!==start.pointerId||e.timeStamp-start.timeStamp>300||distance(start,e)>8)return cancelTaps();
    if(previousTap?.target===target&&e.timeStamp-previousTap.start.timeStamp<=450&&distance(start,previousTap.start)<=16){
      cancelTaps();
      doubleActions.get(target.closest('#stage,.slider,#sliceLabel,#track'))?.();
    }else{
      previousTap=contact;contact=null;
    }
  },true);
  let tap=null,pinch=null,restoredAt=-Infinity;
  function withinTap(e){
    return tap?.id===e.pointerId && Math.hypot(e.clientX-tap.x,e.clientY-tap.y)<=tap.radius;
  }
  function gesture(){
    const p=Array.from(pointers.values());
    return p.length<2?[...p[0],0]:[(p[0][0]+p[1][0])/2,(p[0][1]+p[1][1])/2,Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1])];
  }
  stage.oncontextmenu=e=>e.preventDefault();
  stage.onpointerdown=e=>{
    interrupt();stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,[e.clientX,e.clientY]);
    // Ignore small finger movements even when the controls are visible.
    // A second finger starts a pinch immediately and cancels tap recognition.
    tap=(hud.inert||e.pointerType==='touch') && pointers.size===1 && e.isPrimary && e.button===0 && !e.shiftKey
      ? {id:e.pointerId,x:e.clientX,y:e.clientY,radius:e.pointerType==='touch'?8:3} : null;
  };
  stage.onpointermove=e=>{
    if(!pointers.has(e.pointerId))return;
    let [ox,oy,od]=gesture();
    // Keep both pinch anchors current even while ignoring touch jitter.
    pointers.set(e.pointerId,[e.clientX,e.clientY]);
    if(withinTap(e))return;
    const [x,y,d]=gesture();
    if(tap){
      // Start the drag at the edge of the dead zone.
      const dx=x-tap.x,dy=y-tap.y,k=tap.radius/Math.hypot(dx,dy);
      ox=tap.x+k*dx;oy=tap.y+k*dy;tap=null;
    }
    if(x===ox&&y===oy&&d===od)return;
    if(pointers.size>1){
      if(!pinch&&od>0)pinch=beginPinch(ox,oy,od);
      if(pinch)pinch(x,y,d);
      else pan(x-ox,y-oy);
    }
    else if(e.shiftKey||e.buttons===2||e.buttons===4)pan(x-ox,y-oy);
    else orbit(x-ox,y-oy);
    refresh();
  };
  stage.onpointerup=stage.onpointercancel=stage.onlostpointercapture=e=>{
    if(!pointers.delete(e.pointerId))return;
    pinch=null;
    if(!pointers.size)onRelease();
    if(e.type==='pointerup' && withinTap(e) && !tap.afterPinch && hud.inert){
      restoredAt=performance.now();
      quiet();
    }
    tap=null;
    if(e.pointerType==='touch'&&pointers.size===1){
      // The remaining finger can start a drag, but cannot restore the controls.
      const [[id,[x,y]]]=pointers;
      tap={id,x,y,radius:8,afterPinch:true};
    }
  };
  stage.addEventListener('wheel',e=>{
    canvas.toggleAttribute('data-tab-focus',false);
    tap=null;e.preventDefault();interrupt();
    const step=e.deltaY*(e.deltaMode===1?20:e.deltaMode===2?300:1);
    if(dolly(Math.exp(-clamp(step*(e.ctrlKey ? .009 : .0016),-.4,.4))))refresh();
  },{passive:false});
  function quiet(){
    tap=null;
    hud.inert=document.body.classList.toggle('quiet');
    canvas.focus();
  }
  $('hide').onclick=quiet;
  // The first click can restore hidden controls. Ignore the following double-click.
  onDouble(stage,()=>{if(!hud.inert && performance.now()-restoredAt>650)quiet();});
  stage.onclick=e=>{if(e.detail===0 && hud.inert)quiet();}; // Assistive activation
  function cancelGestures(){
    cancelTaps();pointers.clear();tap=pinch=null;
  }
  return {onDouble,pointers,hud,quiet,cancelGestures};
}
