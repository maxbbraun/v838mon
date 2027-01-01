// Both viewers measure progress in compressed bytes across all model streams.
const manifest=__MANIFEST__;
const embedded=__EMBEDDED__;
const modelReadError=embedded?'Could not read the model. Check the file.':'Could not download the model';
const parts=Object.values(manifest).flat();
const totalBytes=parts.reduce((sum,item)=>sum+item.bytes,0);
const incoming=new Map();
let loadedBytes=0,lastPercent=-1,stopped=false;
const modelDownload=new AbortController();
function report(name,error){
  if(error)console.warn('[V838]',name,error);
  else console.info('[V838]',name);
  try{globalThis.trackViewerEvent?.(name);}catch{}
}
function progress(n) {
  if(stopped)return;
  loadedBytes+=n;
  const percent=Math.floor(100*loadedBytes/totalBytes);
  if(percent===lastPercent)return;
  lastPercent=percent;
  $('progress').value=loadedBytes/totalBytes;
  $('percent').textContent=percent+'%';
  if(n!==0&&percent<100)return;
  $('loadLabel').textContent=percent===100?'Preparing the view':'Loading 3D model';
}
function fail(message,reason='start_error'){
  if(stopped)return;
  stopped=true;
  modelDownload.abort();
  stage.hidden=true;
  $('status').hidden=false;$('status').classList.add('error');
  $('loadLabel').textContent=message?.replace(/^([^.!?]+)\.$/,'$1');
  $('retry').hidden=false;$('hud').hidden=true;
  report(message===modelReadError?'model_error':reason,message);
}
$('retry').onclick=()=>location.reload();
if(embedded){
  for(const id in manifest){
    const item={count:0};
    item.stream=new ReadableStream({start(controller){item.sink=controller}});
    incoming.set(id,item);
  }
  document.addEventListener('DOMContentLoaded',()=>{
    if(loadedBytes!==totalBytes)fail('The model is incomplete. Download the entire file and reopen it.');
  });
}
function part(id){
  const script=document.currentScript,tag=script.previousElementSibling;
  try{
    if(stopped)return;
    const str=tag.textContent,entry=incoming.get(id);
    let bytes;
    if(Uint8Array.fromBase64)bytes=Uint8Array.fromBase64(str);
    else{
      const bin=atob(str);
      bytes=new Uint8Array(bin.length);
      for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
    }
    entry.count+=bytes.length;
    entry.sink.enqueue(bytes);
    progress(bytes.length);
    if(entry.count===manifest[id][0].bytes)entry.sink.close();
  }catch{fail(modelReadError)}
  finally{tag.remove();script.remove();}
}
// Verify one compressed part (at most 8 MiB) before passing it to gzip.
// A retry can then replace a partial response without replaying earlier bytes.
async function fetchPart({name,bytes},signal){
  const data=new Uint8Array(bytes);
  let credited=0;
  for(let attempt=0;attempt<3;attempt++){
    if(stopped||signal.aborted)throw Error('Download stopped.');
    const request=new AbortController();
    const abort=()=>request.abort();
    signal.addEventListener('abort',abort,{once:true});
    let timer,permanent=false;
    function watch(){
      clearTimeout(timer);
      timer=setTimeout(()=>request.abort(),25000);
    }
    let count=0;
    try {
      watch();
      // Refresh the browser cache first, then use a separate CDN cache key.
      const url=attempt===2?name+'?retry':name;
      const response=await fetch(url,{signal:request.signal,cache:attempt?'reload':'default'});
      if(!response.ok||!response.body){
        // A new viewer can reach an edge before all of its model files.
        permanent=response.status>=400&&response.status<500&&![404,408,429].includes(response.status);
        throw Error('Model download failed (HTTP '+response.status+')');
      }
      const reader=response.body.getReader();
      while(true){
        watch();
        const chunk=await reader.read();
        if(chunk.done)break;
        if(count+chunk.value.length>bytes)throw Error('Unexpected model size.');
        data.set(chunk.value,count);
        count+=chunk.value.length;
        // Leave the final byte pending until the integrity check succeeds.
        const next=Math.min(count,bytes-1);
        if(next>credited){progress(next-credited);credited=next;}
      }
      clearTimeout(timer);
      if(count!==bytes)throw Error('Incomplete model part.');
      if(globalThis.crypto?.subtle){
        const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
        const prefix=Array.from(hash.subarray(0,7),v=>v.toString(16).padStart(2,'0')).join('');
        if(!name.endsWith('-'+prefix+'.bin'))throw Error('Damaged model part.');
      }
      progress(bytes-credited);
      return data;
    }catch(error){
      request.abort();
      if(stopped||signal.aborted||permanent||attempt===2)throw error;
      report('model_retry',error);
      $('loadLabel').textContent='Retrying download';
    }finally{
      clearTimeout(timer);
      signal.removeEventListener('abort',abort);
    }
    await new Promise(resolve=>setTimeout(resolve,500*3**attempt));
    if(!stopped&&!signal.aborted)$('loadLabel').textContent='Loading 3D model';
  }
}
// Fetch at most two parts and consume them in manifest order, even when
// the smaller part at the end of a volume arrives first.
const pendingParts=[];
let nextPart=0;
function prefetch(limit=1){
  while(pendingParts.length<limit&&nextPart<parts.length){
    const part=parts[nextPart++];
    const data=fetchPart(part,modelDownload.signal);
    // Handle early rejection on cancellation. The consumer still sees the error.
    data.catch(()=>{});
    pendingParts.push({part,data});
  }
}
async function* download(id){
  for(const part of manifest[id]){
    // Give the first part full bandwidth to get decompression started.
    prefetch(part===parts[0]?1:2);
    const pending=pendingParts.shift();
    if(pending?.part!==part)throw Error(modelReadError);
    const data=await pending.data;
    prefetch();
    for(let i=0;i<data.length;i+=65536)yield data.subarray(i,i+65536);
  }
}
function remoteStream(id){
  if(location.protocol==='file:')throw Error('Open this site through a web server or use the standalone viewer.');
  const chunks=download(id);
  return new ReadableStream({
    async pull(controller){
      const {done,value}=await chunks.next();
      if(done)controller.close();else controller.enqueue(value);
    },
    cancel(){modelDownload.abort();return chunks.return();}
  });
}
// Each byte is a difference from the same position in the preceding plane.
// The small SIMD decoder (deltas.wat) is optional, including on restricted pages.
let deltaModule;
try{
  const code=Uint8Array.from(atob('__DELTAS__'),c=>c.charCodeAt(0));
  deltaModule=new WebAssembly.Module(code);
}catch{}
function deltaSlab(stride){
  if(!Number.isSafeInteger(stride)||stride<1)throw Error('Invalid delta stride.');
  // Reserve a leading plane so the predictor also spans slab boundaries.
  const size=stride*(1+Math.ceil(1048576/stride));
  let bytes,add;
  if(deltaModule&&stride%16===0){
    try{
      const mem=new WebAssembly.Memory({initial:Math.ceil(size/65536)});
      add=new WebAssembly.Instance(deltaModule,{js:{mem}}).exports.add;
      bytes=new Uint8Array(mem.buffer,0,size);
    }catch{}
  }
  bytes??=new Uint8Array(size);
  const raw=bytes.subarray(stride);
  function restore(length){
    if(!length||length>raw.length||length%stride)throw Error(modelReadError);
    if(add)add(stride,length);
    else for(let i=0;i<length;i++)raw[i]+=bytes[i];
    bytes.copyWithin(0,length,length+stride);
    return raw.subarray(0,length);
  }
  return {raw,restore};
}
function decompress(id){
  if(typeof DecompressionStream==='undefined')throw Error('This viewer needs a browser with gzip decompression support.');
  const source=embedded?incoming.get(id).stream:remoteStream(id);
  return source.pipeThrough(new DecompressionStream('gzip'));
}
progress(0);
