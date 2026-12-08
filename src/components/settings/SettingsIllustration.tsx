import React,{useState} from 'react';
import {BrandIcon,type BrandIconKind} from '../BrandIcon';
export type SettingsArt='sync'|'plan'|'team'|'bell'|'restaurant'|'payments'|'backup'|'help';
export function SettingsIllustration({kind,compact=false}:{kind:SettingsArt;compact?:boolean}){
 const [missing,setMissing]=useState(false);
 const hasImage=['sync','plan','team','bell'].includes(kind);
 return <div className={'comandero-illustration comandero-art-'+kind+(compact?' comandero-art-compact':'')} aria-hidden="true">
 {!missing&&hasImage?<img className="comandero-illustrated-scene" src={'/assets/comandero-'+kind+'.webp'} alt="" width={330} height={132} decoding="async" onError={()=>setMissing(true)}/>:<><span className="comandero-art-glow"/><span className="comandero-art-object"><BrandIcon kind={kind as BrandIconKind}/></span></>}
 <span className="comandero-art-spark one">✦</span><span className="comandero-art-spark two">✧</span>
 </div>;
}
