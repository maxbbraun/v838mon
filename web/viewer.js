function graphicsRecovery(prior,ticket,snapshot,stopHDR){
  function recover(memory=false){
    try{
      sessionStorage.setItem(ticket,JSON.stringify({time:Date.now(),state:snapshot(),memory}));
      location.reload();
      return true;
    }catch{return false;}
  }
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();stopHDR();delete document.body.dataset.ready;
    fail(graphicsInterrupted,'graphics_lost');
    // A manual retry can precede the browser's context restoration event.
    $('retry').onclick=()=>{if(!recover())location.reload();};
  });
  if(!prior)canvas.addEventListener('webglcontextrestored',()=>recover(),{once:true});
  return recover;
}

async function start(){
  let hdr=null,controls;
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,preserveDrawingBuffer:false});
  if(!gl)return fail('This viewer needs WebGL 2. Try a current browser with hardware acceleration enabled.','webgl_unavailable');
  // Allow one reload in compact mode after graphics failure. Clear the saved
  // state on read so a second failure cannot trigger a reload loop.
  const ticket='v838:recover:'+location.pathname;
  let prior=null;
  try{
    const saved=JSON.parse(sessionStorage.getItem(ticket));
    sessionStorage.removeItem(ticket);
    if(saved && Math.abs(Date.now()-saved.time)<60000)prior=saved;
  }catch{}
  const limit=gl.getParameter(gl.MAX_3D_TEXTURE_SIZE);
  const compact=!!prior||limit<Math.max(cfg.nx,cfg.ny);
  const reductions=limit<Math.max(cfg.nx,cfg.ny)/2?2:Number(compact);
  if(limit<Math.max(cfg.nx/4,cfg.ny/4,cfg.nz,cfg.supportSize))
    return fail('This volume exceeds the 3D texture size available on this device.','texture_limit');
  if(compact)report(prior?.memory?'graphics_memory':'compact_mode');
  // Only restore a camera the viewer has actually shown.
  const snapshot=()=>stage.inert?prior?.state??null:controls.snapshot();
  const recover=graphicsRecovery(prior,ticket,snapshot,()=>hdr?.stop());
  // Overlap the first request with shader compilation and texture allocation.
  if(!embedded&&location.protocol!=='file:')prefetch();
  const renderer=await createRenderer(gl,compact,reductions,()=>recover(true));
  if(!renderer||stopped)return;
  try{hdr=highRange(()=>controls?.displayChanged());}catch(error){report('hdr_init_error',error);}
  controls=createControls(renderer,prior,hdr);
  controls.start();
}
