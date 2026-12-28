// Check the JPEG container independently of the browser's HDR support.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(__dirname+'/../web/hdr.js','utf8');
const srgb=fs.readFileSync(__dirname+'/../web/sRGB.icc');
const pack=vm.runInNewContext(src+'\ngainMapJPEG',{Blob,TextEncoder,srgb});
// Synthetic 1x1 gray JPEG with and without its 18-byte JFIF segment.
const jpg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAICAgICAQICAgIDAgIDAwYEAwMDAwcFBQQGCAcJCAgHCAgJCg0LCQoMCggICw8LDA0ODg8OCQsQERAOEQ0ODg7/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AO//Z','base64');
const scan=jpg.subarray(20),bare=Buffer.concat([jpg.subarray(0,2),scan]);
function packet(image,signature,marker){
  const i=image.indexOf(signature);
  assert(i>=4);
  assert.equal(image.readUInt16BE(i-4),marker);
  return image.subarray(i+signature.length,i+image.readUInt16BE(i-2)-2);
}
async function check(base,map,blob=pack(base,map)){
  assert.equal(blob.type,'image/jpeg');
  const bytes=Buffer.from(await blob.arrayBuffer());
  const tiff=packet(bytes,'MPF\0',0xffe2),start=tiff.byteOffset-bytes.byteOffset;
  assert.equal(tiff.readUInt32BE(0),0x4d4d002a);
  const ifd=tiff.readUInt32BE(4);
  assert.equal(tiff.readUInt16BE(ifd),3);
  const entry=tiff.readUInt32BE(ifd+2+24+8);
  assert.equal(tiff.readUInt32BE(entry+8),0);
  const end=tiff.readUInt32BE(entry+4);
  assert.equal(start+tiff.readUInt32BE(entry+24),end);
  const primary=bytes.subarray(0,end),secondary=bytes.subarray(end);
  assert.equal(tiff.readUInt32BE(entry+20),secondary.length);
  for(const [image,input] of [[primary,base],[secondary,map]]){
    assert.deepEqual(image.subarray(0,input.length-scan.length),input.subarray(0,-scan.length));
    assert.deepEqual(image.subarray(-scan.length),scan);
  }
  const signature='ICC_PROFILE\0';
  const profile=packet(primary,signature,0xffe2);
  assert.equal(primary.indexOf(signature),primary.lastIndexOf(signature));
  assert.deepEqual(profile.subarray(2),srgb);
  const xml=image=>packet(image,'http://ns.adobe.com/xap/1.0/\0',0xffe1).toString();
  assert.equal(Number(xml(primary).match(/Item:Length="(\d+)"/)[1]),secondary.length);
  assert.match(xml(secondary),/hdrgm:HDRCapacityMax="4"/);
  const iso=image=>packet(image,'urn:iso:std:iso:ts:21496:-1\0',0xffe2);
  assert.deepEqual(iso(primary),Buffer.alloc(4));
  const info=iso(secondary);
  assert.equal(info.length,61);
  assert.deepEqual([...info.subarray(0,5)],[0,0,0,0,64]);
  assert.deepEqual(Array.from({length:14},(_,i)=>info.readUInt32BE(5+4*i)),[0,1,4,1,0,1,4,1,1,1,0,1,0,1]);
  return {primary,xml:xml(primary)};
}
for(const bad of [jpg.subarray(1),jpg.subarray(0,-1),Buffer.from('ffd8ffe00001ffd9','hex'),Buffer.from('ffd8ffe0ffffffd9','hex')]){
  assert.throws(()=>pack(bad,jpg),/JPEG/);
  assert.throws(()=>pack(jpg,bad),/JPEG/);
}

// Simulate display changes and out-of-order image decoding.
async function switching(){
  const range=Object.assign(new EventTarget(),{matches:false}),urls=new Set(),passes=[];
  const canvas={width:900,height:600,style:{},toBlob:cb=>cb(new Blob([jpg],{type:'image/jpeg'}))};
  const document={body:{dataset:{earth:'true',ready:'true'}}};
  let shown=null,changes=0,serial=0,decoding;
  const stage={append:image=>{shown=image;}};
  class Image{
    style={};
    decode(){return new Promise(done=>decoding({image:this,done}));}
    replaceWith(image){if(shown===this)shown=image;}
    remove(){if(shown===this)shown=null;}
  }
  const URL={
    createObjectURL(){const url='blob:'+(++serial);urls.add(url);return url;},
    revokeObjectURL:url=>urls.delete(url)
  };
  function move(high){range.matches=high;range.dispatchEvent(new Event('change'));}
  const highRange=vm.runInNewContext(src+'\nhighRange',{Blob,TextEncoder,Image,URL,canvas,stage,srgb,
    document,matchMedia:()=>range,stopped:false,setTimeout,clearTimeout});
  const hdr=highRange(()=>changes++);
  assert.equal(hdr.current,null);
  move(true);
  assert.equal(changes,1);
  const presenter=hdr.current;
  async function frame(key,color=true){
    const started=new Promise(resolve=>decoding=resolve);
    const finished=presenter.present(map=>passes.push(map),key,color);
    const job=await Promise.race([started,finished]);
    assert.ok(job?.image,'Missing decode');
    return {image:job.image,finish(){job.done();return finished;}};
  }
  const first=await frame();
  assert.deepEqual(passes,[true,false]);
  assert.notEqual(canvas.style.visibility,'hidden');
  await first.finish();
  for(const high of [false,true,false,true]){
    move(high);
    assert.equal(hdr.current,presenter);
    assert.equal(shown,first.image);
    assert.ok(urls.has(shown.src));
  }
  assert.equal(changes,1);
  const old=await frame(),recent=await frame();
  await recent.finish();await old.finish();
  assert.equal(shown,recent.image);
  assert.deepEqual([...urls],[shown.src]);
  const a=await frame('a');await a.finish();
  const b=await frame('b');await b.finish();
  const count=passes.length;
  const back=await frame('a');await back.finish();
  assert.equal(passes.length,count);
  const slow=await frame('b');
  await presenter.present(()=>assert.fail('Re-encoded the visible frame'),'a');
  await slow.finish();
  assert.equal(shown,back.image);
  const c=await frame('c');await c.finish();
  const evicted=await frame('b');await evicted.finish();
  assert.equal(passes.length,count+4);
  const gray=await frame('b',false);await gray.finish();
  assert.deepEqual(passes.slice(count+4),[false]);
  const color=await frame('b',true);await color.finish();
  assert.equal(passes.length,count+5);
  assert.deepEqual([...urls],[shown.src]);
  const last=await frame();
  hdr.stop();await last.finish();
  assert.equal(shown,null);
  assert.equal(urls.size,0);
  move(false);move(true);
  assert.equal(hdr.current,null);
}

// Complete two pairs of snapshots out of order, then lose a worker mid-frame.
async function workers(){
  const pool=[],jobs=[],urls=new Map();
  let pixels,shown,changes=0,fallback=0;
  const canvas={width:900,height:600,style:{},toBlob(done,type){
    fallback++;
    done(new Blob([pixels],{type}));
  }};
  const draw=gain=>{pixels=gain?bare:jpg;};
  const URL={
    createObjectURL(blob){const key=Symbol();urls.set(key,blob);return key;},
    revokeObjectURL(key){urls.delete(key);}
  };
  class Worker{
    constructor(){pool.push(this);}
    postMessage({id,bitmap},[transfer]){
      assert.equal(bitmap,transfer);
      jobs.push({worker:this,finish:()=>this.onmessage({data:{id,bytes:bitmap.pixels}})});
    }
    terminate(){this.stopped=true;}
  }
  class Image{
    style={};
    async decode(){}
    replaceWith(next){shown=next;}
    remove(){shown=null;}
  }
  const highRange=vm.runInNewContext(src+'\nhighRange',{canvas,Blob,TextEncoder,srgb,Image,URL,Worker,
    createImageBitmap:async()=>({pixels}),OffscreenCanvas:class{convertToBlob(){}},
    document:{body:{dataset:{ready:true}}},stage:{append(image){shown=image;}},
    matchMedia:()=>({matches:true,removeEventListener(){}}),setTimeout,clearTimeout});
  const hdr=highRange(()=>changes++);
  const first=hdr.current.present(gain=>draw(!gain),'a'),second=hdr.current.present(draw,'b');
  await new Promise(setImmediate);
  assert.equal(pool.length,2);
  assert.deepEqual(jobs.map(j=>pool.indexOf(j.worker)),[1,0,1,0]);
  for(const job of jobs.reverse())job.finish();
  await Promise.all([first,second]);
  await check(jpg,bare,urls.get(shown.src));
  assert.equal(fallback,0);
  jobs.length=0;
  const gray=hdr.current.present(draw,'b',false);
  await new Promise(setImmediate);
  assert.equal(jobs.length,1);
  pool[0].onerror();
  await gray;
  assert(pool.every(w=>w.stopped));
  assert.equal(changes,1);
  await hdr.current.present(draw,'b',false);
  assert.equal(fallback,1);
  await check(jpg,bare,urls.get(shown.src));
  hdr.stop();
  assert.equal(urls.size,0);
}

// Capture both layers before the asynchronous encoder returns either one.
async function downloads(){
  const site=fs.readFileSync('dist/index.html','utf8');
  const cfg=JSON.parse(site.match(/const cfg=(.*?);/)[1]);
  const passes=[];
  let current;
  const canvas={width:900,height:600,toBlob(callback,type,quality){
    assert.equal(type,'image/jpeg');
    assert.equal(quality,1);
    const blob=new Blob([current],{type});
    setImmediate(()=>callback(blob));
  }};
  const {save,initial,layer}=vm.runInNewContext([
    site.slice(site.indexOf('const srgb='),site.indexOf('function sizeCanvas(')),
    site.slice(site.indexOf('  const D=Math.PI/180'),site.indexOf('  function readout(')),
    'const initial=exportSettings(frame(1,1),...sliceBounds(),true,true);',
    'yaw=35*D;pitch=-12*D;zoom=2;center[0]=1;coverage=true;colorOn=false;detail=2.254;ev=-0.75;',
    'slice.lo=100;slice.hi=750;',
    'const layer=exportSettings(frame(1,1),...sliceBounds(),false,false);',
    'slice.lo=0;center[0]=0;({save:exportJPEG,initial,layer})'
  ].join('\n'),{cfg,Blob,TextEncoder,atob,canvas,reductions:1,$:()=>({})});
  async function read(view){
    passes.length=0;
    const image=save(map=>{passes.push(map);current=map?bare:jpg;},cfg.source,view);
    assert.deepEqual(passes,[true,false]);
    const {blob,filename}=await image;
    assert.match(filename,/^V838-Monocerotis-[0-9a-f]{8}\.jpg$/);
    const {xml}=await check(jpg,bare,blob);
    assert(xml.includes('<dc:source>https://v838mon.cloud</dc:source>'));
    assert.match(xml,/<dc:title>.*V838 Monocerotis/);
    const description=xml.match(/<dc:description>.*?<rdf:li[^>]*>(.*?)<\/rdf:li>/s)[1];
    const settings=JSON.parse(xml.match(/<v838:Settings[^>]*>(.*?)<\/v838:Settings>/)[1]);
    assert(description.includes(cfg.source));
    assert.equal(settings.render.dynamicRange,'HDR');
    assert.deepEqual(settings,JSON.parse(JSON.stringify(view)));
    return {description,settings,filename};
  }
  const {description:full,settings:a,filename}=await read(initial);
  const {description:cut,settings:b,filename:layerName}=await read(layer);
  assert.notEqual(filename,layerName);
  assert.equal((await read(a)).filename,filename);
  assert.notEqual((await read({...a,color:!a.color})).filename,filename);
  assert.match(full,/Earth view.*\n.*\n.*\nSlice Z, full volume/);
  assert.equal(a.slice.active,false);
  assert.equal(a.interpolate,true);
  assert.deepEqual(a.camera.centerLy,cfg.center);
  assert.deepEqual(a.render.grid,[1800,1800]);
  assert.match(cut,/Oblique view \(yaw 35 deg, pitch -12 deg\)/);
  assert.match(cut,/Exposure -0.75 stops, contrast 2.254/);
  assert.match(cut,/Interpolate off, color off, star on \(outside slice\)/);
  assert.deepEqual(b.camera.centerLy,[1,0,1.65]);
  assert.equal(b.camera.verticalSpanLy,cfg.span/2);
  assert.equal(b.slice.active,true);
  assert.deepEqual(b.slice.handles,[100,750]);
  assert.deepEqual(b.slice.rangeLy,[-.9*cfg.max[2],-.25*cfg.max[2]]);
  assert.deepEqual(b.slice.clippedRangeLy,[cfg.min[2],-.25*cfg.max[2]]);
  assert.deepEqual(b.render.grid,[600,600,360]);
}

(async()=>{
  for(const base of [jpg,bare])for(const map of [jpg,bare])await check(base,map);
  // Preserve an encoder-supplied profile without inserting a duplicate.
  const {primary}=await check(jpg,bare);
  const icc=primary.subarray(20,22+primary.readUInt16BE(22));
  await check(Buffer.concat([jpg.subarray(0,20),icc,scan]),bare);
  await switching();
  await workers();
  await downloads();
  console.log('JPEG gain maps, parallel encoding, fallback, display switching and view metadata passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
