// Load Google Analytics only on the production domain and respect browser opt-outs.
(()=>{
  if(location.origin!=='https://v838mon.cloud' ||
     navigator.globalPrivacyControl ||
     navigator.doNotTrack==='1')return;
  const id='G-HQ79EQ629P';
  window.dataLayer=window.dataLayer||[];
  function gtag(){window.dataLayer.push(arguments);}
  gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
  gtag('consent','default',{analytics_storage:'denied',
    region:['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IS','IE','IT','LV','LI','LT','LU','MT','NL','NO','PL','PT','RO','SK','SI','ES','SE','GB','CH']});
  gtag('js',new Date());
  // Report the canonical URL without a query string, fragment or referrer.
  gtag('config',id,{page_location:location.origin,page_referrer:'',
    allow_google_signals:false,allow_ad_personalization_signals:false,cookie_domain:location.hostname});
  const script=document.createElement('script');
  script.async=true;script.referrerPolicy='origin';
  script.src='https://www.googletagmanager.com/gtag/js?id='+id;
  document.head.append(script);
  // Count page loads affected by each issue. Never send exception text,
  // stack traces or file names. Ordinary animation frames do no logging.
  const sent=new Set();
  function track(name){
    if(sent.has(name))return;
    sent.add(name);
    const send=()=>{try{gtag('event','viewer_'+name);}catch{}};
    if(window.requestIdleCallback)window.requestIdleCallback(send,{timeout:1500});
    else setTimeout(send,0);
  }
  window.trackViewerEvent=track;
  window.addEventListener('error',event=>{
    if(event.filename===location.href.split('#')[0])track('script_error');
  });
  window.addEventListener('unhandledrejection',()=>track('promise_error'));
})();
