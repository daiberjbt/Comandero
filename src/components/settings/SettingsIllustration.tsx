import React,{useState} from 'react';
import {BrandIcon,type BrandIconKind} from '../BrandIcon';
export type SettingsArt='sync'|'plan'|'team'|'bell'|'restaurant'|'payments'|'backup'|'help';

export function SettingsIllustration({kind,compact=false}:{kind:SettingsArt;compact?:boolean}){
 const [missingKind,setMissingKind]=useState<SettingsArt|null>(null);
 return <div className={'comandero-illustration comandero-art-'+kind+(compact?' comandero-art-compact':'')} aria-hidden="true">
 {missingKind!==kind?<img key={kind} className="comandero-illustrated-scene" src={'/assets/comandero-'+kind+'.png'} alt="" width={330} height={132} decoding="async" onError={()=>setMissingKind(kind)}/>:<><span className="comandero-art-glow"/><span className="comandero-art-object"><BrandIcon kind={kind as BrandIconKind}/></span></>}
 </div>;
}
