// Simulate pointer sequences against the built viewer without a browser or GPU.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync('dist/index.html','utf8');
assert(!src.includes('#reveal')&&!src.includes('id="reveal"'));
const {createViewer}=require('./controls.cjs');
const gestures=fs.readFileSync('web/gestures.js','utf8');
let hidden=false,calls=[],time=1000;
const noop=()=>{},hud={inert:false},hide={},stage={setPointerCapture:noop,addEventListener(name,handler){this[name]=handler}};
const touchWindow={addEventListener:stage.addEventListener};
vm.runInNewContext(gestures+'\nbindGestures({interrupt,refresh,pan,dolly,orbit,beginPinch,onRelease:refresh})',{stage,window:touchWindow,$:k=>({hide,hud})[k],interrupt:noop,refresh:noop,
  beginPinch:()=>()=>calls.push('pinch'),
  document:{body:{classList:{toggle:k=>{assert.equal(k,'quiet');return hidden=!hidden}}}},
  performance:{now:()=>time},canvas:{focus:noop,toggleAttribute:noop},pan:()=>calls.push('pan'),dolly:()=>calls.push('zoom'),orbit:()=>calls.push('rotate'),clamp:x=>x});
const send=(type,x=100,id=1,options={})=>stage['on'+type]({type,clientX:x,clientY:50,pointerId:id,pointerType:'touch',isPrimary:id===1,button:0,buttons:1,...options});
const down=(...args)=>send('pointerdown',...args),move=(...args)=>send('pointermove',...args),up=(...args)=>send('pointerup',...args);
function isHidden(v){assert.equal(hud.inert,v);assert.equal(hidden,v)}
hide.onclick();isHidden(true);down();move(103);up(104);isHidden(false);assert.equal(calls.length,0);
stage.ondblclick();isHidden(false);time+=1000;stage.ondblclick();isHidden(true);
down();move(114);move(100);up();isHidden(true);assert(calls.includes('rotate'));
down();up(145);isHidden(true);
for(const ids of [[1,2],[2,1]]){down();down(140,2);move(165,2);for(const id of ids)up(id===1?100:165,id);isHidden(true);}
assert(calls.includes('pinch'));
for(const evt of ['pointercancel','lostpointercapture']){down();send(evt);up();isHidden(true)}
down();stage.wheel({preventDefault:noop,deltaY:5});up();isHidden(true);
assert(calls.includes('zoom'));
down(100,1,{button:2,pointerType:'mouse'});up();isHidden(true);
down();up();isHidden(false);send('lostpointercapture');isHidden(false);
hide.onclick();down(100,1,{pointerType:'mouse'});up(100,1,{pointerType:'mouse'});isHidden(false);
console.log('Touch jitter, tap, double-click, orbit, two pinch release orders, pan, cancellation, capture loss, wheel, right-click and mouse restore passed.');

// Browser capture handlers run before the stage receives each pointer event.
stage.closest=()=>stage;
function touch(win,target,type,x=100,id=1){
  const e={type,target,timeStamp:time+=30,pointerType:'touch',pointerId:id,isPrimary:id===1,
    button:0,buttons:1,clientX:x,clientY:50};
  win[type](e);
  if(target===stage)stage['on'+type](e);
}
const finger=(...args)=>touch(touchWindow,stage,...args);
const tap=(x=100)=>{finger('pointerdown',x);finger('pointerup',x);finger('lostpointercapture',x);};
time+=1000;
tap();tap(105);isHidden(true);
tap();tap();isHidden(false); // Restoring controls never starts another double-tap.
for(const cancel of ['pointercancel','lostpointercapture','drag','pinch','hold','distance','delay']){
  time+=1000;tap();
  if(cancel==='delay')time+=500;
  const x=cancel==='distance'?130:100;
  finger('pointerdown',x);
  if(cancel==='drag'){finger('pointermove',130);finger('pointermove',x);}
  if(cancel==='pinch'){finger('pointerdown',156,2);finger('pointerup',156,2);}
  if(cancel==='hold')time+=320;
  if(cancel==='pointercancel'||cancel==='lostpointercapture')finger(cancel);
  finger('pointerup',x);
  isHidden(false);
}
console.log('Touch double-taps, restore, interrupted gestures, drag, pinch and tap thresholds passed.');

// Check framing throughout each camera transition.
const nodes={},win={addEventListener:stage.addEventListener};
const $=id=>nodes[id]??={classList:{add:noop},style:{setProperty:noop},
  setAttribute(k,v){this[k]=v},click(){this.onclick()}};
const buttons=Array.from(src.matchAll(/<button [^>]*aria-keyshortcuts="([^"]+)"[^>]*>/g),([tag,key])=>{
  assert(tag.match(/title="([^"]+)"/)[1].includes('('+key+')'));
  const button=$(tag.match(/id="([^"]+)"/)[1]);
  return Object.assign(button,{offsetWidth:38,getAttribute:name=>name==='aria-keyshortcuts'?key:button[name]});
});
const canvas={clientWidth:390,clientHeight:844,focus:noop,toggleAttribute:noop};
const viewerDocument={body:{classList:{contains:()=>hidden,toggle:()=>hidden=!hidden}},
  querySelectorAll:()=>buttons,addEventListener:stage.addEventListener};
Object.assign(stage,canvas);
const cfg=JSON.parse(src.match(/const cfg=(.*?);/)[1]);
function renderer(){
  let queued=[],timer;
  const frames=[],gl={isContextLost:()=>false,TIMEOUT_EXPIRED:1,clientWaitSync:()=>0};
  const api={gl,record(...frame){frames.push(frame);return api.display?.()},
    requestAnimationFrame(fn){assert(!queued.includes(fn));return queued.push(fn)},
    setTimeout(fn){assert(!timer);timer=fn;return 1},clearTimeout(){timer=null}};
  function step(now){
    if(!queued.length&&timer){const fn=timer;timer=null;fn();}
    const callbacks=queued;queued=[];
    for(const fn of callbacks)fn(now);
  }
  return {api,gl,frames,step,settling:()=>!!timer};
}
const view=renderer(),hdr={current:null};
const camera=createViewer({prior:{state:{}},cfg,canvas,stage,$,window:win,hdr,devicePixelRatio:2,Event,...view.api,performance:{now:()=>time},
  document:viewerDocument,matchMedia:()=>({matches:false})});
const key=k=>win.keydown({key:k,target:canvas,preventDefault:noop});
const selected=()=>['earth','oblique','side'].filter(id=>$(id)['aria-pressed']==='true');
function framing(){
  const {center,zoom}=camera.snapshot();
  return [...center,zoom,camera.frame(),camera.frame(800,1280)];
}
for(const [ramp,speed] of [[.22,0],[.38,.35]]){
  const at=t=>camera.travel(t,ramp,speed);
  assert.equal(at(0),0);assert.equal(at(1),1);
  assert(speed?at(.001)>.0004:at(.001)<1e-7);
  assert(1-at(.999)<1e-7);
  for(let i=1;i<=100;i++){
    const t=i/100;
    assert(at(t)>at((i-1)/100));
    if(!speed)assert(Math.abs(at(t)+at(1-t)-1)<1e-12);
  }
}
const initial=framing(),defaults=camera.snapshot();
assert.deepEqual(initial,[0,0,0,1,cfg.span*844/390,cfg.span]);
// The displayed bitmap may still have the old aspect ratio during a resize.
Object.assign(stage,{clientWidth:844,clientHeight:390});
assert.equal(camera.frame(),cfg.span);
Object.assign(stage,canvas);
// A finger landing just outside the controls must not nudge the camera.
down();move(103);move(106);up(106);
assert.equal(camera.snapshot().yaw,0);
assert.deepEqual(framing(),initial);
// Enter a pinch after a little drift. Lifting either finger leaves the
// remaining touch free to move slightly without a zoom or orbit jump.
for(const [released,remaining] of [[1,2],[2,1]]){
  const x=remaining===1?148:198;
  down(140);move(148);down(198,2);move(148);
  up(released===1?148:198,released);
  move(x+3,remaining);
  assert.deepEqual(framing(),initial);
  assert.equal(camera.snapshot().yaw,0);
  move(x+9,remaining);
  assert.equal(camera.snapshot().yaw,-9*.006);
  move(x,remaining);up(x,remaining);
  assert.equal(camera.snapshot().yaw,0);
}
// Reject tap jitter, then track the full displacement from the original contact.
down(140);move(148);move(149);
assert.equal(camera.snapshot().yaw,-9*.006);
move(140);up(140);
assert.equal(camera.snapshot().yaw,0);
// Small mouse drags still allow fine adjustments.
down(100,1,{pointerType:'mouse'});move(102,1,{pointerType:'mouse'});up(102);
assert.equal(camera.snapshot().yaw,-.012);
function finishTurn(check=noop){
  for(let i=0;i<33;i++){view.step(time+=16);check();}
  const [yaw,fast,pitch]=view.frames.at(-1);
  assert(fast&&view.settling());
  view.step(time+=200);
  assert.deepEqual(view.frames.at(-1),[yaw,false,pitch]);
}
key('1');finishTurn();
assert.deepEqual(selected(),['earth']);
// Zooming away from the viewport midpoint must keep the same orbit pivot.
const pivot=()=>[...camera.snapshot().center];
const wheel=()=>stage.wheel({preventDefault:noop,deltaY:-100,clientX:53,clientY:279});
wheel();key('ArrowRight');key('ArrowUp');
assert(camera.snapshot().zoom>1);
assert.deepEqual(pivot(),[0,0,0]);
key('1');finishTurn();
down(40);down(100,2);
move(10);move(130,2);
assert.equal(camera.snapshot().zoom,2);
assert.deepEqual(pivot(),[0,0,0]);
move(30,1,{clientY:80});move(150,2,{clientY:80});
up(30);up(150,2);
const translated=pivot();
assert(translated[0]<0&&translated[1]>0);
wheel();key('ArrowLeft');key('ArrowDown');
assert.deepEqual(pivot(),translated);
key('2');finishTurn();
assert.deepEqual(pivot(),[0,0,0]);
key('1');finishTurn(()=>assert.deepEqual(pivot(),[0,0,0]));
function compare(){
  const before=camera.snapshot();
  for(const off of [true,false]){
    $('coverage').onpointerdown?.();
    $('coverage').click();
    assert.equal($('coverage')['aria-pressed'],!off);
    assert.deepEqual({...camera.snapshot()},{...before,coverage:off});
  }
}
compare();
key('+');down();move(135,1,{shiftKey:true});up(135);
const panned=framing();
assert.notEqual(panned[0],initial[0]);assert(panned[3]>1);
down();move(362);up(362);assert.deepEqual(framing(),panned);
assert(Math.abs(camera.snapshot().yaw)>1.5);
compare();
for(let i=0;i<24;i++){key('ArrowUp');assert.deepEqual(framing(),panned);}
assert(camera.snapshot().pitch>1.5);
for(const [shortcut,id,degrees] of [['2','oblique',-35],['3','side',90],['1','earth',0]]){
  if(camera.snapshot().zoom===1)key('+');
  let zoom=camera.snapshot().zoom;
  key(shortcut);
  assert.deepEqual(selected(),[id]);
  finishTurn(()=>{
    assert.deepEqual(selected(),[id]);
    const z=camera.snapshot().zoom;
    assert(z<zoom&&z>=1);
    zoom=z;
  });
  assert.deepEqual(framing(),initial);
  assert.deepEqual(selected(),[id]);
  assert(Math.abs(camera.snapshot().yaw-degrees*Math.PI/180)<1e-9);
  // Pressing the current view still undoes a pan, with the same easing.
  down();move(160,1,{shiftKey:true});up(160);
  const offset=()=>Math.hypot(...pivot());
  const distance=offset();
  assert(distance>0);
  $(id).click();
  let previous=distance;
  finishTurn(()=>{
    const d=offset();
    assert(d<previous&&d>=0);
    assert.deepEqual(selected(),[id]);
    previous=d;
  });
  assert.deepEqual(framing(),initial);
  // Zoom alone also enables a reset on the active button.
  key('-');assert(camera.snapshot().zoom<1);
  $(id).click();finishTurn();
  assert.deepEqual(framing(),initial);
}
// A stalled GPU must neither advance the camera nor trigger a full draw.
view.frames.length=0;
key('1');view.step(time+=16);assert.equal(view.frames.length,0);
key('3');
assert.deepEqual(selected(),['side']);
// A frame timestamp can precede the input. Even that first frame should
// move visibly without skipping far into the turn.
view.step(time-2);
assert(camera.snapshot().yaw>.02&&camera.snapshot().yaw<.04);
for(let i=0;i<10;i++)view.step(time+=16);
// Changing the interpolation mask must not cancel a camera turn.
compare();
assert.deepEqual(selected(),['side']);
const held=camera.snapshot().yaw;
view.gl.clientWaitSync=()=>1;
for(let i=0;i<15;i++)view.step(time+=16);
assert.equal(camera.snapshot().yaw,held);
assert(!view.settling());
view.gl.clientWaitSync=()=>0;
view.step(time+=16);
assert(camera.snapshot().yaw>held&&camera.snapshot().yaw-held<11*Math.PI/180);
assert(view.frames.every(([,fast])=>fast));
// Touching the stage during a second stall stops at the last rendered angle.
view.gl.clientWaitSync=()=>1;
view.step(time+=400);
down();up();
view.gl.clientWaitSync=()=>0;
const stoppedAt=view.frames.at(-1)[0];
view.step(time+=16);view.step(time+=200);
assert.deepEqual(view.frames.at(-1),[stoppedAt,false,0]);
assert.deepEqual(selected(),[]);
key('3');finishTurn();
// Irregular, slow frames through the longest turn between presets.
view.frames.length=0;
key('2');
for(const dt of [96,84,113,268,83,580,92,67,91,69,102,74,86,120]){
  view.step(time+=dt);
  if(view.frames.length===5)key('2'); // Tapping again must not restart the turn.
}
assert.equal(view.frames.length,14);
assert(view.frames.every(([a,fast],i,frames)=>{
  const prev=i?frames[i-1][0]:Math.PI/2;
  return fast&&a<prev&&prev-a<15*Math.PI/180;
}));
const rad=Math.PI/180,target=[-35*rad,true,-12*rad];
assert.deepEqual(view.frames.at(-1),target);
view.step(time+=200);
assert.deepEqual(view.frames.at(-1),[target[0],false,target[2]]);
// A delayed HDR preview must not refine a newer turn.
let decoded;
view.api.display=()=>({then(fn){decoded=fn;}});
key('1');
for(let i=0;i<14;i++)view.step(time+=80);
assert(!view.settling());
key('3');decoded();
assert(!view.settling());
for(let i=0;i<14;i++)view.step(time+=80);
assert(!view.settling());
decoded();assert(view.settling());
delete view.api.display;
view.step(time+=200);
assert.deepEqual(view.frames.at(-1),[Math.PI/2,false,0]);
// Pause a partially rendered view on contact. A tap should resume the
// remaining bands, and a drag should supersede them with a preview.
camera.refresh();view.step(time+=16);
let finishBand;
view.api.display=()=>{
  view.gl.waiting={then(fn){assert(!finishBand);finishBand=fn;return this;}};
  return false;
};
function completeBand(){
  const resume=finishBand;
  finishBand=null;delete view.gl.waiting;
  resume();
}
view.step(time+=200);
const partial=view.frames.length;
down(120);completeBand();
assert.equal(view.frames.length,partial);
up(120);view.step(time+=16);
assert.equal(view.frames.length,partial+1);
assert.equal(view.frames.at(-1)[1],false);
delete view.api.display;
// Holding a finger over the stage postpones full quality until release.
down(120);move(140);move(155);view.step(time+=16);
assert.equal(view.frames.length,partial+1);
completeBand();
assert.equal(view.frames.length,partial+2);
assert.equal(view.frames.at(-1)[0],camera.snapshot().yaw);
assert.equal(view.frames.at(-1)[1],true);
const heldFrames=view.frames.length;
view.step(time+=300);
assert.equal(view.frames.length,heldFrames);
move(166);view.step(time+=16);
assert.equal(view.frames.at(-1)[1],true);
view.step(time+=300);up(166);view.step(time+=16);
assert.equal(view.frames.at(-1)[1],false);
console.log('Slow preset turns, delayed HDR refinement, GPU stalls and interruption passed.');

// Pointer contact and a toggle can arrive in either order before a frame.
for(const id of ['color','star','coverage']){
  for(const toggleFirst of [true,false]){
    const count=view.frames.length;
    if(toggleFirst)$(id).click();
    down();
    if(!toggleFirst)$(id).click();
    view.step(time+=16);
    assert.equal(view.frames.length,count+1,id+' should render during contact');
    assert.equal(view.frames.at(-1)[1],true);
    up();view.step(time+=300);
    assert.equal(view.frames.at(-1)[1],false);
  }
}
// The OS can interrupt a touch without sending pointerup. Returning to the
// viewer must settle the next selection and leave no phantom pinch anchor.
for(const interrupt of [()=>win.blur(),()=>{
  viewerDocument.hidden=true;viewerDocument.visibilitychange();
  viewerDocument.hidden=false;viewerDocument.visibilitychange();
}]){
  down();interrupt();
  const count=view.frames.length;
  $('color').click();view.step(time+=16);
  assert.equal(view.frames.length,count+1);
  assert.equal(view.frames.at(-1)[1],false);
  const {yaw,zoom}=camera.snapshot();
  down(150,2);move(180,2);up(180,2);
  assert.equal(camera.snapshot().zoom,zoom);
  assert.equal(camera.snapshot().yaw,yaw-30*.006);
  key('3');finishTurn();
}
// Unassigned letters and commands without a displayed button leave the view alone.
const before=camera.snapshot();
for(const k of ['r','R','x','X'])win.keydown({key:k,target:canvas,preventDefault:assert.fail});
$('full').offsetWidth=0;
win.keydown({key:'f',target:canvas,preventDefault:assert.fail});
viewerDocument.fullscreenElement={};
viewerDocument.exitFullscreen=()=>{viewerDocument.fullscreenElement=null;};
key('f');assert.equal(viewerDocument.fullscreenElement,null);
assert.deepEqual(camera.snapshot(),before);
console.log('Orbit preserves framing. Presets reset pan and zoom and stay selected through refinement.');

function finishReset(){
  for(let i=0;i<15;i++)view.step(time+=16);
  view.step(time+=100);
  assert.equal(view.frames.at(-1)[1],false);
}
const maxDetail=2*cfg.detail;
for(const [id,field,min,max,step] of [['exposure','ev',-5,5,.01],['detail','detail',0,maxDetail,.002]]){
  const start=(min+max)/2;
  const tag=src.match(new RegExp('<input [^>]*id="'+id+'"[^>]*>'))[0];
  const slider=Object.assign($(id),Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m=>[m[1],m[2]])));
  assert.deepEqual([+slider.min,+slider.max,+slider.value,+slider.step],[min,max,start,step]);
  assert.equal(camera.snapshot()[field],start);
  assert((slider.max-slider.min)/step>=1000);
  slider.stepUp=n=>slider.value=(Number(slider.value)+n*step).toFixed(3);
  slider.stepDown=n=>slider.stepUp(-n);
  slider.dispatchEvent=e=>{if(e.type==='input')slider.oninput({target:slider})};
  // Holding the thumb still must not put a full render ahead of the next move.
  slider.onpointerdown({pointerId:0});
  slider.stepUp(1);slider.oninput({target:slider});camera.readout(camera.frame());
  if(id==='detail')assert.equal(Number(slider['aria-valuetext']),+slider.value);
  else assert.equal(slider['aria-valuetext'],'+0.01 stops');
  view.step(time+=16);
  assert.equal(view.frames.at(-1)[1],true);
  const held=view.frames.length;
  // A second finger must not steal the active slider or end the drag.
  $(id==='detail'?'exposure':'detail').onpointerdown({pointerId:1});
  viewerDocument.pointerup({pointerId:1});
  view.step(time+=300);
  assert.equal(view.frames.length,held);
  viewerDocument[id==='detail'?'pointercancel':'pointerup']({pointerId:0});
  view.step(time+=16);
  assert.equal(view.frames.at(-1)[1],false);
  win.keydown({key:'ArrowRight',target:slider,preventDefault:noop});
  assert(Math.abs(camera.snapshot()[field]-start-step-.1)<1e-9);
  win.keydown({key:'ArrowDown',target:slider,preventDefault:noop});
  assert(Math.abs(camera.snapshot()[field]-start-step)<1e-9);
  win.keydown({key:'ArrowUp',target:slider,shiftKey:true,preventDefault:assert.fail});
  // Double-clicks from the slider or its label bubble to the same group.
  $(id+'Group').ondblclick({target:slider});finishReset();
  assert.equal(camera.snapshot()[field],start);
  slider.stepUp(300);slider.oninput({target:slider});
  const before=+slider.value;
  $(id+'Group').ondblclick({target:{}});
  view.step(time+=16);
  assert(+slider.value>start&&+slider.value<before);
  assert.equal(camera.snapshot()[field],+slider.value);
  finishReset();assert.equal(+slider.value,start);
  assert.equal(camera.snapshot()[field],start);
  assert.deepEqual(framing(),initial);
}
// The same touch may also produce a native dblclick. Run each reset once.
function tapTarget(group){
  const target={closest:selector=>selector.includes('.slider,')?$(group):target};
  return ()=>{touch(win,target,'pointerdown');touch(win,target,'pointerup');};
}
const labelTap=tapTarget('exposureGroup'),railTap=tapTarget('exposureGroup'),contrastTap=tapTarget('detailGroup');
const setEV=v=>{const slider=$('exposure');slider.value=v;slider.oninput({target:slider});};
setEV(3);
labelTap();railTap();contrastTap();labelTap();
assert.equal(camera.snapshot().ev,3);
labelTap();view.step(time+=16);
assert(camera.snapshot().ev>0&&camera.snapshot().ev<3);
setEV(-1);finishReset();assert.equal(camera.snapshot().ev,-1);
setEV(2);$('exposureGroup').ondblclick();assert.equal(camera.snapshot().ev,2);
win.pointerdown({pointerType:'mouse'});
$('exposureGroup').ondblclick();finishReset();assert.equal(camera.snapshot().ev,0);
// Download once per keypress and leave browser shortcuts alone.
let downloads=0;
$('save').onclick=()=>downloads++;
for(const flags of [{},{repeat:true},{ctrlKey:true},{metaKey:true},{altKey:true}]){
  win.keydown({key:'d',target:stage,preventDefault:noop,...flags});
}
$('info').open=true;key('d');$('info').open=false;
assert.equal(downloads,1);

// Recover the full contrast range, including its off position.
for(const value of [0,+(maxDetail-.002).toFixed(3),maxDetail]){
  camera.restore({state:{...camera.snapshot(),detail:value}});
  camera.readout(camera.frame());
  assert.equal(camera.snapshot().detail,value);
  assert.equal(+$('detail').value,value);
  const label=$('detail')['aria-valuetext'];
  if(value===0)assert.equal(label,'Off');
  else assert.equal(Number(label),value);
}
$('detailGroup').ondblclick();finishReset();
assert.equal(camera.snapshot().detail,cfg.detail);
assert.equal(+$('detail').value,cfg.detail);
console.log('Slider input, accessible labels, arrow increments, contrast recovery and resets passed.');

// A tap can start and end in one frame. Show the new cut before refining it.
let cancellations=0;
hdr.current={full:true,cancelPending(){cancellations++;this.full=false;}};
const track=$('track');
track.firstElementChild={getBoundingClientRect:()=>({left:0,width:200})};
track.setPointerCapture=$('sliceLow').focus=$('sliceHigh').focus=noop;
for(const x of [50,140]){
  track.onpointerdown({pointerId:1,pointerType:'touch',button:0,clientX:x,preventDefault:noop});
  track.onpointerup({pointerId:1,type:'pointerup'});
  assert.equal(hdr.current.full,false,'A new cut supersedes pending HDR frames');
  assert.equal(cancellations,1);
  view.step(time+=16);assert.equal(view.frames.at(-1)[1],true);
  view.step(time+=200);assert.equal(view.frames.at(-1)[1],false);
  cancellations=0;
}
hdr.current=null;
$('axisX').click();
view.step(time+=16);assert.equal(view.frames.at(-1)[1],true);
view.step(time+=200);assert.equal(view.frames.at(-1)[1],false);
track.ondblclick();finishReset();
$('axisZ').click();

// Reset a modified view during a camera turn, including hidden controls.
key('+');down();move(150,1,{shiftKey:true});up(150);
key('e');key('c');key('s');setEV(2);
$('detail').value='1';$('detail').oninput({target:$('detail')});
$('axisX').click();$('sliceLow').value=400;$('sliceLow').oninput();
key('3');view.step(time+=16);
const modified=camera.snapshot();
assert.notDeepEqual(modified,defaults);
for(const [node,flag] of [[$('info'),'open'],[viewerDocument,'fullscreenElement']]){
  node[flag]=true;
  win.keydown({key:'Escape',target:canvas,preventDefault:assert.fail});
  node[flag]=false;
  assert.deepEqual(camera.snapshot(),modified);
}
key('h');assert.equal(camera.snapshot().quiet,true);
key('Escape');
let step=0;
finishTurn(()=>{
  assert.deepEqual(selected(),['earth']);
  if(++step!==7)return;
  const midway=camera.snapshot();
  assert(Math.abs(midway.yaw)<Math.abs(modified.yaw)&&midway.yaw!==0);
  assert(midway.ev>0&&midway.ev<2&&midway.detail>1&&midway.detail<cfg.detail);
  assert(midway.slice.axis===0&&midway.slice.lo>0&&midway.slice.lo<400);
});
assert.deepEqual(camera.snapshot(),defaults);
assert.deepEqual(selected(),['earth']);
assert.deepEqual(view.frames.at(-1),[0,false,0]);
assert.equal($('hud').inert,false);
assert.equal($('extent').textContent,'');
assert.deepEqual(['exposure','detail','sliceLow','sliceHigh'].map(id=>+$(id).value),[0,cfg.detail,0,2000]);

// A graphics retry preserves the view even before the browser restores WebGL.
const recovery=fs.readFileSync('web/viewer.js','utf8');
for(const [prior,manual] of [[null,true],[null,false],[{state:camera.snapshot()},false]]){
  const target=new EventTarget(),retry={};
  let reloads=0,saved;
  vm.runInNewContext(recovery+'\ngraphicsRecovery(prior,ticket,snapshot,()=>{})',{canvas:target,prior,document:{body:{dataset:{}}},fail:noop,
    graphicsInterrupted:'',ticket:'view',$:()=>retry,snapshot:camera.snapshot,
    sessionStorage:{setItem(_,data){saved=JSON.parse(data).state}},location:{reload(){reloads++}}});
  target.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));
  if(manual)retry.onclick();
  else target.dispatchEvent(new Event('webglcontextrestored'));
  if(prior){
    assert.equal(reloads,0);
    retry.onclick();
  }
  assert.equal(reloads,1);
  assert.equal(JSON.stringify(saved),JSON.stringify(camera.snapshot()));
}

// Run the opening camera loop against a simulated clock and GPU fence.
function opening({reduce=false,prior=null,loading=false}={}){
  const document=new EventTarget(),window=new EventTarget(),stage=new EventTarget();
  stage.inert=loading;
  const pref=Object.assign(new EventTarget(),{matches:reduce});
  const {api,frames,step,gl}=renderer();
  const controls=createViewer({
    cfg,document,window,stage,...api,prior,matchMedia:()=>pref,AbortController,
    record(...frame){
      assert.deepEqual([...controls.snapshot().center],[0,0,0]);
      return api.record(...frame);
    },
    performance:{now:()=>0},
  });
  controls.refresh(false);step(0);return {window,document,stage,frames,step,gl,pref};
}
const lap=opening();
for(let ms=16;ms<1400;ms+=16)lap.step(ms);
assert(lap.frames.at(-1)[1]);
lap.step(1400);lap.step(4200);
assert.deepEqual(lap.frames.at(-2),[0,true,0]);
const angles=lap.frames.slice(1,-2).map(([angle,fast])=>{assert(fast);return angle;});
assert(angles.length===87 && angles[0]>0 && angles[0]<.01 && angles.at(-1)>2*Math.PI-.01);
assert(angles.every((angle,i)=>!i||angle>=angles[i-1]&&angle<=2*Math.PI));
assert(lap.frames.every(([,,pitch])=>pitch===0));
assert.deepEqual(lap.frames.at(-1),[0,false,0]);
for(const opts of [{reduce:true},{prior:{state:defaults}}]){
  const o=opening(opts);o.step(1360);o.step(4500);
  assert.equal(o.frames.length,1);assert.deepEqual(o.frames[0],[0,false,0]);
}
for(const event of ['pointerdown','keydown','wheel','input','click','change']){
  const o=opening();
  o.step(1600);const [yaw,fast,pitch]=o.frames.at(-1);
  assert(yaw>0&&fast&&pitch===0);
  (event==='change'?o.pref:o.window).dispatchEvent(Object.assign(new Event(event),{key:'Tab'}));
  o.step(1700);o.step(4800);
  assert.equal(o.frames.length,event==='pointerdown'?4:3);
  assert.deepEqual(o.frames.at(-1),[yaw,false,pitch]);
}
const delayed=opening();
for(let ms=16;ms<320;ms+=16)delayed.step(ms);
const angle=delayed.frames.at(-1)[0];
delayed.gl.clientWaitSync=()=>1;delayed.step(1600);
delayed.gl.clientWaitSync=()=>0;delayed.step(2300);
const delta=delayed.frames.at(-1)[0]-angle;
assert(delta>0&&delta<30*Math.PI/180);
for(let ms=2316;ms<5600;ms+=16)delayed.step(ms);
assert.deepEqual(delayed.frames.at(-1),[0,false,0]);
// The loader can outlast the entire orbit, even after a graphics retry.
const loading=opening({loading:true,prior:{state:null,memory:true}});
loading.window.dispatchEvent(new Event('pointerdown'));
for(let ms=16;ms<2000;ms+=16)loading.step(ms);
assert(loading.frames.every(([angle,fast])=>angle===0&&fast));
loading.stage.inert=false;
loading.step(2000);loading.step(2016);
assert(loading.frames.at(-1)[0]>0);
// A tab switch can happen before the first frame or partway through a spin.
for(const before of [0,480]){
  const o=opening();
  for(let ms=16;ms<=before;ms+=16)o.step(ms);
  const paused=o.frames.at(-1)[0];
  o.document.hidden=true;
  o.document.dispatchEvent(new Event('visibilitychange'));o.step(1400);
  o.document.hidden=false;
  o.document.dispatchEvent(new Event('visibilitychange'));o.step(20000);
  assert.deepEqual(o.frames.at(-1),[paused,true,0]);
  for(let ms=16;ms<1600;ms+=16)o.step(20000+ms);
  assert(o.frames.some(([angle])=>angle>6.25));
  assert.deepEqual(o.frames.at(-1),[0,false,0]);
}
console.log('One level opening orbit, reduced motion, recovery, backgrounding and immediate input cancellation passed.');
