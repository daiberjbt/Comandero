import React,{useId,useState} from 'react';
export type BrandIconKind='tables'|'products'|'orders'|'invoices'|'kitchen'|'cash'|'reports'|'settings'|'platform_admin'|'more'|'restaurant'|'backup'|'help'|'payments'|'sync'|'plan'|'team'|'bell';
export function BrandIcon({kind,active=false,className=''}:{kind:BrandIconKind;active?:boolean;className?:string}){
 const id=useId().replace(/[^a-zA-Z0-9_-]/g,'');
 const [failedImage,setFailedImage]=useState<string|null>(null);
 const originalImages:Partial<Record<BrandIconKind,string>>={
 tables:'Photoroom-20261208_095142163.png',
 products:'IMG_20261208_094142_616.png',
 orders:'IMG_20261208_094208_182.png',
 invoices:'IMG_20261208_094247_924.png',
 more:'IMG_20261208_094321_465.png',
 kitchen:'nav-kitchen.png',
 cash:'nav-cash.png',
 reports:'nav-reports.png',
 settings:'nav-settings.png',
 restaurant:'comandero-restaurant.png',
 sync:'comandero-sync.png',
 plan:'comandero-plan.png',
 team:'comandero-team.png',
 bell:'comandero-bell.png',
 payments:'comandero-payments.png',
 backup:'comandero-backup.png',
 help:'comandero-help.png',
 };
 const imageKind=Boolean(originalImages[kind]);
 const imageSrc='/assets/'+(originalImages[kind]||'');
 const gold='url(#'+id+'g)',cream='url(#'+id+'c)',dark='#80501e';
 const shapes:Record<BrandIconKind,React.ReactNode>={
 tables:<><path d="M19 17v14m0-2-6 4m6-4 6 4" stroke="#a66c2c" strokeWidth="4" strokeLinecap="round"/><path d="M5 12 19 5 33 12v4l-14 8-14-8z" fill={gold} stroke="#c08a32" strokeLinejoin="round"/><path d="m5 12 14 8 14-8" stroke="#ffeb9d" strokeWidth="2"/><g stroke="#9b662b" strokeWidth="2" strokeLinecap="round"><path d="M4 26v9m8-9v9m14-9v9m8-9v9"/></g><rect x="2" y="20" width="9" height="8" rx="3" fill={gold}/><rect x="27" y="20" width="9" height="8" rx="3" fill={gold}/><ellipse cx="7" cy="29" rx="6" ry="3" fill={gold}/><ellipse cx="31" cy="29" rx="6" ry="3" fill={gold}/></>,
 products:<><path d="M10 5v11m4-11v11M6 5v8q0 6 6 6v13M27 5q-8 7-7 15h7v12" fill="none" stroke={dark} strokeWidth="5"/><path d="M10 5v11m4-11v11M6 5v8q0 6 6 6v13M27 5q-8 7-7 15h7v12" fill="none" stroke="#f7c34d" strokeWidth="3"/></>,
 orders:<><rect x="8" y="5" width="22" height="29" rx="5" fill={gold} stroke={dark}/><rect x="12" y="10" width="14" height="20" rx="2" fill={cream}/><rect x="14" y="3" width="10" height="6" rx="2" fill={dark}/><path d="M15 16h8m-8 5h8m-8 5h5" stroke={dark} strokeWidth="2" strokeLinecap="round"/></>,
 invoices:<><path d="M9 5h21v28l-4-3-4 3-4-3-4 3-5-3z" fill={cream} stroke={dark}/><path d="M14 12h11m-11 5h11m-11 5h8" stroke={dark} strokeWidth="2" strokeLinecap="round"/><path d="M24 5h6v7" fill={gold}/></>,
 kitchen:<><path d="M10 24C1 21 4 10 11 11 12 2 25 2 27 11c9-1 11 10 3 13v8H10z" fill={cream} stroke={dark}/><path d="M10 25h20v7H10z" fill={gold} stroke={dark}/><path d="M15 17l2 5m7-5-2 5" stroke="#d7a25c" strokeWidth="2" strokeLinecap="round"/></>,
 cash:<><ellipse cx="17" cy="27" rx="12" ry="6" fill={gold} stroke={dark}/><path d="M5 20v7m24-7v7" stroke={dark}/><ellipse cx="17" cy="20" rx="12" ry="6" fill={gold} stroke={dark}/><circle cx="25" cy="12" r="9" fill={gold} stroke={dark}/><path d="M25 7v10m3-8h-4q-4 3 1 4t-1 3h-2" stroke={dark} fill="none" strokeWidth="1.5"/></>,
 reports:<><rect x="5" y="21" width="8" height="12" rx="2" fill={gold} stroke={dark}/><rect x="15" y="14" width="8" height="19" rx="2" fill={gold} stroke={dark}/><rect x="25" y="5" width="8" height="28" rx="2" fill={cream} stroke={dark}/></>,
 settings:<><path d="M15 3h8l1 5 4 2 5-1 4 7-4 4v4l4 4-4 7-5-2-4 2-1 4h-8l-1-4-4-2-5 2-4-7 4-4v-4l-4-4 4-7 5 1 4-2z" transform="translate(2 0) scale(.9)" fill={gold} stroke={dark}/><circle cx="19" cy="19" r="7" fill={cream} stroke={dark}/></>,
 platform_admin:<><path d="M19 3 33 8v10q0 10-14 17Q5 28 5 18V8z" fill={gold} stroke={dark}/><path d="m12 19 5 5 10-11" fill="none" stroke={dark} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/></>,
 more:<>{[8,19,30].map(x=><circle key={x} cx={x} cy="19" r="4" fill={gold} stroke={dark}/>)}</>,
 restaurant:<><rect x="7" y="13" width="24" height="21" rx="3" fill={cream} stroke={dark}/><path d="M5 15 9 5h20l4 10z" fill={gold} stroke={dark}/><path d="M10 15v-5m6 5v-5m6 5v-5m6 5v-5" stroke={dark}/><rect x="15" y="22" width="9" height="12" rx="2" fill={gold} stroke={dark}/></>,
 backup:<><rect x="5" y="13" width="28" height="21" rx="5" fill={gold} stroke={dark}/><path d="M19 25V4m-7 7 7-7 7 7" stroke={dark} strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round"/><path d="M10 29h6" stroke={cream} strokeWidth="3"/></>,
 help:<><rect x="6" y="7" width="27" height="27" rx="6" fill={gold} stroke={dark}/><path d="M19 11v20M10 13q5-2 9 1 4-3 10-1v14q-5-2-10 1-5-3-9-1z" fill={cream} stroke={dark}/></>,
 payments:<><rect x="3" y="9" width="32" height="23" rx="5" fill={gold} stroke={dark}/><path d="M4 16h30" stroke={dark} strokeWidth="4"/><rect x="8" y="23" width="10" height="4" rx="1" fill={cream}/><circle cx="27" cy="25" r="3" fill={cream}/></>,
 sync:<><rect x="4" y="5" width="30" height="26" rx="5" fill={dark}/><rect x="7" y="8" width="24" height="20" rx="3" fill={cream}/><path d="M11 17a8 8 0 0 1 15-3l2-4v8h-8m7 2a8 8 0 0 1-15 3l-2 4v-8h8" stroke="#b87914" strokeWidth="2" fill="none" strokeLinejoin="round"/></>,
 plan:<><rect x="6" y="4" width="26" height="30" rx="5" fill={cream} stroke={dark}/><path d="m10 12 5 5 4-8 4 8 5-5-3 12H13z" fill={gold} stroke={dark}/><path d="M13 28h12" stroke={dark} strokeWidth="2"/></>,
 team:<>{[9,29,19].map((x,n)=><g key={x}><circle cx={x} cy={n===2?10:14} r={n===2?6:5} fill={cream} stroke={dark}/><path d={n===2?'M10 32v-8q9-11 18 0v8z':`M${x-7} 31v-6q7-9 14 0v6z`} fill={gold} stroke={dark}/></g>)}</>,
 bell:<><path d="M8 27q5-4 5-12a6 6 0 0 1 12 0q0 8 5 12z" fill={gold} stroke={dark}/><circle cx="19" cy="30" r="3" fill={dark}/><path d="M19 6v3M6 11l-3-3m29 3 3-3" stroke="#bd831d" strokeWidth="2" strokeLinecap="round"/></>
 };
 return <span aria-hidden="true" className={'comandero-brand-icon '+(active?'is-active ':'')+className}>{imageKind&&failedImage!==imageSrc?<img src={imageSrc} alt="" width={96} height={96} draggable={false} decoding="async" onError={()=>setFailedImage(imageSrc)}/>:<svg viewBox="0 0 38 38" fill="none"><defs><linearGradient id={id+'g'} x1="0" y1="0" x2=".8" y2="1"><stop stopColor="#fff0a8"/><stop offset=".52" stopColor="#ffc84f"/><stop offset="1" stopColor="#e9a127"/></linearGradient><linearGradient id={id+'c'} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fffefa"/><stop offset="1" stopColor="#eddbc2"/></linearGradient></defs>{shapes[kind]}</svg>}</span>;
}
