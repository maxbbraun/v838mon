// Exercise the built layer slider without WebGL.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync('dist/index.html','utf8');
const section=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
const cfg=JSON.parse(src.match(/const cfg=(.*?);/)[1]);
const noop=()=>{},nodes={},window={addEventListener(k,f){this[k]=f}};
const $=id=>nodes[id]??={id,classList:{add:noop},style:{setProperty:noop},setAttribute(k,v){this[k]=v},
  setPointerCapture:noop,focus:noop,click(){this.onclick()}};
const track=$('track'),low=$('sliceLow'),high=$('sliceHigh');
track.firstElementChild={getBoundingClientRect:()=>({left:20,width:200})};
for(const el of [low,high]){
  const tag=src.match(new RegExp('<input [^>]*id="'+el.id+'"[^>]*>'))[0];
  Object.assign(el,Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m=>[m[1],m[2]])));
  assert.deepEqual([el.type,+el.min,+el.max,+el.step],['range',0,2000,1]);
  el.stepUp=(n=1)=>el.value=String(Math.max(+el.min,Math.min(+el.max,+el.value+n*el.step)));
  el.stepDown=(n=1)=>el.stepUp(-n);
  el.dispatchEvent=e=>el['on'+e.type]?.({target:el});
}
const camera=vm.runInNewContext([
  section('  const D=Math.PI/180','  function draw('),
  section('  const reduced=matchMedia(', '  let intro='),
  section('  function interrupt()','  const pointers=new Map()'),
  section("  $('coverage').onpointerdown=",'  let resizeTimer'),
  'syncSlice(); ({snapshot,position,sliceBounds})'
].join('\n'),{cfg,$,window,Event,performance,refresh:noop,matchMedia:()=>({matches:true}),
  document:{body:{classList:{contains:()=>false}},querySelectorAll:()=>[]},requestAnimationFrame:noop,cancelAnimationFrame:noop});
const state=()=>({...camera.snapshot().slice});
const check=(axis,lo,hi)=>{
  assert.deepEqual(state(),{axis,lo,hi});
  assert.deepEqual([+low.value,+high.value],[lo,hi]);
  assert.equal($('extent').textContent!=='',lo!==0||hi!==2000);
};
const key=(key,target={},shiftKey=false)=>window.keydown({key,target,shiftKey,preventDefault:shiftKey?assert.fail:noop});
const set=(el,v)=>{el.value=String(v);el.dispatchEvent(new Event('input'))};
check(2,0,2000);
for(const axis of ['X','Y','Z']){
  $('axis'+axis).click();
  assert.equal(camera.position(1000),0);
  for(const q of [0,100,600,999])assert.equal(camera.position(q),-camera.position(2000-q));
  const [lo,hi]=camera.sliceBounds();
  assert.deepEqual([...lo],cfg.min);
  assert.deepEqual([...hi],cfg.max);
}
// The padded part of Z must never extend the texture or cut any real dust.
set(low,100);
assert.equal(camera.sliceBounds()[0][2],cfg.min[2]);
assert.match($('extent').textContent,/^Z +−11.34 to 12.59 ly$/);
set(high,200);
assert(camera.sliceBounds()[1][2]<cfg.min[2]);
set(high,2000);set(low,0);
key('ArrowRight',low);key('ArrowLeft',high);check(2,10,1990);
key('ArrowRight',low,true);low.stepUp();set(low,low.value);
key('ArrowLeft',high,true);high.stepDown();set(high,high.value);check(2,11,1989);
set(low,2000);assert(state().lo<state().hi&&state().hi===1989);
set(low,500);set(high,0);assert(state().hi>state().lo&&state().lo===500);

// Drag the interior off-center, beyond both edges, and back again.
$('axisX').click();set(low,0);set(high,1500);set(low,500);
const pointer=(type,x)=>track['onpointer'+type]({type:'pointer'+type,pointerId:1,button:0,pointerType:'touch',clientX:x,preventDefault:noop});
pointer('down',100);pointer('move',120);check(0,700,1700);
pointer('move',240);check(0,1000,2000);
pointer('move',0);check(0,0,1000);
pointer('up',0);pointer('move',120);check(0,0,1000);
$('sliceTools').ondblclick();check(0,0,2000);
// Taps on the full track and inside a selected layer move the nearer handle.
pointer('down',80);pointer('up',80);check(0,600,2000);
pointer('down',160);pointer('up',160);check(0,600,1400);
$('axisZ').click();check(2,600,1400);
assert.match($('extent').textContent,/^Z +−5.04 to 5.04 ly$/);
$('sliceTools').ondblclick({target:track});check(2,0,2000);
set(low,300);
$('sliceTools').ondblclick({target:$('sliceLabel')});check(2,0,2000);
$('axisY').click();set(high,900);check(1,0,900);
$('sliceTools').ondblclick();check(1,0,2000);
console.log('Centered slices, range display, keyboard steps, taps, dragging and resets passed.');
