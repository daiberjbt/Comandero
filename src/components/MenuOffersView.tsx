import {useEffect,useMemo,useRef,useState} from 'react';
import {Tag,Plus,RefreshCw,Download} from 'lucide-react';
import {useComandero} from '../context/ComanderoContext';
import {getDb,getOrCreateDeviceId} from '../db/indexedDb';
import {reservePurchaseOperation,clearPurchaseOperation,recoverPurchaseOperation,type PurchaseJournalDb} from '../db/purchaseJournal';
import {validateMenuOffer,isMenuOfferActive,type MenuOffer,type MenuOfferRecord,type MenuOfferAction} from '../utils/menuOffers';
import {formatCOP,generateLocalId} from '../utils/currency';
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const field='w-full rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] p-2.5 text-sm';
const secondary='rounded-xl border border-[#E7DFD1] dark:border-[#35302A] px-3 py-2 text-sm font-semibold disabled:opacity-50';
const primary='rounded-xl bg-[#FFD768] text-[#1C1917] px-4 py-2.5 text-sm font-semibold disabled:opacity-50';
const time=(n:number)=>n===1440?'24:00':String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const minutes=(s:string)=>s==='24:00'?1440:Number(s.slice(0,2))*60+Number(s.slice(3));
const benefitLabel=(o:MenuOffer)=>o.benefit.kind==='percent'?String(o.benefit.basisPoints/100)+'% de descuento':o.benefit.kind==='fixed'?formatCOP(o.benefit.amountCop)+' de descuento':formatCOP(o.benefit.priceCop)+' precio del combo';
export function MenuOffersView(){
 const {firebaseUser,cloudRestaurantId,accountSession,role,restaurant,entitlement,isOnline,effectiveCloudSyncEnabled}=useComandero();
 const owner=!!firebaseUser&&restaurant.ownerId===firebaseUser.uid;
 const eligible=entitlement.verified&&entitlement.proConfigured&&!entitlement.proExpired&&!entitlement.clockTampered&&!entitlement.offlineExpired&&typeof entitlement.proExpiresAtMs==='number'&&entitlement.proExpiresAtMs>Date.now();
 const ready=role==='admin'&&!!firebaseUser&&!!cloudRestaurantId&&isOnline&&accountSession.mode==='active'&&Number.isSafeInteger(accountSession.generation)&&(eligible||owner);
 return <OfferPanel key={JSON.stringify([firebaseUser?.uid,cloudRestaurantId,accountSession.generation,role,ready,eligible])} ready={ready} writable={ready&&eligible&&effectiveCloudSyncEnabled} eligible={eligible}/>;
}
function OfferPanel({ready,writable,eligible}:{ready:boolean;writable:boolean;eligible:boolean}){
 const {firebaseUser,cloudRestaurantId,accountSession,products,restaurant,entitlement}=useComandero();
 const catalog=useMemo(()=>products.filter(p=>p.restaurantId===restaurant.id&&!p.deleted),[products,restaurant.id]);
 const names=useMemo(()=>new Map(catalog.map(p=>[p.id,p])),[catalog]);
 const [records,setRecords]=useState<MenuOfferRecord[]|null>(null),[busy,setBusy]=useState(false),[readOnly,setReadOnly]=useState(true),[message,setMessage]=useState('');
 const [checkoutReady,setCheckoutReady]=useState(false);
 const [pending,setPending]=useState<MenuOfferAction|null>(null),[recovered,setRecovered]=useState(false),[conflict,setConflict]=useState(false);
 const [draft,setDraft]=useState<MenuOffer|null>(null),[revision,setRevision]=useState(0),[value,setValue]=useState(''),[selected,setSelected]=useState('');
 const epoch=useRef(0),running=useRef(false),key='menuOfferPending::'+firebaseUser?.uid+'::'+cloudRestaurantId;
 useEffect(()=>{const stamp=++epoch.current;
  if(ready)void(async()=>{try{const db=await getDb();const saved=await recoverPurchaseOperation(db as unknown as PurchaseJournalDb,key);if(epoch.current===stamp){setPending(saved as MenuOfferAction|null);setRecovered(true);}}catch{if(epoch.current===stamp)setMessage('No se pudo recuperar el guardado local.');}})();
  return()=>{epoch.current++;running.current=false;};
 },[key,ready]);
 async function request(action?:MenuOfferAction){
  if(!ready||!firebaseUser||running.current||(action&&(!writable||!recovered)))return;
  const stamp=epoch.current;running.current=true;setBusy(true);setMessage('');setConflict(false);
  let db:PurchaseJournalDb|undefined;
  try{
   if(action){db=await getDb() as unknown as PurchaseJournalDb;if(stamp!==epoch.current)return;const reserved=await reservePurchaseOperation(db,key,action);if(stamp!==epoch.current)return;if(!reserved.ok){setPending(reserved.pending as MenuOfferAction);throw new Error('Primero confirma la operación pendiente.');}setPending(action);}
   const deviceId=await getOrCreateDeviceId(),token=await firebaseUser.getIdToken();if(stamp!==epoch.current)return;
   const response=await fetch('/api/pro/menu-offers',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:cloudRestaurantId,deviceId,generation:accountSession.generation,action}),signal:AbortSignal.timeout(20000)});
   const data=await response.json();if(stamp!==epoch.current)return;
   if(!response.ok||!data.ok){if(response.status===409)setConflict(true);if(response.status===403){setRecords(null);setReadOnly(true);}throw new Error(data.error||'No se confirmó el guardado.');}
   if(!Array.isArray(data.records)||data.records.some((r:MenuOfferRecord)=>!validateMenuOffer(r?.offer)||!Number.isSafeInteger(r.revision)||r.revision<1))throw new Error('Respuesta inválida.');
   setRecords(data.records);setReadOnly(data.readOnly===true);setCheckoutReady(data.checkoutReady===true);
   if(action&&db){await clearPurchaseOperation(db,key,action);if(stamp===epoch.current){setPending(null);setDraft(null);setMessage('Promoción guardada.');}}
  }catch(e){if(stamp===epoch.current)setMessage(e instanceof Error?e.message:'No se pudo completar la solicitud.');}
  finally{if(stamp===epoch.current){running.current=false;setBusy(false);}}
 }
 useEffect(()=>{if(ready)void request();},[ready]);
 async function discardConflict(){
  if(!pending||!conflict||running.current||!window.confirm('¿Descartar el intento pendiente y consultar la versión guardada? No se borrarán promociones.'))return;
  const stamp=epoch.current;running.current=true;setBusy(true);
  try{const db=await getDb() as unknown as PurchaseJournalDb;await clearPurchaseOperation(db,key,pending);if(stamp!==epoch.current)return;setPending(null);setDraft(null);setRecords(null);setConflict(false);running.current=false;await request();}
  catch{if(stamp===epoch.current)setMessage('No se pudo descartar el intento local.');}
  finally{if(stamp===epoch.current){running.current=false;setBusy(false);}}
 }
 const canEdit=writable&&recovered&&!readOnly&&records!==null&&!busy&&!pending;
 function open(record?:MenuOfferRecord){
  if(!canEdit)return;
  const o:MenuOffer=record?structuredClone(record.offer):{id:generateLocalId('offer'),name:'',enabled:false,startDate:today(),endDate:today(),weekdays:[0,1,2,3,4,5,6],startMinute:0,endMinute:1440,requirements:[],benefit:{kind:'combo',priceCop:0}};
  setRevision(record?.revision??0);setDraft(o);setSelected('');setValue(record?String(o.benefit.kind==='percent'?o.benefit.basisPoints/100:o.benefit.kind==='fixed'?o.benefit.amountCop:o.benefit.priceCop):'');
 }
 function save(){
  if(!draft||!canEdit)return;
  const n=Number(value),kind=draft.benefit.kind;
  const benefit=kind==='percent'?{kind,basisPoints:Math.round(n*100)}:kind==='fixed'?{kind,amountCop:n}:{kind,priceCop:n};
  const offer=validateMenuOffer({...draft,benefit});
  if(!offer||!value.trim()||(kind==='percent'?!/^\d+(\.\d{1,2})?$/.test(value):!/^\d+$/.test(value))){setMessage('Revisa nombre, fechas, horarios, productos y valor de la promoción.');return;}
  if(offer.enabled&&offer.requirements.some(r=>!names.get(r.productId)?.available)){setMessage('Selecciona productos disponibles antes de habilitar la promoción.');return;}
  void request({kind:'save',offer,expectedRevision:revision});
 }
 function download(){
  if(!ready||!records||busy)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify({schemaVersion:1,restaurantId:cloudRestaurantId,records})],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='comandero-promociones.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 const update=(patch:Partial<MenuOffer>)=>setDraft(d=>d?{...d,...patch}:null);
 const base=draft?.requirements.reduce((s,r)=>s+(names.get(r.productId)?.price??0)*r.quantity,0)??0;
 return <section className="rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-4 sm:p-6 space-y-4">
  <div className="flex flex-wrap justify-between items-center gap-2"><div><h2 className="font-bold text-xl flex items-center gap-2"><Tag className="w-5 h-5 text-[#D99B16]"/>Promociones y combos <span className="text-xs rounded-full bg-[#FFD768] text-[#1C1917] px-2 py-1">PRO</span></h2><p className="text-xs opacity-75 mt-1">Configura ofertas sin cambiar el precio normal de tus platos.</p></div>{ready&&<button className={secondary} disabled={busy||!!pending||!!draft} onClick={()=>void request()}><RefreshCw className="inline w-4 h-4 mr-1"/>Actualizar</button>}</div>
  {ready&&records!==null&&!checkoutReady&&<p role="status" className="rounded-xl bg-[#F3EDE2] dark:bg-[#292521] p-3 text-sm">Modo de configuración: puedes preparar tus ofertas y consultar cotizaciones. Todavía no se aplican automáticamente a pedidos ni se publican en el menú QR.</p>}
  {!eligible&&<p className="text-sm">Necesitas Plan Pro vigente para editar promociones. El propietario puede consultar y exportar las existentes.</p>}
  {!ready&&<p className="text-sm">Conéctate y valida tu sesión. La carta normal continúa disponible sin conexión.</p>}
  {message&&<p role="status" className="rounded-xl bg-[#F3EDE2] dark:bg-[#292521] p-3 text-sm">{message}</p>}
  {pending&&<div className="space-y-2"><p className="text-sm">Hay una operación pendiente de confirmación.</p><button className={primary} disabled={busy||!writable||!recovered} onClick={()=>void request(pending)}>Reintentar</button>{conflict&&<button className={secondary} disabled={busy} onClick={()=>void discardConflict()}>Descartar intento y actualizar</button>}</div>}
  {ready&&records&&<>
   <div className="flex flex-wrap gap-2"><button className={primary} disabled={!canEdit||!!draft||records.length>=100} onClick={()=>open()}><Plus className="inline w-4 h-4 mr-1"/>Nueva promoción</button><button className={secondary} disabled={busy} onClick={download}><Download className="inline w-4 h-4 mr-1"/>Exportar promociones</button></div>
   {draft&&<form className="rounded-2xl border border-[#E7DFD1] dark:border-[#35302A] p-3 space-y-3" onSubmit={e=>{e.preventDefault();save();}}><fieldset className="space-y-3" disabled={!canEdit}>
    <label className="block text-sm">Nombre de la promoción<input className={field} required maxLength={100} value={draft.name} onChange={e=>update({name:e.target.value})} placeholder="Ej. Combo almuerzo"/></label>
    <label className="block text-sm">Tipo de oferta<select className={field} value={draft.benefit.kind} onChange={e=>{const kind=e.target.value as MenuOffer['benefit']['kind'];update({benefit:kind==='combo'?{kind,priceCop:0}:kind==='fixed'?{kind,amountCop:0}:{kind,basisPoints:0}});setValue('');}}><option value="combo">Combo a precio especial</option><option value="percent">Descuento porcentual</option><option value="fixed">Descuento en pesos</option></select></label>
    <label className="block text-sm">{draft.benefit.kind==='combo'?'Precio del combo (COP)':draft.benefit.kind==='percent'?'Porcentaje de descuento (%)':'Descuento por grupo (COP)'}<input className={field} required inputMode={draft.benefit.kind==='percent'?'decimal':'numeric'} maxLength={12} value={value} onChange={e=>setValue(e.target.value)}/></label>
    <div className="space-y-2"><h3 className="font-semibold text-sm">Productos incluidos</h3><div className="flex gap-2"><select className={field} aria-label="Seleccionar producto" value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Selecciona un plato</option>{catalog.filter(p=>p.available&&!draft.requirements.some(r=>r.productId===p.id)).map(p=><option key={p.id} value={p.id}>{p.name} · {formatCOP(p.price)}</option>)}</select><button type="button" className={secondary} disabled={!selected||draft.requirements.length>=20} onClick={()=>{if(selected&&names.get(selected)?.available&&!draft.requirements.some(r=>r.productId===selected)){update({requirements:[...draft.requirements,{productId:selected,quantity:1}]});setSelected('');}}}>Añadir</button></div>
    {draft.requirements.map(r=><div key={r.productId} className="flex items-center gap-2"><span className="flex-1 text-sm min-w-0 break-words">{names.get(r.productId)?.name??'Producto no disponible'}</span><input className="w-16 rounded-lg border bg-transparent p-2" aria-label="Cantidad" type="number" min={1} max={20} value={r.quantity} onChange={e=>update({requirements:draft.requirements.map(x=>x.productId===r.productId?{...x,quantity:Number(e.target.value)}:x)})}/><button type="button" className={secondary} onClick={()=>update({requirements:draft.requirements.filter(x=>x.productId!==r.productId)})}>Quitar</button></div>)}
    <p className="text-xs opacity-75">Precio base actual del grupo: {formatCOP(base)}. Extras, variantes e impuestos se calculan aparte.</p></div>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><label className="text-sm">Desde<input className={field} type="date" required value={draft.startDate} onChange={e=>update({startDate:e.target.value})}/></label><label className="text-sm">Hasta (inclusive)<input className={field} type="date" required value={draft.endDate} onChange={e=>update({endDate:e.target.value})}/></label></div>
    <div><p className="text-sm mb-1">Días de aplicación</p><div className="flex flex-wrap gap-1">{['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'].map((name,i)=><button key={name} type="button" aria-pressed={draft.weekdays.includes(i)} className={draft.weekdays.includes(i)?primary:secondary} onClick={()=>update({weekdays:draft.weekdays.includes(i)?draft.weekdays.filter(d=>d!==i):[...draft.weekdays,i]})}>{name}</button>)}</div></div>
    <div className="grid grid-cols-2 gap-2"><label className="text-sm">Hora inicial<input className={field} type="time" required value={time(draft.startMinute)} onChange={e=>update({startMinute:minutes(e.target.value)})}/></label><label className="text-sm">Hora final<input className={field} type="time" required disabled={draft.endMinute===1440} value={draft.endMinute===1440?'23:59':time(draft.endMinute)} onChange={e=>update({endMinute:minutes(e.target.value)})}/><span className="flex gap-1 items-center text-xs mt-1"><input type="checkbox" checked={draft.endMinute===1440} onChange={e=>update({endMinute:e.target.checked?1440:1439})}/>Hasta medianoche</span></label></div>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.enabled} onChange={e=>update({enabled:e.target.checked})}/>Habilitar oferta</label>
    <div className="flex gap-2"><button className={primary} type="submit">Guardar promoción</button><button className={secondary} type="button" onClick={()=>setDraft(null)}>Cancelar</button></div>
   </fieldset></form>}
   {!records.length&&<p className="text-sm opacity-75">Aún no tienes promociones configuradas.</p>}
   {records.map(record=>{const o=record.offer,available=o.requirements.every(r=>names.get(r.productId)?.available),active=available&&isMenuOfferActive(o,Date.now(),entitlement.proExpiresAtMs,eligible);return <article key={o.id} className="rounded-2xl border border-[#E7DFD1] dark:border-[#35302A] p-3 space-y-2"><div className="flex justify-between gap-2"><strong>{o.name}</strong><span className="text-xs">{!o.enabled?'Desactivada':!available?'Productos no disponibles':active?(checkoutReady?'Vigente ahora':'Preparada para publicación'):'Fuera de horario o vigencia'}</span></div><p className="font-semibold text-sm">{benefitLabel(o)}</p><p className="text-xs opacity-75">{o.requirements.map(r=>r.quantity+' × '+(names.get(r.productId)?.name??'Producto no disponible')).join(' + ')}</p><p className="text-xs opacity-75">{o.startDate} — {o.endDate} · {time(o.startMinute)} a {time(o.endMinute)} · hora Colombia</p><div className="flex gap-2"><button className={secondary} disabled={!canEdit||!!draft} onClick={()=>open(record)}>Editar</button><button className={secondary} disabled={!canEdit||!!draft||(!o.enabled&&!available)} onClick={()=>void request({kind:'save',offer:{...o,enabled:!o.enabled},expectedRevision:record.revision})}>{o.enabled?'Desactivar':'Activar'}</button></div></article>;})}
  </>}
 </section>;
}
