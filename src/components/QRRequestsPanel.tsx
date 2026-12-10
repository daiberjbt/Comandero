import { useEffect,useRef,useState } from 'react';
import { QrCode, RefreshCw } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import { getOrCreateDeviceId } from '../db/indexedDb';
import { formatCOP } from '../utils/currency';
import type { QRRequest } from '../../server/publicMenuRepository';
export function QRRequestsPanel({signal}:{signal?:string}){
 const {role,firebaseUser,cloudRestaurantId,entitlement,accountSession,effectiveCloudSyncEnabled,isOnline,openOrGetTableOrder,tables}=useComandero();
 const allowed=['admin','mesero','cajero'].includes(role)&&entitlement.verified&&entitlement.proConfigured&&!entitlement.proExpired&&typeof entitlement.proExpiresAtMs==='number'&&entitlement.proExpiresAtMs>Date.now();
 const ready=allowed&&effectiveCloudSyncEnabled&&isOnline&&!!firebaseUser&&!!cloudRestaurantId&&accountSession.mode==='active';
 const [requests,setRequests]=useState<QRRequest[]>([]);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [loaded,setLoaded]=useState(false);
 const epoch=useRef(0);
 const running=useRef(false);
 useEffect(()=>{epoch.current++;running.current=false;setRequests([]);setBusy(false);setMessage('');setLoaded(false);return()=>{epoch.current++;running.current=false;};},[ready,cloudRestaurantId,firebaseUser?.uid,accountSession.generation,role]);
 async function refresh(id?:string,status?:'accepted'|'rejected'){
  if(!ready||!firebaseUser||running.current)return;
  const selected=requests.find(r=>r.id===id);
  if(id&&!window.confirm(status==='accepted'?(selected?.orderId?'¿Agregar los platos a la comanda como borrador?':'¿Abrir o confirmar la comanda de esta mesa e incorporar el pedido como borrador?'):requests.find(r=>r.id===id)?.kind==='call'?'¿Marcar la llamada como atendida?':'¿Rechazar esta solicitud?'))return;
  const stamp=epoch.current;running.current=true;setBusy(true);setMessage('');
  try{
   let expectedOrderId:string|undefined;
   if(status==='accepted'&&selected&&!selected.orderId){
    const table=tables.find(t=>t.id===selected.tableId&&!t.deleted);
    if(!table||!['available','occupied','preparing','ready'].includes(table.status))throw new Error('La mesa no está disponible. Revisa su estado.');
    expectedOrderId=(await openOrGetTableOrder(selected.tableId,1)).id;
   }
   const deviceId=await getOrCreateDeviceId(),token=await firebaseUser.getIdToken();
   if(stamp!==epoch.current)return;
   const response=await fetch('/api/qr-menu/inbox',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:cloudRestaurantId,deviceId,generation:accountSession.generation,id,status,expectedOrderId}),signal:AbortSignal.timeout(20000)});
   const data=await response.json();if(!response.ok||!data.ok||!Array.isArray(data.requests))throw new Error(data.error||'No pudimos consultar las solicitudes.');
   if(stamp===epoch.current){setRequests(data.requests);setLoaded(true);if(data.orderId)setMessage('Productos incorporados. Abre la comanda cuando se sincronice para enviarlos a cocina.');}
  }catch(e){if(stamp===epoch.current)setMessage(e instanceof Error?e.message:'Error de conexión.');}
  finally{if(stamp===epoch.current){running.current=false;setBusy(false);}}
 }
 useEffect(()=>{
  if(!ready)return;
  let cancelled=false;let timer:ReturnType<typeof setTimeout>;
  const run=()=>{if(cancelled)return;if(running.current){timer=setTimeout(run,750);return;}void refresh();};
  run();
  return()=>{cancelled=true;clearTimeout(timer);};
 },[ready,signal,cloudRestaurantId,firebaseUser?.uid,accountSession.generation,role]);
 if(!allowed)return null;
 const button='px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] text-xs font-semibold disabled:opacity-50';
 return <section className="rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-5 space-y-3">
  <div className="flex items-center justify-between gap-3"><h2 className="font-bold flex items-center gap-2"><QrCode className="w-5 h-5"/>Solicitudes de menú QR {loaded&&'('+requests.length+')'}</h2><button type="button" className={button} disabled={!ready||busy} onClick={()=>void refresh()}><RefreshCw className="inline w-3 h-3 mr-1"/>Actualizar</button></div>
  <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">Revisa y acepta los platos para incorporarlos a la comanda. No se envía automáticamente a cocina.</p>
  {!ready&&<p className="text-xs">Conéctate para consultar solicitudes QR.</p>}
  {message&&<p role="status" className="text-xs">{message}</p>}
  {ready&&loaded&&!requests.length&&<p className="text-sm">No hay solicitudes pendientes.</p>}
  {ready&&requests.map(r=><article key={r.id} className="p-3 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] space-y-2"><div className="flex justify-between gap-2"><strong>{r.tableName}</strong><span className="text-xs">{new Date(r.createdAtMs).toLocaleTimeString('es-CO',{hour:'2-digit',minute:'2-digit'})}</span></div>{r.lines.map((l,i)=><div className="text-sm" key={i}><span>{l.quantity} × {l.productName} {l.variantName&&'· '+l.variantName}</span><p className="text-xs">{l.addons.map(a=>a.name).join(', ')} {l.notes&&'· '+l.notes}</p></div>)}{r.kind==='call'?<p className="text-sm font-semibold">Solicita atención del mesero</p>:<p className="text-sm font-semibold">Subtotal: {formatCOP(r.lines.reduce((n,l)=>n+l.quantity*(l.unitPrice+l.variantPrice+l.addons.reduce((s,a)=>s+a.extraPrice,0)),0))}</p>}<div className="flex flex-wrap gap-2">{r.kind!=='call'&&<button type="button" className={button} disabled={busy} onClick={()=>void refresh(r.id,'accepted')}>{r.orderId?'Aceptar y agregar':'Abrir mesa y aceptar'}</button>}<button type="button" className={button} disabled={busy} onClick={()=>void refresh(r.id,'rejected')}>{r.kind==='call'?'Marcar atendida':'Rechazar'}</button></div></article>)}
 </section>;
}
