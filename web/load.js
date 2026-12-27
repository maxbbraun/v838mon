// Count actual compressed model bytes, before gzip decoding. Both the static site and
// the standalone file present the same four streams to WebGL in the same order.
const manifest=__MANIFEST__;
const embedded=__EMBEDDED__;
const totalBytes=Object.values(manifest).flat().reduce((sum,item)=>sum+item.bytes,0);
const incoming=new Map();
let loadedBytes=0,stopped=false;
function progress(n) {
  if(stopped)return;
  loadedBytes+=n;
  const percent=Math.floor(100*loadedBytes/totalBytes);
  $('progress').value=loadedBytes/totalBytes;
  $('percent').textContent=percent+'%';
  if(n!==0&&percent<100)return;
  $('loadLabel').textContent=percent===100?'Preparing the view':'Loading 3D model';
}
function fail(message){
  if(stopped)return;
  stopped=true;
  $('status').hidden=false;$('status').classList.add('error');
  $('loadLabel').textContent=message;
  $('retry').hidden=false;$('hud').hidden=true;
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
  }catch(e){fail('Could not read the model. Check the file and try again.')}
  finally{tag.remove();script.remove();}
}
async function* download(id){
  for(const {name,bytes} of manifest[id]){
    const response=await fetch(name);
    if(!response.ok||!response.body)throw Error('The model download failed ('+response.status+'). Please try again.');
    const reader=response.body.getReader();
    let count=0;
    try {
      while(true){
        const chunk=await reader.read();
        if(chunk.done)break;
        count+=chunk.value.byteLength;
        if(count>bytes)throw Error('Unexpected model size. Check the published files.');
        progress(chunk.value.byteLength);
        yield chunk.value;
      }
      if(count!==bytes)throw Error('The model download was interrupted. Please try again.');
    }finally{reader.releaseLock();}
  }
}
function remoteStream(id){
  if(location.protocol==='file:')throw Error('Open this site through a web server or use the standalone Explorer file.');
  const chunks=download(id);
  return new ReadableStream({
    async pull(controller){
      const {done,value}=await chunks.next();
      if(done)controller.close();else controller.enqueue(value);
    },
    cancel(){return chunks.return();}
  });
}
// The first plane is absolute. Each later byte is a difference from the
// same pixel one plane earlier. Uint8Array addition wraps modulo 256.
function restoreDepthDeltas(planeSize){
  const previous=new Uint8Array(planeSize);
  let offset=0;
  return new TransformStream({
    transform(bytes,controller){
      // Gzip chunks can split a row or span multiple planes.
      for(let i=0;i<bytes.length;i++){
        bytes[i]+=previous[offset];
        previous[offset]=bytes[i];
        if(++offset===planeSize)offset=0;
      }
      controller.enqueue(bytes);
    }
  });
}
function decompress(id){
  if(typeof DecompressionStream==='undefined')throw Error('This viewer needs a browser with gzip decompression support.');
  const source=embedded?incoming.get(id).stream:remoteStream(id);
  const raw=source.pipeThrough(new DecompressionStream('gzip'));
  return id==='data'?raw.pipeThrough(restoreDepthDeltas(cfg.nx*cfg.ny)):raw;
}
progress(0);
