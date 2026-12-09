import React,{useEffect,useState} from 'react';
import { LEGAL_DOCUMENTS,LEGAL_VERSION,type LegalDoc } from '../config/legalDocuments';
type Profile={name:string;id:string;address:string;email:string;phone:string};
type Props={account?:{email:string;restaurantId:string;getToken:()=>Promise<string>}};
export function LegalFooter({account}:Props){
 const [doc,setDoc]=useState<LegalDoc|'request'|null>(null);
 const [profile,setProfile]=useState<Profile|null>(null);
 const [kind,setKind]=useState('refund');
 const [email,setEmail]=useState(account?.email||'');
 const [reference,setReference]=useState('');
 const [reason,setReason]=useState('');
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [receipt,setReceipt]=useState('');
 useEffect(()=>{if(!doc)return;let active=true;fetch('/api/legal/profile').then(r=>r.ok?r.json():null).then(p=>{if(active&&p)setProfile(p);}).catch(()=>{});return()=>{active=false;};},[doc]);
 useEffect(()=>{if(!doc||busy)return;const close=(e:KeyboardEvent)=>{if(e.key==='Escape')setDoc(null);};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[doc,busy]);
 const start=(type:string)=>{setKind(type);setMessage('');setReceipt('');setEmail(account?.email||'');setDoc('request');};
 const send=async(e:React.FormEvent)=>{e.preventDefault();if(!account||busy)return;setBusy(true);setMessage('');try{
 const token=await account.getToken();
 const res=await fetch('/api/legal/requests',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({kind,email,reference,reason,restaurantId:account.restaurantId})});
 const result=await res.json();if(!res.ok||!result.receipt)throw Error();
 setReceipt(result.receipt);setReason('');setReference('');
 }catch{setMessage('No se confirmó la recepción. Revisa tu conexión e inténtalo de nuevo.');}finally{setBusy(false);}};
 return <footer className="no-print mt-6 pt-4 border-t border-[#E7DFD1] dark:border-[#35302A] text-center text-xs text-[#6E675F] dark:text-[#A8A095] space-y-3">
 <nav aria-label="Información legal" className="flex flex-wrap justify-center gap-x-4 gap-y-3">{(Object.keys(LEGAL_DOCUMENTS) as LegalDoc[]).map(key=><button key={key} type="button" className="underline underline-offset-2" onClick={()=>setDoc(key)}>{LEGAL_DOCUMENTS[key].title}</button>)}</nav>
 <div className="flex flex-wrap justify-center gap-2">{[['refund','Solicitar reembolso'],['cancel','Cancelar suscripción'],['privacy','Solicitudes de datos y soporte']].map(([key,label])=><button key={key} type="button" onClick={()=>start(key)} className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] px-3 py-2 font-semibold">{label}</button>)}</div>
 {doc&&<div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 text-left text-[#1E1B18] dark:text-[#F4EFE6]" role="dialog" aria-modal="true" aria-label={doc==='request'?'Solicitudes':LEGAL_DOCUMENTS[doc].title}>
 <section className="w-full max-w-xl max-h-[85dvh] overflow-y-auto rounded-2xl bg-white dark:bg-[#201D1A] p-5 shadow-xl space-y-4">
 <div className="flex justify-between items-start gap-3"><h2 className="text-lg font-bold">{doc==='request'?'Solicitudes y atención':LEGAL_DOCUMENTS[doc].title}</h2><button autoFocus disabled={busy} type="button" onClick={()=>setDoc(null)} className="rounded-lg border px-3 py-2">Cerrar</button></div>
 {doc!=='request'?<><p className="text-xs opacity-75">Versión {LEGAL_VERSION}</p>{LEGAL_DOCUMENTS[doc].sections.map(([heading,body])=><div key={heading}><h3 className="font-bold text-sm mb-1">{heading}</h3><p className="text-sm leading-relaxed">{body}</p></div>)}<button type="button" className="underline" onClick={()=>start(doc==='privacy'?'privacy':'refund')}>Ir a solicitudes y atención</button></>:receipt?<div role="status" className="space-y-2"><h3 className="font-bold">Solicitud registrada</h3><p>Radicado: <strong className="break-all">{receipt}</strong></p><p>Conserva este número. La solicitud será revisada; no implica devolución ni cambio de licencia automático.</p></div>:account?<form onSubmit={send} className="space-y-3 text-sm">
 <label className="block">Tipo de solicitud<select value={kind} onChange={e=>setKind(e.target.value)} className="block w-full rounded-xl border bg-transparent p-2 mt-1"><option value="refund">Reembolso</option><option value="cancel">Cancelación de suscripción</option><option value="privacy">Datos personales o soporte</option></select></label>
 <label className="block">Correo de respuesta<input required type="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} className="block w-full rounded-xl border bg-transparent p-2 mt-1"/></label>
 {kind==='refund'&&<label className="block">Referencia y fecha de pago (si las tienes)<input maxLength={120} value={reference} onChange={e=>setReference(e.target.value)} className="block w-full rounded-xl border bg-transparent p-2 mt-1"/></label>}
 <label className="block">Motivo {kind==='cancel'?'(opcional)':''}<textarea required={kind!=='cancel'} maxLength={800} rows={4} value={reason} onChange={e=>setReason(e.target.value)} className="block w-full rounded-xl border bg-transparent p-2 mt-1"/></label>
 {kind==='cancel'&&<p className="text-sm text-[#92400E] dark:text-amber-300">Al finalizar el periodo pagado se suspenderá el acceso de tu equipo y la sincronización. El titular conserva el acceso local. Al renovar Pro, los empleados activos recuperan su acceso.</p>}
 <p className="text-xs">No incluyas contraseñas, códigos de activación ni números de tarjeta. Requiere conexión a internet.</p>
 {message&&<p role="alert" className="text-red-600 dark:text-red-300">{message}</p>}
 <button disabled={busy} type="submit" className="rounded-xl bg-[#FFD768] px-4 py-3 font-bold text-[#1C1917] disabled:opacity-50">{busy?'Enviando…':'Enviar solicitud'}</button>
 </form>:<p className="text-sm">Inicia sesión con tu cuenta para registrar una solicitud y obtener un radicado. Si no puedes acceder, utiliza el canal de contacto indicado abajo cuando esté disponible.</p>}
 <div className="border-t pt-3 text-xs space-y-1"><h3 className="font-bold">Responsable y contacto</h3>{profile?.name&&<p>{profile.name}</p>}{profile?.id&&<p>Identificación: {profile.id}</p>}{profile?.address&&<p>{profile.address}</p>}{profile?.phone&&<p>{profile.phone}</p>}{profile?.email&&<a className="underline break-all" href={'mailto:'+profile.email}>{profile.email}</a>}{(!profile?.name||!profile?.id||!profile?.address||!profile?.email||!profile?.phone)&&<p>Información legal de contacto pendiente de completar por el titular de Comandero.</p>}<p><a className="underline" href="https://www.sic.gov.co/" target="_blank" rel="noopener noreferrer">Superintendencia de Industria y Comercio</a></p></div>
 </section></div>}
 </footer>;
}
