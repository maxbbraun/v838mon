// Both viewers measure progress in compressed bytes across all model streams.
const manifest=__MANIFEST__;
const embedded=__EMBEDDED__;
const totalBytes=Object.values(manifest).flat().reduce((sum,item)=>sum+item.bytes,0);
const incoming=new Map();
let loadedBytes=0,lastPercent=-1,stopped=false;
let activeRequest=null;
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
function fail(message){
  if(stopped)return;
  stopped=true;
  activeRequest?.abort();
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
// Verify one compressed part (at most 8 MiB) before passing it to gzip.
// A retry can then replace a partial response without replaying earlier bytes.
async function fetchPart({name,bytes},signal){
  const data=new Uint8Array(bytes);
  let credited=0;
  for(let attempt=0;attempt<3;attempt++){
    if(stopped||signal.aborted)throw Error('Download stopped.');
    const request=new AbortController();
    activeRequest=request;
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
        throw Error('The model download failed ('+response.status+'). Please try again.');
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
      if(stopped||signal.aborted||permanent)throw error;
      if(attempt===2)throw Error('Could not download the model. Check your connection and try again.');
      $('loadLabel').textContent='Retrying download';
    }finally{
      clearTimeout(timer);
      activeRequest=null;
    }
    await new Promise(resolve=>setTimeout(resolve,500*3**attempt));
    if(!stopped&&!signal.aborted)$('loadLabel').textContent='Loading 3D model';
  }
}
async function* download(id,signal){
  const parts=manifest[id];
  let pending=fetchPart(parts[0],signal);
  for(let part=0;part<parts.length;part++){
    const data=await pending;
    // Download at most one part ahead while gzip consumes the current one.
    if(part+1<parts.length){
      pending=fetchPart(parts[part+1],signal);
      // The consumer can cancel or yield before the next await observes a failure.
      pending.catch(()=>{});
    }
    for(let i=0;i<data.length;i+=65536)yield data.subarray(i,i+65536);
  }
}
function remoteStream(id){
  if(location.protocol==='file:')throw Error('Open this site through a web server or use the standalone Explorer file.');
  const stream=new AbortController();
  const chunks=download(id,stream.signal);
  return new ReadableStream({
    async pull(controller){
      const {done,value}=await chunks.next();
      if(done)controller.close();else controller.enqueue(value);
    },
    cancel(){stream.abort();activeRequest?.abort();return chunks.return();}
  });
}
// The first plane (or image row) is absolute. The rest are byte differences
// from the preceding plane. Uint8Array addition wraps modulo 256.
function restoreDepthDeltas(planeSize){
  if(!Number.isSafeInteger(planeSize)||planeSize<1)throw Error('Invalid depth plane size.');
  const previous=new Uint8Array(planeSize);
  const priorWords=new Uint32Array(previous.buffer,0,Math.floor(planeSize/4));
  let offset=0;
  return new TransformStream({
    transform(bytes,controller){
      // Gzip chunks can split a row or span multiple planes.
      let i=0;
      while(i<bytes.length){
        const end=Math.min(bytes.length,i+planeSize-offset);
        const start=bytes.byteOffset+i;
        if(start%4===0&&offset%4===0&&end-i>=4){
          const words=new Uint32Array(bytes.buffer,start,Math.floor((end-i)/4));
          const base=offset/4;
          // Add four bytes independently. The low seven bits sum to at
          // most 254, so no carry crosses a byte. XOR restores the high bits.
          for(let j=0;j<words.length;j++){
            const a=priorWords[base+j],b=words[j];
            const low=(a&0x7f7f7f7f)+(b&0x7f7f7f7f);
            words[j]=priorWords[base+j]=low^((a^b)&0x80808080);
          }
          i+=words.length*4;
          offset+=words.length*4;
        }
        // Handle unaligned spans and any trailing bytes.
        while(i<end){
          bytes[i]+=previous[offset];
          previous[offset++]=bytes[i++];
        }
        if(offset===planeSize)offset=0;
      }
      controller.enqueue(bytes);
    }
  });
}
function decompress(id,stride){
  if(typeof DecompressionStream==='undefined')throw Error('This viewer needs a browser with gzip decompression support.');
  const source=embedded?incoming.get(id).stream:remoteStream(id);
  const raw=source.pipeThrough(new DecompressionStream('gzip'));
  return raw.pipeThrough(restoreDepthDeltas(stride));
}
// Earth images store the four byte channels in order. Interleave them
// directly into the texture upload buffer as the rows arrive.
async function earthPixels(id){
  const area=cfg.earthSize**2;
  const pixels=new Uint8Array(area*4);
  const reader=decompress(id,cfg.earthSize).getReader();
  let pos=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    if(pos+value.length>pixels.length){
      await reader.cancel();
      throw Error('Invalid Earth projection size.');
    }
    for(let i=0;i<value.length;){
      const offset=pos%area;
      const end=i+Math.min(value.length-i,area-offset);
      let target=4*offset+Math.floor(pos/area);
      pos+=end-i;
      while(i<end){pixels[target]=value[i++];target+=4;}
    }
  }
  if(pos!==pixels.length)throw Error('Incomplete Earth projection.');
  return pixels;
}
progress(0);
