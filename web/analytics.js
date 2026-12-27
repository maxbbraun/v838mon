// Dedicated GA4 web stream. Never instrument local files or previews.
(()=>{
  const hosts=['v838mon.braun.design','v838-monocerotis.glossymango23.chatgpt.site'];
  if(location.protocol!=='https:' || !hosts.includes(location.hostname) ||
     navigator.globalPrivacyControl ||
     navigator.doNotTrack==='1')return;
  const id='G-HQ79EQ629P';
  window.dataLayer=window.dataLayer||[];
  function gtag(){window.dataLayer.push(arguments);}
  gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
  gtag('consent','default',{analytics_storage:'denied',
    region:['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IS','IE','IT','LV','LI','LT','LU','MT','NL','NO','PL','PT','RO','SK','SI','ES','SE','GB','CH']});
  gtag('js',new Date());
  // Keep authentication redirects, queries and fragments out of the page URL.
  gtag('config',id,{page_location:location.origin+'/',page_referrer:'',
    allow_google_signals:false,allow_ad_personalization_signals:false,cookie_domain:location.hostname});
  const script=document.createElement('script');
  script.async=true;script.referrerPolicy='origin';
  script.src='https://www.googletagmanager.com/gtag/js?id='+id;
  document.head.append(script);
})();
