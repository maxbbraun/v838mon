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

// Simulate display changes, out-of-order image decoding and stalled frames.
async function switching(){
  const range=Object.assign(new EventTarget(),{matches:false}),urls=new Set(),passes=[];
  const canvas={width:900,height:600,style:{},toBlob:cb=>cb(new Blob([jpg],{type:'image/jpeg'}))};
  const document=Object.assign(new EventTarget(),{body:{dataset:{ready:'true'}}});
  const window=new EventTarget(),events=[];
  function hidden(value){
    document.hidden=value;
    document.dispatchEvent(new Event('visibilitychange'));
  }
  let shown=null,changes=0,serial=0,decoding;
  const stage={append:image=>{shown=image;}};
  class Image{
    style={};
    set onload(done){decoding({image:this,done,fail:()=>this.onerror(),preview:true});}
    decode(){return new Promise((done,fail)=>decoding({image:this,done,fail}));}
    replaceWith(image){if(shown===this)shown=image;}
    remove(){if(shown===this)shown=null;}
  }
  const URL={
    createObjectURL(){const url='blob:'+(++serial);urls.add(url);return url;},
    revokeObjectURL:url=>urls.delete(url)
  };
  function move(high){range.matches=high;range.dispatchEvent(new Event('change'));}
  let now=0;
  const timers=new Map();
  function advance(ms){
    now+=ms;
    for(const [fn,time] of timers)if(time<=now){timers.delete(fn);fn();}
  }
  const highRange=vm.runInNewContext(src+'\nhighRange',{Blob,TextEncoder,Image,URL,canvas,stage,srgb,
    window,document,matchMedia:()=>range,stopped:false,report:name=>events.push(name),
    setTimeout(fn,ms){timers.set(fn,now+ms);return fn;},clearTimeout:fn=>timers.delete(fn)});
  const hdr=highRange(()=>changes++);
  assert.equal(hdr.current,null);
  move(true);
  assert.equal(changes,1);
  async function frame(key,color=true,comparison='earth',previewFor){
    const started=new Promise(resolve=>decoding=resolve);
    const finished=hdr.current.present(map=>passes.push(map),key,color,comparison,{previewFor});
    const job=await Promise.race([started,finished]);
    assert.ok(job?.image,'Missing decode');
    assert.equal(!!job.preview,!key);
    async function retry(){
      const next=new Promise(resolve=>decoding=resolve);
      job.fail();
      const second=await Promise.race([next,finished]);
      assert.ok(second?.image,'Missing retry');
      return second;
    }
    return {image:job.image,finished,retry,finish(){job.done();return finished;},
      async fail(){(await retry()).fail();return finished;}};
  }
  const first=await frame();
  assert.deepEqual(passes,[true,false]);
  assert.notEqual(canvas.style.visibility,'hidden');
  await first.finish();
  // Crossing back before the first SDR draw keeps the image but invalidates
  // outstanding decodes. They must neither block nor replace the next frame.
  const left=await frame('left'),right=await frame('right');
  assert.equal(hdr.current.full,true);
  move(false);
  assert.equal(hdr.current,null);
  assert.equal(shown,first.image);
  assert.ok(urls.has(shown.src));
  move(true);
  assert.equal(hdr.current.full,false);
  await Promise.all([left.finished,right.finished]);
  assert.equal(timers.size,0);
  assert.deepEqual([...urls],[first.image.src]);
  await left.finish();
  assert.equal(shown,first.image);
  const fresh=await frame('fresh');await fresh.finish();
  await right.finish();
  assert.deepEqual([...urls],[fresh.image.src]);

  // The first real SDR draw, including a preview, can release the overlay.
  const crossing=await frame();
  move(false);
  assert.equal(shown,fresh.image);
  hdr.renderedSDR(true);
  assert.equal(shown,null);
  assert.notEqual(canvas.style.visibility,'hidden');
  await crossing.finish();
  hdr.renderedSDR(false);advance(60000);
  assert.equal(hdr.current,null);
  assert.equal(urls.size,0);
  assert.equal(timers.size,0);
  move(true);
  assert.equal(changes,5);
  const presenter=hdr.current;
  assert.equal(presenter.reuse('fresh',true),null);
  const old=await frame();
  canvas.className='portrait';
  const recent=await frame();
  await recent.finish();await old.finish();
  assert.equal(shown,recent.image);
  assert.equal(shown.className,'portrait');
  assert.deepEqual([...urls],[shown.src]);
  // Interpolate can show a preview before its full projection is ready.
  // Both settled variants have their own gain maps and are reusable.
  const a=await frame('interpolated');await a.finish();
  const preview=await frame(null,true,'earth','sampled');
  const attempt=await preview.retry();
  assert.equal(shown,a.image);
  attempt.done();await preview.finished;
  await presenter.reuse('interpolated',true);
  assert.equal(presenter.reuse('sampled',true),null);
  assert.equal(presenter.reusePreview('sampled',false),false);
  assert.equal(presenter.reusePreview('sampled',true),true);
  assert.equal(shown,attempt.image);
  canvas.className='';
  const b=await frame('sampled');await b.finish();
  assert.equal(presenter.reusePreview('sampled',true),false);
  assert.deepEqual(passes.slice(-6),[true,false,true,false,true,false]);
  assert.deepEqual([...urls],[a.image.src,b.image.src]);
  const count=passes.length;
  assert.equal(presenter.reuse('interpolated',false),null);
  assert.equal(presenter.reuse('missing',true),null);
  await presenter.reuse('interpolated',true);
  assert.equal(shown,a.image);
  assert.equal(shown.className,'portrait');
  assert.equal(passes.length,count);
  const slow=await frame('old');
  await presenter.reuse('interpolated',true);
  await slow.finish();
  assert.equal(shown,a.image);
  const starOff=await frame('noStar');await starOff.finish();
  assert.equal(presenter.reuse('sampled',true),null);
  await presenter.reuse('interpolated',true);
  assert.equal(shown,a.image);
  await presenter.reuse('noStar',true);
  assert.equal(shown,starOff.image);
  assert.deepEqual(passes.slice(count),[true,false,true,false]);
  assert.equal(passes.length,count+4);

  // A transient decode failure while switching color keeps the last
  // image on screen. Retry the same JPEG without another render.
  const gray=await frame('noStar',false);
  const original=gray.image.src;
  const second=await gray.retry();
  assert.equal(shown,starOff.image);
  assert.ok(!urls.has(original));
  second.done();await gray.finished;
  assert.equal(shown,second.image);
  assert.deepEqual(passes.slice(count+4),[false]);
  const created=serial;
  for(let i=0;i<16;i++){
    const color=i%2===0;
    assert.ok(presenter.reuse('noStar',color));
    assert.equal(shown,color?starOff.image:second.image);
  }
  assert.equal(serial,created);
  assert.equal(passes.length,count+5);
  assert.deepEqual([...urls],[starOff.image.src,second.image.src]);

  // A stationary comparison gets one fresh decode after the last tap.
  // The displayed image stays in place and no new capture is needed.
  const priorChanges=changes;
  advance(399);
  assert.equal(changes,priorChanges);
  advance(1);
  assert.equal(changes,priorChanges+1);
  const nextDecode=new Promise(resolve=>decoding=resolve);
  const renewed=presenter.reuse('noStar',false);
  const replacement=await Promise.race([nextDecode,renewed]);
  assert.ok(replacement?.image);
  assert.equal(shown,second.image);
  assert.notEqual(replacement.image.src,shown.src);
  replacement.done();await renewed;
  assert.equal(shown,replacement.image);
  assert.deepEqual([...urls],[starOff.image.src,shown.src]);
  assert.equal(passes.length,count+5);
  advance(60000);
  assert.equal(changes,priorChanges+1);
  assert.equal(timers.size,0);

  // A display refresh can overlap a slow toggle. Reselecting the visible
  // image must win even if its optional fresh decode fails.
  window.dispatchEvent(new Event('focus'));
  const pendingToggle=await frame('sampled',true);
  const refreshStarted=new Promise(resolve=>decoding=resolve);
  const selected=presenter.reuse('noStar',false);
  assert.equal(presenter.full,false,'A stale decode must not block the next input');
  (await refreshStarted).fail();await selected;
  await pendingToggle.finish();
  assert.equal(shown,replacement.image);
  assert.deepEqual([...urls],[starOff.image.src,shown.src]);

  // Reusing an image supersedes in-flight work. Moving the camera
  // releases both variants when the new view arrives.
  const delayed=await frame('delayed');
  await presenter.reuse('noStar',true);
  await delayed.finish();
  assert.equal(shown,starOff.image);
  advance(400);
  const recheck=new Promise(resolve=>decoding=resolve);
  const refreshing=presenter.reuse('noStar',true);
  const late=await Promise.race([recheck,refreshing]);
  assert.ok(late?.image);
  const moved=await frame('moved',true,'side');
  late.done();await refreshing;
  assert.equal(shown,starOff.image);
  assert.ok(!urls.has(late.image.src));
  const duplicate=await frame('moved',true,'side');
  await moved.finish();await duplicate.finish();
  assert.equal(presenter.reuse('noStar',true),null);
  assert.deepEqual([...urls],[moved.image.src]);

  // A redundant request can time out after its image is already visible.
  const side=await frame('side',true,'side');
  const redundant=await frame('side',true,'side');
  await side.finish();
  advance(5500);await redundant.finished;
  assert.equal(shown,side.image);
  assert.equal(hdr.current,presenter);

  // A backgrounded tab cancels the deadline. Returning to the same view
  // decodes the saved bytes into a fresh image without a new capture.
  const background=await frame('other');
  hidden(true);
  advance(5000);await background.finished;
  assert.equal(shown,side.image);
  assert.equal(timers.size,0);
  assert.ok(!events.includes('hdr_fallback'));
  const captures=passes.length;
  hidden(false);
  const resumed=new Promise(resolve=>decoding=resolve);
  const refresh=hdr.current.reuse('side',true);
  const freshSide=await resumed;
  assert.equal(shown,side.image);
  freshSide.done();await refresh;await background.finish();
  assert.equal(shown,freshSide.image);
  assert.equal(passes.length,captures);
  assert.ok(!urls.has(side.image.src));
  // Failure to refresh the same image can keep the existing one.
  window.dispatchEvent(new Event('focus'));
  const focused=new Promise(resolve=>decoding=resolve);
  const restored=hdr.current.reuse('side',true);
  (await focused).fail();await restored;
  assert.equal(shown,freshSide.image);
  assert.equal(passes.length,captures);
  assert.ok(!events.includes('hdr_fallback'));

  // A slow full-size Color switch can finish after the preview deadline.
  const slowGray=await frame('side',false,'side');
  advance(4100);
  assert.equal(shown,freshSide.image);
  assert.equal(hdr.current,presenter);
  await slowGray.finish();
  assert.equal(shown,slowGray.image);
  assert.ok(!events.includes('hdr_timeout'));

  // A timed-out image must never replace the view rendered after a drag.
  const stalled=await frame('old');
  advance(5500);await stalled.finished;
  assert.equal(hdr.current,null);
  assert.equal(shown,slowGray.image);
  assert.equal(events.at(-1),'hdr_timeout');
  assert.notEqual(canvas.style.visibility,'hidden');
  hdr.renderedSDR(false);advance(500);
  assert.equal(events.at(-1),'hdr_fallback');
  assert.equal(shown,null);
  assert.equal(urls.size,0);
  hdr.renderedSDR(true);advance(2000);
  assert.equal(hdr.current,null);
  hdr.renderedSDR(false);advance(1000);
  assert.ok(hdr.current&&hdr.current!==presenter);
  const recovered=await frame('new');await recovered.finish();
  assert.equal(events.at(-1),'hdr_recovered');
  await stalled.finish();
  assert.equal(shown,recovered.image);
  assert.deepEqual([...urls],[shown.src]);

  // Hidden tabs do no retry work. Check for a missed display change on return.
  await (await frame()).fail();
  assert.equal(events.at(-1),'hdr_decode_error');
  hdr.renderedSDR(false);hidden(true);advance(60000);
  assert.equal(timers.size,0);
  range.matches=false;
  hidden(false);
  assert.equal(hdr.current,null);
  assert.equal(events.at(-1),'hdr_display_sdr');
  hdr.renderedSDR(false);
  range.matches=true;advance(1000);
  assert.ok(hdr.current);
  await (await frame()).finish();

  // Motion still has a shorter deadline. A real SDR display stays idle.
  const stuckPreview=await frame();
  advance(1800);await stuckPreview.finished;
  assert.equal(hdr.current,null);
  hdr.renderedSDR(true);move(false);
  advance(60000);
  assert.equal(timers.size,0);
  assert.equal(hdr.current,null);
  move(true);
  await (await frame()).finish();

  // Keep retrying a settled view with capped backoff, even if other
  // settled frames are drawn while a retry is pending.
  for(const delay of [1000,3000,10000,30000,30000]){
    await (await frame()).fail();
    hdr.renderedSDR(false);advance(delay-1);
    hdr.renderedSDR(false);
    assert.equal(hdr.current,null);
    assert.equal(timers.size,1);
    advance(1);
    assert.ok(hdr.current);
  }
  await (await frame()).finish();
  assert.equal(timers.size,0);
  assert.equal(events.at(-1),'hdr_recovered');
  await (await frame()).fail();
  hdr.renderedSDR(false);advance(1000);
  assert.ok(hdr.current);
  await (await frame()).fail();
  hdr.renderedSDR(false);move(false);
  assert.equal(timers.size,1); // Only the display recheck remains.
  advance(1000);
  assert.equal(timers.size,0);
  assert.equal(hdr.current,null);
  move(true);
  assert.ok(hdr.current);
  await (await frame('last')).finish();
  await (await frame('last',false)).finish();
  assert.equal(urls.size,2);
  // Fast toggles supersede a frame without aborting either toBlob callback.
  // Two frames can encode concurrently. Cached comparisons still display.
  const callbacks=[],encode=canvas.toBlob,started=[];
  canvas.toBlob=callback=>callbacks.push(callback);
  const busy=()=>hdr.current.encoderBusy(canvas.width,canvas.height);
  const grayImage=shown;
  for(let i=0;i<10;i++){
    hdr.current.cancelPending();
    if(!busy())started.push(hdr.current.present(()=>{},'view'+i));
  }
  assert.equal(callbacks.length,4);
  await Promise.all(started);
  await hdr.current.reuse('last',true);
  assert.notEqual(shown,grayImage);
  assert.ok(busy());
  callbacks.shift()(null);
  await new Promise(setImmediate);
  assert.ok(busy(),'A failed layer should not release a still-encoding frame');
  encode(callbacks.shift());
  await new Promise(setImmediate);
  assert.equal(busy(),false);
  canvas.toBlob=encode;
  const latest=await frame('view9');await latest.finish();
  for(const callback of callbacks)encode(callback);
  await new Promise(setImmediate);
  assert.equal(shown,latest.image);
  assert.equal(hdr.current.reuse('view0',true),null);

  // A canceled capture whose callbacks never arrive releases its slot
  // at the original deadline without downgrading a newer view to SDR.
  canvas.toBlob=()=>{};
  const stuck=[hdr.current.present(()=>{},'a'),hdr.current.present(()=>{},'b')];
  hdr.current.cancelPending();
  await Promise.all(stuck);
  advance(5499);
  assert.ok(busy());
  advance(1);
  assert.equal(busy(),false);
  assert.equal(shown,latest.image);
  canvas.toBlob=callback=>callback(null);
  await hdr.current.present(()=>{},'failed');
  assert.equal(hdr.current,null);
  assert.equal(events.at(-1),'hdr_encode_error');
  hdr.renderedSDR(false);advance(1000);
  canvas.toBlob=encode;
  await (await frame('ready')).finish();
  assert.equal(events.at(-1),'hdr_recovered');
  const last=await frame();
  move(false);
  hdr.stop();await last.finish();
  assert.equal(shown,null);
  assert.equal(urls.size,0);
  move(false);move(true);hidden(true);hidden(false);
  window.dispatchEvent(new Event('focus'));
  assert.equal(hdr.current,null);
  assert.equal(timers.size,0);
}

// Capture both layers before the asynchronous encoder returns either one.
async function downloads(){
  const {createViewer}=require('./controls.cjs');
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
  const exporter=fs.readFileSync(__dirname+'/../web/export.js','utf8');
  const title=site.match(/<title>(.*?)<\/title>/)[1];
  const save=vm.runInNewContext([src,exporter,'exportJPEG'].join('\n'),{Blob,TextEncoder,srgb,canvas,document:{title}});
  const camera=createViewer({cfg,canvas});
  const initial=camera.exportSettings(camera.frame(1,1),...camera.sliceBounds(),true,1);
  const state={...camera.snapshot(),yaw:-35*Math.PI/180,pitch:-12*Math.PI/180,
    center:[1,0,1.65],zoom:2,coverage:true,colorOn:false,detail:2.254,ev:-.75,
    slice:{axis:2,lo:100,hi:750}};
  camera.restore({state});
  const layer=camera.exportSettings(camera.frame(1,1),...camera.sliceBounds(),false,1);
  state.slice.lo=0;state.center[0]=0;
  async function read(view){
    passes.length=0;
    const image=save(map=>{passes.push(map);current=map?bare:jpg;},cfg.source,view);
    assert.deepEqual(passes,[true,false]);
    const {blob,filename}=await image;
    assert.match(filename,/^V838-Monocerotis-[0-9a-f]{8}\.jpg$/);
    const {xml}=await check(jpg,bare,blob);
    assert(xml.includes('<dc:source>https://v838mon.cloud</dc:source>'));
    const imageTitle=xml.match(/<dc:title>.*?<rdf:li[^>]*>(.*?)<\/rdf:li>/s)[1];
    assert.equal(imageTitle,title);
    const description=xml.match(/<dc:description>.*?<rdf:li[^>]*>(.*?)<\/rdf:li>/s)[1];
    const settings=JSON.parse(xml.match(/<v838:Settings[^>]*>(.*?)<\/v838:Settings>/)[1]);
    assert(description.startsWith(title+' at '+cfg.source));
    assert.equal(settings.render.dynamicRange,'HDR');
    assert.deepEqual(settings,JSON.parse(JSON.stringify(view)));
    return {description,settings,filename};
  }
  const {description:full,settings:a,filename}=await read(initial);
  const {description:cut,settings:b,filename:layerName}=await read(layer);
  assert.notEqual(filename,layerName);
  assert.equal((await read(a)).filename,filename);
  assert.notEqual((await read({...a,color:!a.color})).filename,filename);
  assert.equal(a.modelId,cfg.modelId);
  assert.match(a.modelId,/^[0-9a-f]{64}$/);
  assert(full.includes('Model '+a.modelId.slice(0,12)));
  assert.notEqual((await read({...a,modelId:'0'.repeat(64)})).filename,filename);
  assert.match(full,/Earth view.*\n.*\n.*\nSlice Z, full volume/);
  assert.equal(a.slice.active,false);
  assert.equal(a.interpolate,true);
  assert.equal(a.contrastRadiusLy,cfg.contrastRadiusLy);
  assert.deepEqual(a.camera.centerLy,[0,0,0]);
  assert.equal(a.render.projection,'volume');
  assert.deepEqual(a.render.grid,[600,600,360]);
  assert.match(cut,/Oblique view \(yaw -35 deg, pitch -12 deg\)/);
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
  await downloads();
  console.log('JPEG gain maps, color profiles, display switching, HDR recovery and view metadata passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
