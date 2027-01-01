// Exercise the built viewer and its real model in Chromium.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

const root=path.resolve(__dirname,'../dist');
const origin='http://localhost:8080';
const viewport={width:1200,height:300};

// Serve the production build entirely from memory. No request reaches
// the site or Google, including the tag that would consume the event queue.
async function checkDiagnostics(browser){
  const page=await browser.newPage();
  const url='https://v838mon.cloud/';
  await page.route('**/*',route=>route.request().url()===url?
    route.fulfill({path:path.join(root,'index.html')}):route.fulfill({status:403}));
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'doNotTrack',{value:sessionStorage.getItem('dnt')});
    Object.defineProperty(navigator,'globalPrivacyControl',{value:sessionStorage.getItem('gpc')==='1'});
  });
  await page.goto(url);
  await page.locator('#status.error').waitFor();
  await page.evaluate(()=>{
    for(let i=0;i<10;i++)report('model_error',Error('local details'));
    window.dispatchEvent(new ErrorEvent('error',{filename:location.href,message:'local details'}));
    window.dispatchEvent(new ErrorEvent('error',{filename:'https://example.org/other.js'}));
    window.dispatchEvent(new Event('unhandledrejection'));
  });
  await page.waitForFunction(()=>window.dataLayer?.some(e=>e[1]==='viewer_promise_error'));
  const events=await page.evaluate(()=>dataLayer.filter(e=>e[0]==='event').map(e=>[...e]));
  assert.deepEqual(events,[['event','viewer_model_error'],['event','viewer_script_error'],
    ['event','viewer_promise_error']]);
  for(const optOut of ['dnt','gpc']){
    await page.evaluate(key=>{sessionStorage.clear();sessionStorage.setItem(key,'1');},optOut);
    await page.reload();
    await page.locator('#status.error').waitFor();
    assert.equal(await page.evaluate(()=>!!window.dataLayer||!!window.trackViewerEvent),false);
  }
  await page.close();
}

async function serve(page){
  await page.route(/^https?:/,route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    const file=path.join(root,url.pathname==='/'?'index.html':url.pathname);
    return route.fulfill(fs.existsSync(file)?{path:file}:{status:404});
  });
}

async function downloadView(page){
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#save').click()]);
  const jpeg=fs.readFileSync(await download.path());
  const metadata=jpeg.toString('latin1').match(/<v838:Settings[^>]*>(.*?)<\/v838:Settings>/);
  assert.ok(metadata,'Missing viewer settings in the downloaded JPEG');
  return {jpeg,settings:JSON.parse(metadata[1])};
}

async function checkBothViewers(browser){
  const offline=pathToFileURL(path.resolve(__dirname,'../build/offline/V838 Viewer.html')).href;
  let expected;
  for(const url of [origin,offline]){
    const page=await browser.newPage({viewport,reducedMotion:'reduce'});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    if(url===origin)await serve(page);
    else await page.route(/^https?:/,route=>{
      errors.push(route.request().url());
      return route.abort();
    });
    await page.goto(url);
    await page.waitForSelector('body[data-ready], #status.error');
    assert.ok(await page.locator('#status').isHidden(),await page.locator('#loadLabel').textContent());
    await page.locator('#color').click();
    const {jpeg,settings}=await downloadView(page);
    assert.equal(settings.color,false);
    if(expected)assert.ok(jpeg.equals(expected),'Web and offline JPEG exports should match');
    else expected=jpeg;
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('Web and offline startup, controls and matching JPEG exports passed.');
}

async function check(page){
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await serve(page);
  // Exercise the gain-map JPEG path even on an SDR test display.
  await page.addInitScript(()=>{
    const match=window.matchMedia.bind(window);
    window.range=Object.assign(new EventTarget(),{matches:true});
    window.matchMedia=q=>q==='(dynamic-range: high)'?window.range:match(q);
  });
  await page.goto(origin);
  const echoes=await page.locator('#info .echoes img').evaluateAll(images=>
    images.filter(img=>img.complete&&img.naturalWidth>0).length);
  assert.equal(echoes,6,'The Hubble images should load before About opens');
  await page.waitForSelector('body[data-ready] #stage img, #status.error');
  assert.ok(await page.locator('#status').isHidden(),await page.locator('#loadLabel').textContent());

  const ring=()=>page.evaluate(()=>getComputedStyle(document.body,'::after').content!=='none');
  await page.keyboard.press('Tab');
  assert.ok(await ring(),'Keyboard focus should be visible above the HDR image');
  await page.keyboard.press('+');
  assert.equal(await ring(),false,'Zoom should clear the canvas focus ring');
  await page.keyboard.press('Tab');
  assert.ok(await page.locator('#about').evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Shift+Tab');
  assert.ok(await ring(),'Reverse navigation should show the canvas focus ring');
  await page.keyboard.press('h');
  assert.equal(await ring(),false,'Hide controls should hide the focus ring');
  await page.locator('#stage').click();
  assert.equal(await ring(),false,'Pointer input should leave the view unobstructed');
  for(const key of ['-','ArrowRight','2','c','h','h','Escape']){
    await page.keyboard.press(key);
    assert.equal(await ring(),false,`Unexpected focus ring after ${key}`);
  }
  await page.keyboard.press('i');
  assert.ok(await page.locator('#info').evaluate(el=>el===document.activeElement),
    'About should open with focus on the dialog');
  await page.keyboard.press('Tab');
  assert.ok(await page.locator('#dismiss').evaluate(el=>el.matches(':focus-visible')),
    'Tab should highlight the close button');
  await page.keyboard.press('i');
  assert.equal(await ring(),false,'Closing About should leave the view unobstructed');
  const about=page.locator('#about');
  await about.click();
  await page.keyboard.press('Escape');
  await page.locator('#info').waitFor({state:'hidden'});
  assert.equal(await about.evaluate(el=>el.matches(':focus-visible')),false);
  assert.equal(await ring(),false,'Dismissing a pointer-opened dialog should leave no focus ring');
  await page.keyboard.press('Tab');
  assert.ok(await about.evaluate(el=>el.matches(':focus-visible')));
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  assert.ok(await about.evaluate(el=>el.matches(':focus-visible')),
    'Keyboard activation should restore visible focus to About');
  await page.keyboard.press('h');
  await page.locator('#side').waitFor({state:'hidden'});
  await page.keyboard.press('Escape');
  await page.locator('#side').waitFor({state:'visible'});
  assert.equal(await ring(),false,'Reset should restore hidden controls without a focus ring');

  // Let the reset finish so its preview cannot be mistaken for the first turn frame.
  await page.waitForFunction(()=>document.querySelector('#stage img')?.naturalWidth===innerWidth);

  // Check the displayed JPEG while a pointer rests on the cloud. A button
  // can change state before the new pixels reach the screen.
  function showsColor(enabled){
    const image=document.querySelector('#stage img');
    if(!image?.naturalWidth)return false;
    const ctx=document.createElement('canvas').getContext('2d');
    ctx.drawImage(image,0,0,160,40);
    const {data}=ctx.getImageData(0,0,160,40);
    return data.some((v,i)=>i%4===0&&Math.abs(v-data[i+2])>16)===enabled;
  }
  await page.waitForFunction(showsColor,true);
  await page.mouse.move(600,150);
  // Deliver the click just before contact in the same animation frame.
  await page.locator('#stage').evaluate(stage=>{
    stage.addEventListener('pointerdown',()=>document.querySelector('#color').click(),
      {capture:true,once:true});
  });
  await page.mouse.down();
  await page.waitForFunction(showsColor,false);
  await page.keyboard.press('c');
  await page.waitForFunction(showsColor,true);
  await page.mouse.up();
  await page.waitForFunction(()=>document.querySelector('#stage img')?.naturalWidth===innerWidth);

  const initial=await page.locator('#stage img').getAttribute('src');
  // Toggle Interpolate mid-turn, then finish the animation using reduced motion.
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.locator('#side').click();
  await page.waitForFunction(()=>document.querySelector('#stage img')?.naturalWidth<innerWidth);
  await page.locator('#coverage').click();
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForFunction(previous=>{
    const image=document.querySelector('#stage img');
    return image?.naturalWidth===innerWidth&&image.src!==previous;
  },initial);
  assert.equal(await page.locator('#side').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#coverage').getAttribute('aria-pressed'),'false');

  // Hold the first drag preview on the GPU. The previous image should stay
  // visible while the camera and Interpolate change before the export.
  const previous=await page.locator('#stage img').getAttribute('src');
  await page.evaluate(()=>{
    const gl=document.querySelector('#sky').getContext('webgl2');
    const {fenceSync,clientWaitSync}=gl;
    gl.fenceSync=function(...args){
      const preview=fenceSync.apply(this,args);
      this.fenceSync=fenceSync;
      this.clientWaitSync=function(sync,...args){
        if(sync!==preview)return clientWaitSync.call(this,sync,...args);
        window.previewWaiting=true;
        return this.TIMEOUT_EXPIRED;
      };
      return preview;
    };
  });
  await page.mouse.move(600,150);
  await page.mouse.down();
  await page.mouse.move(640,150);
  await page.waitForFunction(()=>window.previewWaiting);
  await page.mouse.move(600,150);
  await page.mouse.up();
  await page.locator('#coverage').click();
  assert.equal(await page.locator('#stage img').getAttribute('src'),previous);

  // Export at higher resolution, then release the oversized drawing buffer.
  const {settings}=await downloadView(page);
  await page.evaluate(()=>{delete document.querySelector('#sky').getContext('webgl2').clientWaitSync;});
  assert.equal(settings.camera.view,'side');
  assert.deepEqual(settings.camera.centerLy,[0,0,0]);
  assert.equal(settings.interpolate,true);
  assert.ok(settings.render.widthPx>viewport.width);
  await page.waitForFunction(previous=>{
    const image=document.querySelector('#stage img');
    return document.querySelector('#sky').width<=innerWidth&&image?.naturalWidth===innerWidth&&image.src!==previous;
  },previous);

  // An allocation failure should still save the current view at screen resolution.
  await page.evaluate(()=>{
    const gl=document.querySelector('#sky').getContext('webgl2');
    const getError=gl.getError;
    gl.getError=function(){
      if(this.canvas.width<=innerWidth)return getError.call(this);
      this.getError=getError;
      return this.OUT_OF_MEMORY;
    };
  });
  const {settings:fallback}=await downloadView(page);
  assert.equal(fallback.render.widthPx,viewport.width);
  assert.deepEqual(fallback.camera,settings.camera);
  assert.equal(fallback.interpolate,settings.interpolate);

  // An HDR image covers a smaller, idle canvas. Switching to SDR must
  // restore the full drawing buffer before the canvas becomes visible.
  const setHDR=matches=>page.evaluate(matches=>{
    window.range.matches=matches;
    window.range.dispatchEvent(new Event('change'));
  },matches);
  await setHDR(false);
  await page.waitForFunction(()=>{
    const canvas=document.querySelector('#sky');
    return !document.querySelector('#stage img')&&canvas.width===innerWidth&&getComputedStyle(canvas).opacity==='1';
  });
  await setHDR(true);
  await page.waitForFunction(()=>{
    const canvas=document.querySelector('#sky');
    return document.querySelector('#stage img')?.naturalWidth===innerWidth&&
      canvas.width<innerWidth&&getComputedStyle(canvas).opacity==='0';
  });

  // Interrupt each preview with a cached full view, then switch back
  // before the new full-resolution JPEG is ready.
  for(const id of ['coverage','color','star']){
    const frames=await page.evaluate(id=>new Promise((resolve,reject)=>{
      const stage=document.querySelector('#stage'),button=document.getElementById(id);
      const seen=[];
      const timeout=setTimeout(()=>reject(Error(id+' did not settle')),10000);
      const observer=new MutationObserver(()=>{
        const image=stage.querySelector('img');
        seen.push({full:image.naturalWidth===innerWidth,src:image.src});
        if(seen.length<3)button.click();
        if(seen.length===4){
          observer.disconnect();clearTimeout(timeout);resolve(seen);
        }
      });
      observer.observe(stage,{childList:true});
      button.click();
    }),id);
    assert.deepEqual(frames.map(f=>f.full),[false,true,false,true]);
    assert.equal(frames[0].src,frames[2].src,'Reuse the interrupted preview');
    await page.locator('#'+id).tap();
    await page.waitForFunction(src=>document.querySelector('#stage img')?.src===src,frames[1].src);
  }
  await checkStalledBand(page);

  const low=page.locator('#sliceLow');
  await low.press('ArrowRight');
  const start=await low.inputValue();
  assert.notEqual(start,'0');
  await page.locator('#axisX').dblclick();
  assert.equal(await low.inputValue(),start,'Changing axes must preserve the slice');
  await page.locator('#sliceLabel').dblclick();
  assert.equal(await low.inputValue(),'0');
  await page.locator('#track').dblclick();
  assert.equal(await low.inputValue(),'0');
  assert.equal(await page.locator('#sliceHigh').inputValue(),'2000');

  if(await page.evaluate(()=>document.fullscreenEnabled)){
    const full=page.locator('#full');
    await full.click();
    await page.waitForFunction(()=>!!document.fullscreenElement);
    await page.setViewportSize({width:412,height:783});
    assert.ok(await full.isVisible(),'Fullscreen exit should remain available in portrait');
    await page.keyboard.press('f');
    await page.waitForFunction(()=>!document.fullscreenElement);
  }
  await checkTouchControls(page);
  await page.route('**/model/*.bin',route=>route.fulfill({status:403}));
  await page.reload();
  await page.locator('#status.error').waitFor();
  assert.equal(await page.locator('#loadLabel').textContent(),'Could not download the model');
  assert.ok(await page.getByRole('button',{name:'Try again'}).isVisible());
  assert.deepEqual(errors,[]);
}

async function checkTouchControls(page){
  const session=await page.context().newCDPSession(page);
  const touch=(type,...touchPoints)=>session.send('Input.dispatchTouchEvent',{type,touchPoints});
  const star=page.locator('#star'),pressed=()=>star.getAttribute('aria-pressed');
  const before=await pressed(),rect=await star.boundingBox();
  const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
  await touch('touchStart',{x,y});
  await touch('touchMove',{x,y:y-80});
  await touch('touchEnd');
  assert.equal(await pressed(),before,'Dragging away must cancel the tap');
  await star.tap();assert.notEqual(await pressed(),before);
  await star.tap();assert.equal(await pressed(),before);
  for(const id of ['exposure','detail']){
    const slider=page.locator('#'+id),label=page.locator('#'+id+'Group span');
    const box=await slider.boundingBox(),y=box.y+box.height/2;
    const initial=await slider.inputValue();
    for(const fraction of [.2,.8]){
      // Start away from the knob, then leave the rail while dragging.
      await touch('touchStart',{x:box.x+fraction*box.width,y});
      assert.notEqual(await slider.inputValue(),initial);
      await touch('touchMove',{x:box.x-10,y:y-30});
      await touch('touchEnd');
      assert.equal(await slider.inputValue(),await slider.getAttribute('min'));
      await label.tap();await label.tap();
      await page.waitForFunction(([id,value])=>document.getElementById(id).value===value,[id,initial]);
    }
  }
  await session.detach();
}

async function checkStalledBand(page){
  // Even after a fast preview, the full projection should yield between
  // bands. A lost fence must not prevent the remaining rows from rendering.
  await page.evaluate(()=>{
    const gl=document.querySelector('#sky').getContext('webgl2');
    const {fenceSync,clientWaitSync}=gl;
    let band;
    gl.fenceSync=function(...args){
      const fence=fenceSync.apply(this,args);
      const [,,width,height]=this.getParameter(this.VIEWPORT);
      if(width===innerWidth&&height<innerHeight){
        band=fence;
        delete this.fenceSync;
      }
      return fence;
    };
    gl.clientWaitSync=function(sync,...args){
      if(sync===band){window.bandWaiting=true;return this.TIMEOUT_EXPIRED;}
      return clientWaitSync.call(this,sync,...args);
    };
  });
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(()=>window.bandWaiting);
  await page.waitForFunction(()=>document.querySelector('#stage img')?.naturalWidth===innerWidth);
  await page.evaluate(()=>{delete document.querySelector('#sky').getContext('webgl2').clientWaitSync;});
}

(async()=>{
  const browser=await chromium.launch({
    channel:process.env.PLAYWRIGHT_CHANNEL,
    args:process.platform==='darwin'?['--enable-gpu','--use-angle=metal']:['--enable-unsafe-swiftshader']
  });
  try{
    await checkBothViewers(browser);
    if(process.argv.includes('--smoke'))return;
    await checkDiagnostics(browser);
    await check(await browser.newPage({viewport,reducedMotion:'reduce',hasTouch:true}));
    console.log('Diagnostics, focus, presets, interpolation, HDR export, slicing and fullscreen passed.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
