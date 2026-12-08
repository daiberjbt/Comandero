import React, {useState} from 'react';
import { Bell, Crown, RefreshCw, UsersRound } from 'lucide-react';

export function SettingsIllustration({kind}:{kind:'sync'|'plan'|'team'|'bell'}) {
  const [missing,setMissing]=useState(false);
  const Icon=kind==='sync'?RefreshCw:kind==='plan'?Crown:kind==='team'?UsersRound:Bell;
  return <div className={'comandero-illustration comandero-art-'+kind} aria-hidden="true">
    {!missing ? <img className="comandero-illustrated-scene" src={'/assets/comandero-'+kind+'.webp'} alt="" width={330} height={132} decoding="async" onError={()=>setMissing(true)}/> : <>
      <span className="comandero-art-glow"/>
      <span className="comandero-art-object"><Icon size={38} strokeWidth={2.2}/></span>
    </>}
    <span className="comandero-art-spark one">✦</span><span className="comandero-art-spark two">✧</span>
  </div>;
}
