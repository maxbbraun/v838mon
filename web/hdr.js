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

function synchronousJPEG(width,height){
  return width*height<=280800&&!!Uint8Array.fromBase64;
}
function canvasJPEG(){
  // Encode small previews synchronously to reduce latency. Larger frames
  // use asynchronous encoding to keep pointer events responsive.
  if(synchronousJPEG(canvas.width,canvas.height)){
    const data=canvas.toDataURL('image/jpeg',1);
    return Uint8Array.fromBase64(data.slice(data.indexOf(',')+1));
  }
  return new Promise((resolve,reject)=>{
    canvas.toBlob(b=>b?.type==='image/jpeg'?resolve(b):reject(Error('JPEG unavailable')),'image/jpeg',1);
  }).then(b=>b.arrayBuffer()).then(data=>new Uint8Array(data));
}

// Start both snapshots in the same task. Restore the SDR image before
// yielding so interaction can continue while the two JPEGs are encoded.
async function captureJPEG(draw,map){
  // Switching between color and grayscale leaves the gain map unchanged.
  try{
    if(!map){draw(true);map=canvasJPEG();}
  }finally{draw(false);}
  const base=canvasJPEG();
  if(base instanceof Uint8Array)return [base,map];
  // One failed callback does not stop the browser encoding the other layer.
  const pair=await Promise.allSettled([base,map]);
  return pair.map(layer=>{
    if(layer.status==='rejected')throw layer.reason;
    return layer.value;
  });
}

// The browser adapts the gain to display brightness even when the camera is still.
function highRange(onChange){
  if(!canvas.toBlob || !Image.prototype.decode)return null;
  const range=matchMedia('(dynamic-range: high)');
  // Canceling a frame cannot stop toBlob. Keep its slot until both JPEGs
  // finish or the frame reaches its deadline, even across display changes.
  const encoding=new Set();
  function encoderBusy(width,height){
    return encoding.size>=2&&!synchronousJPEG(width,height);
  }
  let high=range.matches,active=high?presenter():null,failed=false;
  let retryTimer=0,retries=0,recovering=false;
  function cancelRetry(){
    clearTimeout(retryTimer);
    retryTimer=0;
  }
  function updateRange(){
    if(stopped)return;
    cancelRetry();
    if(high&&!range.matches){
      report('hdr_display_sdr');
      // Recheck once if the display switches back without a second event.
      if(!document.hidden)retryTimer=setTimeout(()=>{
        retryTimer=0;
        if(range.matches)updateRange();
      },1000);
    }
    high=range.matches;
    failed=false;
    if(high)active??=presenter();
    else{
      // Stop capturing immediately but keep the last image visible until
      // the canvas has drawn its first SDR frame.
      active?.suspend();
      retries=0;
    }
    onChange();
  }
  function visibilityChanged(){
    // Background tabs can pause an encode for longer than its deadline.
    if(document.hidden){
      cancelRetry();
      active?.suspend();
    }else updateRange();
  }
  function focus(){
    if(document.hidden||stopped)return;
    if(failed||high!==range.matches)updateRange();
    else if(high)active?.refreshImage();
  }
  // Leave the last image in place until its SDR replacement is drawn.
  // A settled redraw must not postpone an already scheduled retry.
  function renderedSDR(preview){
    if(active){
      active.close();
      if(failed){
        recovering=true;
        report('hdr_fallback');
      }
    }
    if(!high){
      if(!preview&&range.matches)updateRange();
      return;
    }
    if(document.hidden||preview){cancelRetry();return;}
    if(retryTimer)return;
    const delay=[1000,3000,10000][retries]??30000;
    retryTimer=setTimeout(()=>{
      retryTimer=0;
      if(document.hidden)return;
      retries++;
      updateRange();
    },delay);
  }
  function presenter(){
    let shown=null,serial=0,latest=0,closed=false,renew=false,compareTimer=0;
    const pending=new Set();
    function refreshImage(){
      if(!pending.size&&shown?.key&&!renew){
        renew=true;
        onChange();
      }
    }
    function cancelPending(){
      latest=++serial;
      for(const cancel of pending)cancel();
      pending.clear();
    }
    function suspend(){
      clearTimeout(compareTimer);
      renew=true;
      cancelPending();
    }
    // Keep two comparisons at the same camera and slider settings. A toggle
    // preview occupies the slot its full image will replace.
    const recent=new Map();
    function show(entry){
      const changed=entry.key!==shown?.key;
      if(shown){
        shown.image.replaceWith(entry.image);
        if(!shown.slot)URL.revokeObjectURL(shown.image.src);
      }else stage.append(entry.image);
      shown=entry;
      if(entry.slot){
        const previous=recent.get(entry.slot);
        if(previous&&previous!==entry)URL.revokeObjectURL(previous.image.src);
        recent.delete(entry.slot);
        recent.set(entry.slot,entry);
      }
      const limit=entry.slot?2:1;
      for(const [key,other] of recent){
        if(other.comparison!==entry.comparison||recent.size>limit){
          URL.revokeObjectURL(other.image.src);
          recent.delete(key);
        }
      }
      // A successful decode can still present only the SDR base. Give the
      // settled comparison one fresh decode without repeating either encode.
      clearTimeout(compareTimer);
      if(changed&&entry.key&&recent.size===2)compareTimer=setTimeout(refreshImage,400);
      if(recovering){
        recovering=false;
        report('hdr_recovered');
      }
      renew=false;
      retries=0;
      canvas.style.visibility='';
    }
    function reusePreview(view,color){
      const cached=recent.get(view+':'+color);
      if(!cached||cached.key)return false;
      cancelPending();
      if(shown!==cached)show(cached);
      return true;
    }
    function reuse(view,color){
      const cached=recent.get(view+':'+color);
      if(!cached?.key)return null;
      // Select the cached image immediately. Even if its optional refresh
      // fails, a late decode of the previous selection must not replace it.
      const refresh=renew;
      cancelPending();
      if(shown!==cached)show(cached);
      // Decode again after a tab or display transition without rerendering
      // the volume or re-encoding either JPEG.
      if(refresh){
        renew=false;
        return present(null,view,color,cached.comparison,{cached});
      }
      return Promise.resolve();
    }
    function close(){
      closed=true;
      suspend();
      if(shown){
        shown.image.remove();
        if(!shown.slot)URL.revokeObjectURL(shown.image.src);
        shown=null;
      }
      for(const {image} of recent.values())URL.revokeObjectURL(image.src);
      recent.clear();
      canvas.style.visibility='';
      if(active?.close===close)active=null;
    }
    async function present(draw,view=null,color=true,comparison=null,{cached,prepare,previewFor}={}){
      const frame=++serial;
      const key=view&&view+':'+color;
      const slot=key||(previewFor&&previewFor+':'+color);
      const needed=()=>!closed&&frame===serial&&(!key||key!==shown?.key);
      let url,timer,cancel,blob=cached?.blob,finished=false;
      try{
        // Hide the canvas only at startup. During a display change, keep the
        // previous image visible until the new gain map finishes decoding.
        if(!shown&&!document.body.dataset.ready)canvas.style.visibility='hidden';
        const image=new Image();
        image.alt='';image.draggable=false;
        image.className=canvas.className;
        const decode=async()=>{
          let map=cached?.map;
          if(!blob){
            if(prepare&&!await prepare(()=>!finished&&needed()))return;
            const opposite=view&&recent.get(view+':'+!color);
            encoding.add(cancel);
            try{
              const [sdr,gain]=await captureJPEG(draw,opposite?.map);
              if(finished||closed||frame<latest)return;
              map=gain;
              blob=gainMapJPEG(sdr,map);
            }finally{
              encoding.delete(cancel);
              if(finished)clearTimeout(timer);
            }
          }
          url=URL.createObjectURL(blob);
          image.src=url;
          try{
            // Small motion frames can paint on load. Wait for an explicit
            // decode before replacing a settled full-resolution image.
            if(key)await image.decode();
            else await new Promise((resolve,reject)=>{
              image.onload=resolve;image.onerror=reject;
            });
          }
          catch(e){
            // Retry a transient decode failure once within the original deadline.
            if(finished||!needed())throw e;
            URL.revokeObjectURL(url);
            url=URL.createObjectURL(blob);
            image.src=url;
            await image.decode();
          }
          return map;
        };
        const timeout=new Promise((resolve,reject)=>{
          cancel=resolve;
          // Mobile browsers can defer full-size JPEG encoding for several
          // seconds. Keep the shorter deadline for startup and motion.
          const delay=key&&document.body.dataset.ready?5500:1800;
          timer=setTimeout(()=>{
            encoding.delete(cancel);
            reject(Error('HDR frame timeout'));
          },delay);
        });
        pending.add(cancel);
        const map=await Promise.race([decode(),timeout]);
        if(!map||closed||frame<latest||(cached&&frame!==serial))return;
        latest=frame;
        if(!cached&&key&&shown?.key===key)return;
        // Only a full-size gain map can be shared across Color settings.
        show({image,key,slot,map:key?map:null,comparison,blob});
        url=null;
      }catch(error){
        if(needed()&&!document.hidden){
          const cause=error?.message==='HDR frame timeout'?'hdr_timeout':blob?'hdr_decode_error':'hdr_encode_error';
          report(cause,error);
          failed=true;
          suspend();
          onChange();
        }
      }finally{
        finished=true;
        if(!encoding.has(cancel))clearTimeout(timer);
        if(url)URL.revokeObjectURL(url);
        pending.delete(cancel);
      }
    }
    return {present,reuse,reusePreview,cancelPending,suspend,refreshImage,close,encoderBusy,get full(){return pending.size>=2;}};
  }
  range.addEventListener('change',updateRange);
  document.addEventListener('visibilitychange',visibilityChanged);
  window.addEventListener('focus',focus);
  function stop(){
    cancelRetry();
    range.removeEventListener('change',updateRange);
    document.removeEventListener('visibilitychange',visibilityChanged);
    window.removeEventListener('focus',focus);
    active?.close();
  }
  return {get current(){return high&&!failed?active:null;},renderedSDR,stop};
}
