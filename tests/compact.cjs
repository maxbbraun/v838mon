const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../web/compact.js','utf8');
const reduceSlab=vm.runInNewContext(source+'\nreduceSlab');
const reduce=(input,kind)=>Array.from(reduceSlab(Uint8Array.from(input),2,2,1,kind));
assert.deepEqual(reduce([255,0,0,0],'data'),[128]);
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
    const v=kind==='data'?255*Math.sqrt(mean(x=>(x/255)**2)):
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
console.log('All slab tests passed.');
