import React, { useEffect, useRef, useState } from 'react';
import { useComandero } from '../context/ComanderoContext';
import { ADSENSE_CLIENT, ADSENSE_SLOT, canDisplayAds } from '../utils/adsPolicy';

type AdsWindow=Window & {adsbygoogle?:Record<string,unknown>[]};
const SCRIPT_ID='comandero-adsense';
const requested=new WeakSet<HTMLElement>();

function GoogleDisplayAd(){
  const slot=useRef<HTMLModElement>(null);
  const [unavailable,setUnavailable]=useState(false);
  useEffect(()=>{
    const element=slot.current;
    if(!element)return;
    let cancelled=false;
    const request=()=>{
      if(cancelled||!element.isConnected||requested.has(element))return;
      try{
        requested.add(element);
        const target=window as AdsWindow;
        (target.adsbygoogle=target.adsbygoogle||[]).push({});
      }catch{setUnavailable(true);}
    };
    const failed=()=>{if(!cancelled)setUnavailable(true);};
    let script=document.getElementById(SCRIPT_ID) as HTMLScriptElement|null;
    if(script?.dataset.loaded==='true'){request();return;}
    if(!script){
      script=document.createElement('script');
      script.id=SCRIPT_ID;
      script.async=true;
      script.crossOrigin='anonymous';
      script.src='https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client='+ADSENSE_CLIENT;
      script.addEventListener('load',()=>{if(script)script.dataset.loaded='true';},{once:true});
      document.head.appendChild(script);
    }
    script.addEventListener('load',request);
    script.addEventListener('error',failed);
    return()=>{cancelled=true;script?.removeEventListener('load',request);script?.removeEventListener('error',failed);};
  },[]);
  if(unavailable)return null;
  return <aside aria-label="Publicidad" className="my-6 min-w-0 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-3">
    <p className="text-[10px] uppercase tracking-wider text-[#78716C] dark:text-[#A8A095] mb-2">Publicidad</p>
    <ins ref={slot} className="adsbygoogle" style={{display:'block'}} data-ad-client={ADSENSE_CLIENT} data-ad-slot={ADSENSE_SLOT} data-ad-format="auto" data-full-width-responsive="true"/>
  </aside>;
}

/** Only the editorial help section may request ads. No network requests before activation. */
export const AdBanner:React.FC<{section?:string;slotIndex?:number;onUpgradeClick?:()=>void}>=({section=''})=>{
  const { entitlement, adFreeVerified, isOnline, firebaseUser, authReady, accountSession }=useComandero();
  const enabled=import.meta.env.VITE_ADSENSE_ENABLED==='true';
  if(!canDisplayAds({enabled,online:isOnline,authenticated:authReady&&Boolean(firebaseUser)&&accountSession.mode==='active',section,
    planTier:entitlement.planTier,adFreeActive:entitlement.adFreeActive,adFreeVerified,
    adFreePermanent:entitlement.adFreePermanent,inGracePeriod:entitlement.inGracePeriod}))return null;
  return <GoogleDisplayAd/>;
};
