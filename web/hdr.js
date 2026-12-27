// Pack two baseline JPEGs without recompression. The map encodes 0–4 stops
// as 0–255, with the same gain applied to each linear-light base channel.
function gainMapJPEG(base,map){
  function split(j){
    if(j[0]!==255||j[1]!==216||j[j.length-2]!==255||j[j.length-1]!==217)
      throw Error('Incomplete JPEG');
    // Keep the encoder's JFIF, EXIF and ICC headers in their original order.
    let i=2;
    while(j[i]===255&&j[i+1]>=224&&j[i+1]<=239){
      const n=j[i+2]*256+j[i+3];
      if(!(n>=2&&i+2+n<j.length))throw Error('Invalid JPEG header');
      i+=2+n;
    }
    return [j.subarray(0,i),j.subarray(i)];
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
  const [mh,ms]=split(map),[bh,bs]=split(base);
  const info=xmp('hdrgm:GainMapMin="0" hdrgm:GainMapMax="4" hdrgm:Gamma="1" '+
    'hdrgm:OffsetSDR="0" hdrgm:OffsetHDR="0" hdrgm:HDRCapacityMin="0" '+
    'hdrgm:HDRCapacityMax="4" hdrgm:BaseRenditionIsHDR="False"');
  // ISO 21496-1 single channel, base primaries, rational headrooms,
  // log gain endpoints, gamma, and zero SDR and HDR offsets.
  const params=iso([64,...[0,4,0,4,1,0,0].flatMap(x=>[...u32(x),...u32(1)])]);
  const secondary=new Blob([mh,info,params,ms]);
  const item=(role,attrs='')=>'<rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="'+
    role+'" Item:Mime="image/jpeg"'+attrs+'/></rdf:li>';
  const directory=xmp('xmlns:Container="http://ns.google.com/photos/1.0/container/" '+
    'xmlns:Item="http://ns.google.com/photos/1.0/container/item/"',
    '<Container:Directory><rdf:Seq>'+item('Primary')+item('GainMap',' Item:Length="'+
    secondary.size+'"')+'</rdf:Seq></Container:Directory>');
  const version=iso([]);
  // MPF offsets are relative to the TIFF header. Its 50-byte prefix holds
  // the byte order, the IFD and its three tags, followed by two 16-byte entries.
  const primarySize=base.length+directory.length+version.length+90;
  const index=app(226,'MPF\0MM',[
    ...u16(42),...u32(8),...u16(3),
    ...u16(0xb000),...u16(7),...u32(4),48,49,48,48,
    ...u16(0xb001),...u16(4),...u32(1),...u32(2),
    ...u16(0xb002),...u16(7),...u32(32),...u32(50),...u32(0),
    ...u32(0x030000),...u32(primarySize),...u32(0),...u32(0),
    ...u32(0),...u32(secondary.size),...u32(82+bs.length),...u32(0)]);
  return new Blob([bh,directory,version,index,bs,secondary],{type:'image/jpeg'});
}

// Deliver the paired exposures to the browser as a single image. It can now
// adapt the gain when the display or its brightness changes, even at rest.
function highRange(onChange){
  if(!canvas.toBlob || !Image.prototype.decode)return null;
  const range=matchMedia('(dynamic-range: high)');
  let active=null;
  // A gain-map JPEG already contains its SDR rendition. Once we need one,
  // leave it in place across screen changes and let the browser composite it.
  function enable(){
    if(!range.matches||stopped)return;
    range.removeEventListener('change',enable);
    active=presenter();
    onChange();
  }
  function presenter(){
    let shown=null,pending=0,serial=0,latest=0,closed=false;
    function close(){
      closed=true;
      if(shown){shown.remove();URL.revokeObjectURL(shown.src);shown=null;}
      canvas.style.visibility='';
      if(active?.close===close)active=null;
    }
    function jpeg(){
      // Tiny motion previews avoid scheduling two idle encodes. Full frames
      // always encode asynchronously, keeping pointer events responsive.
      if(canvas.width*canvas.height<=280800&&Uint8Array.fromBase64){
        const data=canvas.toDataURL('image/jpeg',1);
        return Uint8Array.fromBase64(data.slice(data.indexOf(',')+1));
      }
      return new Promise((resolve,reject)=>{
        canvas.toBlob(b=>b?.type==='image/jpeg'?resolve(b):reject(Error('JPEG unavailable')),'image/jpeg',1);
      }).then(b=>b.arrayBuffer()).then(data=>new Uint8Array(data));
    }
    async function present(draw){
      const frame=++serial;
      pending++;
      let url,timer,finished=false;
      try{
        // Suppress the SDR preview only at startup. A visible canvas must
        // stay on screen until the first gain-map image has decoded.
        if(!shown&&!document.body.dataset.earth&&!document.body.dataset.ready)canvas.style.visibility='hidden';
        let map;
        try{draw(true);map=jpeg();}finally{draw(false);}
        const base=jpeg();
        const image=new Image();
        image.alt='';image.draggable=false;
        image.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;dynamic-range-limit:no-limit';
        const decode=async()=>{
          const [sdr,extra]=await Promise.all([base,map]);
          if(finished||closed||frame<latest)return;
          url=URL.createObjectURL(gainMapJPEG(sdr,extra));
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
        canvas.style.visibility='';
      }catch{
        if(!closed&&frame===serial){close();onChange();}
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
