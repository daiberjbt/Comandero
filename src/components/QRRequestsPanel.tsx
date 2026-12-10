import { useEffect,useRef,useState } from 'react';
import { QrCode, RefreshCw } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import { getOrCreateDeviceId } from '../db/indexedDb';
import { formatCOP } from '../utils/currency';
import type { QRRequest } from '../../server/publicMenuRepository';
export function QRRequestsPanel({onOpenOrder}:{onOpenOrder:(id:string)=>void}){
 const {role,firebaseUser,cloudRestaurantId,entitlement,accountSession,effectiveCloudSyncEnabled,isOnline,openOrGetTableOrder}=useComandero();
 const allowed=['admin','mesero','cajero'].includes(role)&&entitlement.verified&&entitlement.proConfigured&&!entitlement.proExpired&&typeof entitlement.proExpiresAtMs==='number'&&entitlement.proExpiresAtMs>Date.now();
 const ready=allowed&&effectiveCloudSyncEnabled&&isOnline&&!!firebaseUser&&!!cloudRestaurantId&&accountSession.mode==='active';
 const [requests,setRequests]=useState<QRRequest[]>([]);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [loaded,setLoaded]=useState(false);
 const epoch=useRef(0);
 const running=useRef(false);
 useEffect(()=>{epoch.current++;running.current=false;setRequests([]);setBusy(false);setMessage('');setLoaded(false);return()=>{epoch.current++;running.current=false;};},[ready,cloudRestaurantId,firebaseUser?.uid,accountSession.generation,role]);
 async function refresh(id?:string,status?:'handled'|'rejected'){
  if(!ready||!firebaseUser||running.current)return;
  if(id&&!window.confirm(status==='handled'?'Confirma que ya registraste los platos en la comanda.':'¿Rechazar esta solicitud?'))return;
  const stamp=epoch.current;running.current=true;setBusy(true);setMessage('');
  try{
   const deviceId=await getOrCreateDeviceId(),token=await firebaseUser.getIdToken();
   if(stamp!==epoch.current)return;
   const response=await fetch('/api/qr-menu/inbox',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:cloudRestaurantId,deviceId,generation:accountSession.generation,id,status}),signal:AbortSignal.timeout(20000)});
   const data=await response.json();if(!response.ok||!data.ok||!Array.isArray(data.requests))throw new Error(data.error||'No pudimos consultar las solicitudes.');
   if(stamp===epoch.current){setRequests(data.requests);setLoaded(true);}
  }catch(e){if(stamp===epoch.current)setMessage(e instanceof Error?e.message:'Error de conexión.');}
  finally{if(stamp===epoch.current){running.current=false;setBusy(false);}}
 }
 async function open(tableId:string){
  if(!ready||running.current)return;
  const stamp=epoch.current;running.current=true;setBusy(true);
  try{const order=await openOrGetTableOrder(tableId);if(stamp===epoch.current)onOpenOrder(order.id);}
  catch(e){if(stamp===epoch.current)setMessage(e instanceof Error?e.message:'No se pudo abrir la comanda.');}
  finally{if(stamp===epoch.current){running.current=false;setBusy(false);}}
 }
 if(!allowed)return null;
 const button='px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] text-xs font-semibold disabled:opacity-50';
 return <section className="rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-5 space-y-3">
  <div className="flex items-center justify-between gap-3"><h2 className="font-bold flex items-center gap-2"><QrCode className="w-5 h-5"/>Solicitudes de menú QR {loaded&&'('+requests.length+')'}</h2><button type="button" className={button} disabled={!ready||busy} onClick={()=>void refresh()}><RefreshCw className="inline w-3 h-3 mr-1"/>Actualizar</button></div>
  <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">Revisa los platos, registra la solicitud en la comanda y márcala como atendida. No se envía automáticamente a cocina.</p>
  {!ready&&<p className="text-xs">Conéctate para consultar solicitudes QR.</p>}
  {message&&<p role="status" className="text-xs">{message}</p>}
  {ready&&loaded&&!requests.length&&<p className="text-sm">No hay solicitudes pendientes.</p>}
  {ready&&requests.map(r=><article key={r.id} className="p-3 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] space-y-2"><div className="flex justify-between gap-2"><strong>{r.tableName}</strong><span className="text-xs">{new Date(r.createdAtMs).toLocaleTimeString('es-CO',{hour:'2-digit',minute:'2-digit'})}</span></div>{r.lines.map((l,i)=><div className="text-sm" key={i}><span>{l.quantity} × {l.productName} {l.variantName&&'· '+l.variantName}</span><p className="text-xs">{l.addons.map(a=>a.name).join(', ')} {l.notes&&'· '+l.notes}</p></div>)}<p className="text-sm font-semibold">Subtotal: {formatCOP(r.lines.reduce((n,l)=>n+l.quantity*(l.unitPrice+l.variantPrice+l.addons.reduce((s,a)=>s+a.extraPrice,0)),0))}</p><div className="flex flex-wrap gap-2"><button type="button" className={button+' bg-[#FFD768] text-[#1E1B18]'} disabled={busy} onClick={()=>void open(r.tableId)}>Abrir comanda</button><button type="button" className={button} disabled={busy} onClick={()=>void refresh(r.id,'handled')}>Marcar atendida</button><button type="button" className={button} disabled={busy} onClick={()=>void refresh(r.id,'rejected')}>Rechazar</button></div></article>)}
 </section>;
}
