// PNG tEXt uses Latin-1. The viewer's labels, numbers and URL are all ASCII.
function pngText(key,value){
  const data=new TextEncoder().encode('tEXt'+key+'\0'+value);
  const chunk=new Uint8Array(data.length+8),words=new DataView(chunk.buffer);
  words.setUint32(0,data.length-4);
  chunk.set(data,4);
  // CRC-32 covers the chunk type and data, excluding the length.
  let crc=0xffffffff;
  for(const byte of data){
    crc^=byte;
    for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  words.setUint32(chunk.length-4,~crc);
  return chunk;
}

function pngWithMetadata(png,source,settings){
  const {camera,exposureStops,contrast,interpolate,color,star,slice}=settings;
  const {view,yawDeg,pitchDeg,zoom,centerLy}=camera;
  const round=n=>Number(n.toFixed(3)),on=b=>b?'on':'off';
  const name=view[0].toUpperCase()+view.slice(1);
  const range=slice.active?slice.rangeLy.map(round).join(' to ')+' ly':'full volume';
  const description=[
    'V838 Monocerotis - light echo tomography at '+source,
    name+' view (yaw '+round(yawDeg)+' deg, pitch '+round(pitchDeg)+' deg)',
    'Zoom '+round(zoom)+'x, center ('+centerLy.map(round).join(', ')+') ly',
    'Exposure '+exposureStops+' stops, contrast '+contrast,
    'Slice '+slice.axis+', '+range,
    'Interpolate '+on(interpolate)+', color '+on(color)+', star '+on(star)+
      (star&&!slice.containsStar?' (outside slice)':'')
  ].join('\n');
  // Insert text after the 8-byte signature and 25-byte IHDR. Keep the
  // browser's color profile and compressed image data byte for byte.
  return new Blob([png.slice(0,33),
    pngText('Title','V838 Monocerotis'),pngText('Source',source),
    pngText('Description',description),pngText('Viewer settings',JSON.stringify(settings)),
    png.slice(33)],{type:'image/png'});
}
