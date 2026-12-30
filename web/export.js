// FNV-1a over the same UTF-8 settings JSON embedded in the JPEG.
function settingsHash(json){
  let hash=0x811c9dc5;
  for(const byte of new TextEncoder().encode(json))hash=Math.imul(hash^byte,0x01000193);
  return (hash>>>0).toString(16).padStart(8,'0');
}

// Include the view in the primary image's XMP packet alongside the gain map directory.
async function exportJPEG(draw,source,settings){
  const json=JSON.stringify(settings);
  const [base,map]=await captureJPEG(draw);
  const {camera,exposureStops,contrast,interpolate,color,star,slice}=settings;
  const {view,yawDeg,pitchDeg,zoom,centerLy}=camera;
  const round=n=>Number(n.toFixed(3)),on=b=>b?'on':'off';
  const name=view[0].toUpperCase()+view.slice(1);
  const range=slice.active?slice.rangeLy.map(round).join(' to ')+' ly':'full volume';
  const description=[
    'V838 Monocerotis - light echo tomography at '+source,
    'Model '+settings.modelId.slice(0,12),
    name+' view (yaw '+round(yawDeg)+' deg, pitch '+round(pitchDeg)+' deg)',
    'Zoom '+round(zoom)+'x, center ('+centerLy.map(round).join(', ')+') ly',
    'Exposure '+exposureStops+' stops, contrast '+contrast,
    'Slice '+slice.axis+', '+range,
    'Interpolate '+on(interpolate)+', color '+on(color)+', star '+on(star)+
      (star&&!slice.containsStar?' (outside slice)':'')
  ].join('\n');
  const escape=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const alt=text=>'<rdf:Alt><rdf:li xml:lang="x-default">'+escape(text)+'</rdf:li></rdf:Alt>';
  const fields='<dc:title>'+alt('V838 Monocerotis')+'</dc:title>'+
    '<dc:source>'+escape(source)+'</dc:source>'+
    '<dc:description>'+alt(description)+'</dc:description>'+
    '<v838:Settings xmlns:v838="'+source+'/ns/viewer/1.0/">'+escape(json)+'</v838:Settings>';
  return {blob:gainMapJPEG(base,map,fields),filename:'V838-Monocerotis-'+settingsHash(json)+'.jpg'};
}
