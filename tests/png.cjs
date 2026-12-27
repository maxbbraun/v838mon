// Read back the viewer's PNG text independently of the browser encoder.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {crc32}=require('node:zlib');
const src=fs.readFileSync('dist/index.html','utf8');
const section=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
const cfg=JSON.parse(src.match(/const cfg=(.*?);/)[1]);
// One gray pixel with an sRGB chunk.
const input=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAAAXNSR0IArs4c6QAAAAxJREFUeJxjaGhoAAADBAGBS9PSEAAAAABJRU5ErkJggg==','base64');
const {pack,initial,layer}=vm.runInNewContext([
  section('function pngText(','function gainMapJPEG('),
  section('  const D=Math.PI/180','  function readout('),
  'const initial=exportSettings(frame(1,1),...sliceBounds(),true,true);',
  'yaw=35*D;pitch=-12*D;zoom=2;center[0]=1;coverage=true;colorOn=false;detail=2.254;ev=-0.75;',
  'slice.lo=100;slice.hi=750;',
  'const layer=exportSettings(frame(1,1),...sliceBounds(),false,false);',
  'slice.lo=0;center[0]=0;({pack:pngWithMetadata,initial,layer})'
].join('\n'),{cfg,Blob,TextEncoder,canvas:{width:1,height:1},reductions:1,$:()=>({})});
async function read(view){
  const png=pack(new Blob([input]),cfg.source,view);
  assert.equal(png.type,'image/png');
  const bytes=Buffer.from(await png.arrayBuffer()),fields={},original=[bytes.subarray(0,8)];
  for(let i=8;i<bytes.length;){
    const end=i+8+bytes.readUInt32BE(i);
    assert.equal(bytes.readUInt32BE(end),crc32(bytes.subarray(i+4,end)));
    if(bytes.toString('ascii',i+4,i+8)==='tEXt'){
      const [key,value]=bytes.toString('latin1',i+8,end).split('\0');
      fields[key]=value;
    }else original.push(bytes.subarray(i,end+4));
    i=end+4;
  }
  assert.deepEqual(Buffer.concat(original),input);
  assert.equal(fields.Source,'https://v838mon.cloud');
  assert.equal(fields.Title,'V838 Monocerotis');
  assert(fields.Description.includes(fields.Source));
  return [fields.Description,JSON.parse(fields['Viewer settings'])];
}
(async()=>{
  const [full,a]=await read(initial),[cut,b]=await read(layer);
  assert.match(full,/Earth view.*\n.*\n.*\nSlice Z, full volume/);
  assert.equal(a.slice.active,false);
  assert.equal(a.interpolate,true);
  assert.deepEqual(a.camera.centerLy,cfg.center);
  assert.deepEqual(a.render.grid,[1800,1800]);
  assert.match(cut,/Oblique view \(yaw 35 deg, pitch -12 deg\)/);
  assert.match(cut,/Exposure -0.75 stops, contrast 2.254/);
  assert.match(cut,/Interpolate off, color off, star on \(outside slice\)/);
  assert.deepEqual(b.camera.centerLy,[1,0,1.65]);
  assert.equal(b.camera.verticalSpanLy,cfg.span/2);
  assert.equal(b.slice.active,true);
  assert.deepEqual(b.slice.handles,[100,750]);
  assert.deepEqual(b.slice.rangeLy,[-.9*cfg.max[2],-.25*cfg.max[2]]);
  assert.deepEqual(b.slice.clippedRangeLy,[cfg.min[2],-.25*cfg.max[2]]);
  assert.deepEqual(b.render.grid,[600,600,360]);
  console.log('PNG source, settings, slice bounds, checksums and unchanged image data passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
