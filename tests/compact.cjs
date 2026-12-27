const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {test}=require('node:test');
const source=fs.readFileSync(__dirname+'/../web/compact.js','utf8');
const reduceSlab=vm.runInNewContext(source+'\nreduceSlab');
const reduce=(input,kind)=>Array.from(reduceSlab(Uint8Array.from(input),2,2,1,kind));
assert.deepEqual(reduce([255,0,0,0],'data'),[161]);
assert.deepEqual(reduce([255,0,0,0],'sampling'),[64]);
assert.deepEqual(reduce([0,255,255,0,128,128,129,127],'bandRatios'),[128,128]);
for(const kind of ['data','sampling','bandRatios']){
  const nc=kind==='bandRatios'?2:1;
  for(const v of [0,1,127,128,254,255])assert.deepEqual(reduce(Array(4*nc).fill(v),kind),Array(nc).fill(v));
  // Use a padded buffer with an offset and three rectangular depth planes.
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

// Only emissivity uses depth differences. Check every stream in both viewers.
const {gzipSync}=require('node:zlib');
const {createHash,webcrypto}=require('node:crypto');
const loader=fs.readFileSync(__dirname+'/../web/load.js','utf8');
const original=Uint8Array.of(255,0,127,128, 0,255,126,129, 253,254,255,0, 1,0,2,255);
const deltas=original.map((v,i)=>i<4?v:v-original[i-4]);
const streams=['data','earthData','earthSampled','sampling','bandRatios'];
function setup(embedded,respond=bytes=>new Response(bytes),ids=streams){
  const manifest={},chunks=new Map(),progress=[];
  const bar={set value(v){progress.push(v)}};
  for(const id of ids){
    const compressed=gzipSync(id==='data'?deltas:original);
    manifest[id]=[compressed.subarray(0,5),compressed.subarray(5)].map((part,i)=>{
      const hash=createHash('sha256').update(part).digest('hex').slice(0,14);
      const name=`model/${id}-${i}-${hash}.bin`;
      chunks.set(name,part);
      return {name,bytes:part.length};
    });
  }
  const api=vm.runInNewContext(loader+'\n({restoreDepthDeltas,decompress,incoming})',{
    __MANIFEST__:manifest,__EMBEDDED__:embedded,cfg:{nx:2,ny:2,nz:4},
    ReadableStream,TransformStream,DecompressionStream,AbortController,crypto:webcrypto,
    // Trigger stalled reads and retry delays on the next event loop turn.
    setTimeout:setImmediate,clearTimeout:clearImmediate,$:id=>id==='progress'?bar:{},
    document:{addEventListener(){}},location:{protocol:embedded?'file:':'https:'},
    fetch:async (url,options)=>respond(chunks.get(url.split('?')[0]),options,url)
  });
  if(embedded)for(const [id,item] of api.incoming){
    for(const part of manifest[id])item.sink.enqueue(chunks.get(part.name));
    item.sink.close();
  }
  return {...api,progress,manifest};
}
async function checkStreams(){
  for(const embedded of [false,true]){
    const {decompress}=setup(embedded);
    for(const id of streams){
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
// Fail only the second part. The first must never be fetched or counted twice.
async function checkRetry(failures,error){
  const calls=[],aborted=[];
  function respond(bytes,{signal,cache},name){
    calls.push([name,cache]);
    const fault=failures[calls.length-2];
    if(typeof fault==='number')return new Response(null,{status:fault});
    if(fault==='offline')throw new TypeError('Failed to fetch');
    if(fault==='html')return new Response('<!doctype html>');
    if(fault==='short')return new Response(bytes.subarray(0,4));
    if(fault==='corrupt')return new Response(bytes.map(x=>x^1));
    if(fault==='stall')return new Response(new ReadableStream({start(controller){
      controller.enqueue(bytes.subarray(0,3));
      signal.addEventListener('abort',()=>{aborted.push(name);controller.error(signal.reason)});
      // Deliver the rest one turn after the simulated timeout.
      setImmediate(()=>setImmediate(()=>{
        if(!signal.aborted){controller.enqueue(bytes.subarray(3));controller.close();}
      }));
    }}));
    return new Response(bytes);
  }
  const {decompress,progress,manifest}=setup(false,respond,['data']);
  const [first,last]=manifest.data;
  const body=new Response(decompress('data')).arrayBuffer();
  if(error)await assert.rejects(body,error);
  else assert.deepEqual(new Uint8Array(await body),original);
  const retries=failures.length-(error?1:0);
  const retryCalls=[[last.name,'reload'],[last.name+'?retry','reload']];
  assert.deepEqual(calls,[[first.name,'default'],[last.name,'default'],...retryCalls.slice(0,retries)]);
  assert.deepEqual(aborted,failures.filter(x=>x==='stall').map(()=>last.name));
  assert.equal(progress[0],0);
  assert(progress.every((v,i)=>v<=1&&(!i||v>progress[i-1])));
  assert.equal(progress.at(-1)===1,!error);
}
test('Slab reduction and streaming depth decoding',checkStreams);
test('Resuming a download preserves data and counts each byte once',async()=>{
  await checkRetry(['offline',429]);
  await checkRetry([503,'short']);
  await checkRetry(['stall','corrupt']);
  await checkRetry(['html','html']);
  await checkRetry([404,404]);
});
test('Missing and persistently damaged parts stop retrying',async()=>{
  await checkRetry([403],/403/);
  await checkRetry([404,404,404],/Could not download/);
  await checkRetry(['corrupt','corrupt','corrupt'],/Could not download/);
});
