// Combine the SDR image and gain map without recompressing either JPEG.
// Map values 0–255 encode 0–4 stops of gain, shared by all linear RGB channels.
function gainMapJPEG(base,map,metadata=''){
  function split(j){
    if(j[0]!==255||j[1]!==216||j[j.length-2]!==255||j[j.length-1]!==217)
      throw Error('Incomplete JPEG');
    // Keep the encoder's JFIF, EXIF and ICC headers in their original order.
    let i=2,hasProfile=false;
    while(j[i]===255&&j[i+1]>=224&&j[i+1]<=239){
      const n=j[i+2]*256+j[i+3];
      if(!(n>=2&&i+2+n<j.length))throw Error('Invalid JPEG header');
      if(j[i+1]===226&&String.fromCharCode(...j.subarray(i+4,i+16))==='ICC_PROFILE\0')hasProfile=true;
      i+=2+n;
    }
    return [j.subarray(0,i),j.subarray(i),hasProfile];
  }
  const u16=n=>[n>>>8,n&255],u32=n=>[...u16(n>>>16),...u16(n&65535)];
  const app=(id,text,data=[])=>{
    const bytes=new TextEncoder().encode(text);
    return new Uint8Array([255,id,...u16(2+bytes.length+data.length),...bytes,...data]);
  };
  const xmp=(attrs,body='')=>app(225,'http://ns.adobe.com/xap/1.0/\0'+
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'+
    '<rdf:Description rdf:about="" xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0" '+
    attrs+'>'+body+'</rdf:Description></rdf:RDF></x:xmpmeta>');
  const iso=fields=>app(226,'urn:iso:std:iso:ts:21496:-1\0',[0,0,0,0,...fields]);
  const [mh,ms]=split(map),[bh,bs,hasProfile]=split(base);
  const profile=hasProfile?new Uint8Array():app(226,'ICC_PROFILE\0',[1,1,...srgb]);
  const info=xmp('hdrgm:GainMapMin="0" hdrgm:GainMapMax="4" hdrgm:Gamma="1" '+
    'hdrgm:OffsetSDR="0" hdrgm:OffsetHDR="0" hdrgm:HDRCapacityMin="0" '+
    'hdrgm:HDRCapacityMax="4" hdrgm:BaseRenditionIsHDR="False"');
  // ISO 21496-1 uses one channel and the base image's color primaries here.
  // The seven fractions encode two headrooms, two log gains, gamma and two offsets.
  const params=iso([64,...[0,4,0,4,1,0,0].flatMap(x=>[...u32(x),...u32(1)])]);
  const secondary=new Blob([mh,info,params,ms]);
  const item=(role,attrs='')=>'<rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="'+
    role+'" Item:Mime="image/jpeg"'+attrs+'/></rdf:li>';
  const directory=xmp('xmlns:Container="http://ns.google.com/photos/1.0/container/" '+
    'xmlns:Item="http://ns.google.com/photos/1.0/container/item/" xmlns:dc="http://purl.org/dc/elements/1.1/"',
    '<Container:Directory><rdf:Seq>'+item('Primary')+item('GainMap',' Item:Length="'+
    secondary.size+'"')+'</rdf:Seq></Container:Directory>'+metadata);
  const version=iso([]);
  // MPF offsets are relative to the TIFF header. Its 50-byte prefix holds
  // the byte order, the IFD and its three tags, followed by two 16-byte entries.
  const primarySize=base.length+profile.length+directory.length+version.length+90;
  const index=app(226,'MPF\0MM',[
    ...u16(42),...u32(8),...u16(3),
    ...u16(0xb000),...u16(7),...u32(4),48,49,48,48,
    ...u16(0xb001),...u16(4),...u32(1),...u32(2),
    ...u16(0xb002),...u16(7),...u32(32),...u32(50),...u32(0),
    ...u32(0x030000),...u32(primarySize),...u32(0),...u32(0),
    ...u32(0),...u32(secondary.size),...u32(82+bs.length),...u32(0)]);
  return new Blob([bh,profile,directory,version,index,bs,secondary],{type:'image/jpeg'});
}

function canvasJPEG(){
  // Encode small previews synchronously to reduce latency. Larger frames
  // use asynchronous encoding to keep pointer events responsive.
  if(canvas.width*canvas.height<=280800&&Uint8Array.fromBase64){
    const data=canvas.toDataURL('image/jpeg',1);
    return Uint8Array.fromBase64(data.slice(data.indexOf(',')+1));
  }
  return new Promise((resolve,reject)=>{
    canvas.toBlob(b=>b?.type==='image/jpeg'?resolve(b):reject(Error('JPEG unavailable')),'image/jpeg',1);
  }).then(b=>b.arrayBuffer()).then(data=>new Uint8Array(data));
}

// Start both snapshots in the same task. Restore the SDR image before
// yielding so interaction can continue while the two JPEGs are encoded.
async function captureJPEG(draw,map,encode=canvasJPEG){
  // Switching between color and grayscale leaves the gain map unchanged.
  try{
    if(!map){draw(true);map=encode(true);}
  }finally{draw(false);}
  return Promise.all([encode(false),map]);
}

// Each worker reuses one surface for its half of the HDR image.
function jpegWorker(){
  let surface,ctx;
  self.onmessage=async({data:{id,bitmap}})=>{
    try{
      try{
        const {width,height}=bitmap;
        if(!surface||surface.width!==width||surface.height!==height){
          surface=new OffscreenCanvas(width,height);
          ctx=surface.getContext('2d',{alpha:false,willReadFrequently:true});
        }
        ctx.drawImage(bitmap,0,0);
      }finally{bitmap.close();}
      const blob=await surface.convertToBlob({type:'image/jpeg',quality:1});
      if(blob.type!=='image/jpeg')throw Error('JPEG unavailable');
      const bytes=await blob.arrayBuffer();
      self.postMessage({id,bytes},[bytes]);
    }catch{self.postMessage({id});}
  };
}

function parallelJPEG(){
  if(!globalThis.Worker||!globalThis.createImageBitmap||
     !globalThis.OffscreenCanvas?.prototype.convertToBlob)return null;
  const workers=[],jobs=new Map();
  let url,serial=0;
  function close(){
    for(const worker of workers)worker.terminate();
    workers.length=0;
    if(url)URL.revokeObjectURL(url);
    url=null;
    for(const job of jobs.values())job.reject(Error('JPEG worker stopped'));
    jobs.clear();
  }
  try{
    const script=new Blob(['('+jpegWorker.toString()+')()'],{type:'text/javascript'});
    url=URL.createObjectURL(script);
    for(let i=0;i<2;i++){
      const worker=new Worker(url);
      workers.push(worker);
      worker.onerror=worker.onmessageerror=close;
      worker.onmessage=({data:{id,bytes}})=>{
        const job=jobs.get(id);
        if(!job)return;
        jobs.delete(id);
        if(bytes)job.resolve(new Uint8Array(bytes));
        else job.reject(Error('JPEG encoding failed'));
      };
    }
  }catch{close();return null;}
  async function encode(gain){
    const bitmap=await createImageBitmap(canvas);
    return new Promise((resolve,reject)=>{
      const id=++serial;
      try{
        workers[gain?1:0].postMessage({id,bitmap},[bitmap]);
        jobs.set(id,{resolve,reject});
      }catch(error){bitmap.close();reject(error);}
    });
  }
  return {encode,close};
}

// The browser adapts the gain to display brightness even when the camera is still.
function highRange(onChange){
  if(!canvas.toBlob || !Image.prototype.decode)return null;
  const range=matchMedia('(dynamic-range: high)');
  let active=null;
  // Retain the decoded image across display changes. Its SDR base also
  // works on screens without HDR support.
  function enable(){
    if(!range.matches||stopped)return;
    range.removeEventListener('change',enable);
    active=presenter();
    onChange();
  }
  function presenter(){
    let shown=null,pending=0,serial=0,latest=0,closed=false;
    let parallel=parallelJPEG();
    // Keep the two most recent settled views compressed for comparisons.
    // Only the visible image needs to stay decoded.
    const recent=new Map();
    let shownKey=null;
    function close(){
      closed=true;
      parallel?.close();
      recent.clear();
      if(shown){shown.remove();URL.revokeObjectURL(shown.src);shown=null;}
      canvas.style.visibility='';
      if(active?.close===close)active=null;
    }
    async function present(draw,view=null,color=true){
      const frame=++serial;
      const key=view&&view+':'+color;
      if(key&&key===shownKey){latest=frame;return;}
      pending++;
      let url,timer,finished=false;
      let cached=recent.get(key);
      try{
        // Hide the canvas only at startup. During a display change, keep the
        // previous image visible until the new gain map finishes decoding.
        if(!shown&&!document.body.dataset.earth&&!document.body.dataset.ready)canvas.style.visibility='hidden';
        const image=new Image();
        image.alt='';image.draggable=false;
        image.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;dynamic-range-limit:no-limit';
        const decode=async()=>{
          if(!cached){
            const map=view&&recent.get(view+':'+!color)?.map;
            const [sdr,extra]=await captureJPEG(draw,map,parallel?.encode);
            if(finished||closed||frame<latest)return;
            cached={blob:gainMapJPEG(sdr,extra),map:extra};
          }
          url=URL.createObjectURL(cached.blob);
          image.src=url;
          await image.decode();
        };
        const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('HDR frame timeout')),1800);});
        await Promise.race([decode(),timeout]);
        if(closed||frame<latest)return;
        latest=frame;
        if(shown){
          shown.replaceWith(image);
          URL.revokeObjectURL(shown.src);
        }else stage.append(image);
        shown=image;url=null;
        shownKey=key;
        if(key){
          recent.delete(key);
          recent.set(key,cached);
          if(recent.size>2)recent.delete(recent.keys().next().value);
        }
        canvas.style.visibility='';
      }catch{
        if(!closed&&frame===serial){
          // Request a fresh frame. The WebGL canvas may already hold a newer view.
          if(parallel){parallel.close();parallel=null;canvas.style.visibility='';}
          else close();
          onChange();
        }
      }finally{
        finished=true;
        clearTimeout(timer);
        if(url)URL.revokeObjectURL(url);
        pending--;
      }
    }
    return {present,close,get full(){return pending>=2;}};
  }
  if(range.matches)active=presenter();
  else range.addEventListener('change',enable);
  return {get current(){return active;},stop(){range.removeEventListener('change',enable);active?.close();active=null;}};
}
