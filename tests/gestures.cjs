// Run the published gesture handlers with simulated pointer sequences, without a DOM or GPU.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync('dist/index.html','utf8');
assert(!src.includes('#reveal')&&!src.includes('id="reveal"'));
const begin=src.indexOf('  const pointers=new Map()'),end=src.indexOf("  $('about').onclick=",begin);
assert(begin>0&&end>begin);
let hidden=false,calls=[],time=1000;
const noop=()=>{},hud={inert:false},hide={},stage={setPointerCapture:noop,addEventListener(name,handler){this[name]=handler}};
vm.runInNewContext(src.slice(begin,end),{stage,$:k=>({hide,hud})[k],interrupt:noop,refresh:noop,
  document:{body:{classList:{toggle:k=>{assert.equal(k,'quiet');return hidden=!hidden}}}},
  performance:{now:()=>time},canvas:{focus:noop},pan:()=>calls.push('pan'),dolly:()=>calls.push('zoom'),orbit:()=>calls.push('rotate'),clamp:x=>x});
const send=(type,x=100,id=1,options={})=>stage['on'+type]({type,clientX:x,clientY:50,pointerId:id,pointerType:'touch',isPrimary:id===1,button:0,buttons:1,...options});
const down=(...args)=>send('pointerdown',...args),move=(...args)=>send('pointermove',...args),up=(...args)=>send('pointerup',...args);
function isHidden(v){assert.equal(hud.inert,v);assert.equal(hidden,v)}
hide.onclick();isHidden(true);down();move(103);up(104);isHidden(false);assert.equal(calls.length,0);
stage.ondblclick();isHidden(false);time+=1000;stage.ondblclick();isHidden(true);
down();move(114);move(100);up();isHidden(true);assert(calls.includes('rotate'));
down();up(145);isHidden(true);
for(const ids of [[1,2],[2,1]]){down();down(140,2);move(165,2);for(const id of ids)up(id===1?100:165,id);isHidden(true);}
assert(calls.includes('zoom')&&calls.includes('pan'));
for(const evt of ['pointercancel','lostpointercapture']){down();send(evt);up();isHidden(true)}
down();stage.wheel({preventDefault:noop,deltaY:5});up();isHidden(true);
down(100,1,{button:2,pointerType:'mouse'});up();isHidden(true);
down();up();isHidden(false);send('lostpointercapture');isHidden(false);
hide.onclick();down(100,1,{pointerType:'mouse'});up(100,1,{pointerType:'mouse'});isHidden(false);
console.log('Touch jitter, tap, double-click, orbit, two pinch release orders, pan, cancellation, capture loss, wheel, right-click and mouse restore passed.');
