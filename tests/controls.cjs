// Run the viewer controls with a deterministic clock or a stub renderer.
const fs=require('node:fs'),vm=require('node:vm');
const source=['gestures','controls'].map(name=>fs.readFileSync('web/'+name+'.js','utf8')).join('\n');
const noop=()=>{};
function createViewer({cfg=require('../web/config.json'),prior=null,hdr=null,record=noop,gl,...globals}={}){
  const elements={};
  const $=id=>elements[id]??={style:{setProperty:noop},classList:{add:noop},
    getAttribute(k){return this[k]},setAttribute(k,v){this[k]=v}};
  $('detail').max=2*cfg.detail;
  const document=globals.document??new EventTarget();
  document.body??={classList:{contains:()=>false,add:noop}};
  document.querySelectorAll??=()=>[];
  const renderer={
    draw:(scene,{preview})=>record(scene.yaw,preview,scene.pitch),
    get waiting(){return gl?.waiting;},
    busy:()=>!!gl&&gl.clientWaitSync()===gl.TIMEOUT_EXPIRED,
    lost:()=>gl?.isContextLost()??false
  };
  const context={$,stage:new EventTarget(),canvas:{toggleAttribute:noop},window:new EventTarget(),document,
    cfg,stopped:false,matchMedia:()=>({matches:true}),
    requestAnimationFrame:noop,clearTimeout:noop,performance,AbortController,Event,...globals};
  const create=vm.runInNewContext(source+'\ncreateControls',context);
  return create(renderer,prior,hdr);
}
module.exports={createViewer};
