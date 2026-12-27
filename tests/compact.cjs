const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../web/compact.js','utf8');
const reduceSlab=vm.runInNewContext(source+'\nreduceSlab');
const reduce=(input,kind)=>Array.from(reduceSlab(Uint8Array.from(input),2,2,1,kind));
assert.deepEqual(reduce([255,0,0,0],'data'),[161]);
assert.deepEqual(reduce([255,0,0,0],'sampling'),[64]);
assert.deepEqual(reduce([0,255,255,0,128,128,129,127],'bandRatios'),[128,128]);
for(const kind of ['data','sampling','bandRatios']){
  const nc=kind==='bandRatios'?2:1;
  for(const v of [0,1,127,128,254,255])assert.deepEqual(reduce(Array(4*nc).fill(v),kind),Array(nc).fill(v));
  // Compare against direct indexing on non-square, multi-plane, offset input with padding.
  const nx=14,ny=10,nz=3,N=nx*ny*nz*nc;
  const raw=Uint8Array.from({length:N+11},(_,i)=>(i*53+i*i*7)%256).subarray(5);
  const before=raw.slice(),expected=[];
  for(let z=0;z<nz;z++)for(let y=0;y<ny;y+=2)for(let x=0;x<nx;x+=2)for(let c=0;c<nc;c++){
    const values=[0,1,2,3].map(i=>raw[((z*ny+y+(i>>1))*nx+x+(i&1))*nc+c]);
    const mean=fn=>values.reduce((s,v)=>s+fn(v),0)/4;
    const v=kind==='data'?255*Math.cbrt(mean(x=>(x/255)**3)):
      kind==='bandRatios'?128+mean(x=>x-128):mean(x=>x);
    expected.push(Math.round(v));
  }
  const result=reduceSlab(raw,nx,ny,nz,kind);
  assert.equal(Object.prototype.toString.call(result),'[object Uint8Array]');
  assert.deepEqual(Array.from(result),expected);
  assert.deepEqual(raw,before);
  assert.notEqual(result.buffer,raw.buffer);
  assert.equal(reduceSlab(raw,nx,ny,0,kind).length,0);
  assert.throws(()=>reduceSlab(raw.subarray(0,N-1),nx,ny,nz,kind),/truncated/);
  assert.throws(()=>reduceSlab(raw,nx-1,ny,nz,kind),/dimensions/);
  assert.throws(()=>reduceSlab(raw,nx,ny-1,nz,kind),/dimensions/);
}
assert.throws(()=>reduceSlab(new Uint8Array(4),2,2,1,'other'),/encoding/);

// Exercise the actual loader on the two delivery paths, including all streams
// that must bypass the depth predictor.
const {gzipSync}=require('node:zlib');
const loader=fs.readFileSync(__dirname+'/../web/load.js','utf8');
const original=Uint8Array.of(255,0,127,128, 0,255,126,129, 253,254,255,0, 1,0,2,255);
const deltas=original.map((v,i)=>i<4?v:v-original[i-4]);
function setup(embedded){
  const manifest={},chunks=new Map();
  for(const id of ['data','earthData','sampling','bandRatios']){
    const compressed=gzipSync(id==='data'?deltas:original);
    manifest[id]=[compressed.subarray(0,5),compressed.subarray(5)].map((part,i)=>{
      const name=id+i;
      chunks.set(name,part);
      return {name,bytes:part.length};
    });
  }
  const api=vm.runInNewContext(loader+'\n({restoreDepthDeltas,decompress,incoming})',{
    __MANIFEST__:manifest,__EMBEDDED__:embedded,cfg:{nx:2,ny:2,nz:4},
    ReadableStream,TransformStream,DecompressionStream,$:()=>({}),
    document:{addEventListener(){}},location:{protocol:embedded?'file:':'https:'},
    fetch:async name=>new Response(chunks.get(name))
  });
  if(embedded)for(const [id,item] of api.incoming){
    for(const part of manifest[id])item.sink.enqueue(chunks.get(part.name));
    item.sink.close();
  }
  return api;
}
async function checkStreams(){
  for(const embedded of [false,true]){
    const {decompress}=setup(embedded);
    for(const id of ['data','earthData','sampling','bandRatios']){
      const bytes=new Uint8Array(await new Response(decompress(id)).arrayBuffer());
      assert.deepEqual(bytes,original,id);
    }
  }
  const {restoreDepthDeltas}=setup(false);
  for(const widths of [[16],[4,4,4,4],[0,3,11,2],Array(16).fill(1)]){
    let pos=0;
    const raw=new ReadableStream({start(controller){
      for(const width of widths){
        const bytes=new Uint8Array(width+2);
        bytes.set(deltas.subarray(pos,pos+width),1);
        controller.enqueue(bytes.subarray(1,1+width));
        pos+=width;
      }
      controller.close();
    }});
    const decoded=new Response(raw.pipeThrough(restoreDepthDeltas(4)));
    assert.deepEqual(new Uint8Array(await decoded.arrayBuffer()),original);
  }
}
checkStreams().then(()=>console.log('Slab reduction and streaming depth decoding passed.'));
