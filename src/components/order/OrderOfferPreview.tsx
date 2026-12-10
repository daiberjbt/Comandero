import {useState,useRef,useEffect} from 'react';
import {Tag} from 'lucide-react';
import {useComandero} from '../../context/ComanderoContext';
import {getOrCreateDeviceId,getDb,promotionJournalKey} from '../../db/indexedDb';
import {canApplyPromotionAtCheckout,canRequestOrderOfferChange,quoteOrderMenuOffer,validateMenuOffer,type MenuOfferRecord,type OrderOfferQuote} from '../../utils/menuOffers';
import type {OrderRecord} from '../../types/models';
import {formatCOP} from '../../utils/currency';
export function OrderOfferPreview({order,disabled}:{order:OrderRecord;disabled:boolean}){
 const {restaurant,firebaseUser,cloudRestaurantId,accountSession,entitlement,products,isOnline,role,pendingEntityIds,conflicts,effectiveCloudSyncEnabled,syncStatus,changeOrderPromotion,recoverOrderPromotion}=useComandero();
 const [records,setRecords]=useState<MenuOfferRecord[]|null>(null),[quote,setQuote]=useState<OrderOfferQuote|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [pending,setPending]=useState(false);
 const [checkoutReady,setCheckoutReady]=useState(false);
 const epoch=useRef(0),running=useRef(false);
 useEffect(()=>{epoch.current++;running.current=false;setRecords(null);setQuote(null);setCheckoutReady(false);setBusy(false);setMessage('');return()=>{epoch.current++;};},[order.id,order.version,cloudRestaurantId,firebaseUser?.uid,accountSession.generation]);
 useEffect(()=>{let active=true;setPending(false);if(firebaseUser&&cloudRestaurantId)void getDb().then(db=>db.get('meta',promotionJournalKey(cloudRestaurantId,order.id))).then(row=>{if(active)setPending(!!row?.value);}).catch(()=>{if(active)setPending(true);});return()=>{active=false;};},[order.id,order.version,cloudRestaurantId,firebaseUser?.uid,busy]);
 const eligible=entitlement.verified&&entitlement.proConfigured&&!entitlement.proExpired&&!entitlement.clockTampered&&!entitlement.offlineExpired&&typeof entitlement.proExpiresAtMs==='number'&&entitlement.proExpiresAtMs>Date.now();
 const allowed=eligible&&isOnline&&!!firebaseUser&&!!cloudRestaurantId&&accountSession.mode==='active'&&['admin','cajero','mesero'].includes(role)&&!disabled&&!pendingEntityIds.has(order.id)&&order.paidAmount===0&&!order.payments.length&&!['paid','cancelled'].includes(order.status);
 const canChange=!pending&&allowed&&canRequestOrderOfferChange({order,restaurantId:cloudRestaurantId,online:isOnline,syncEnabled:effectiveCloudSyncEnabled,syncing:syncStatus==='syncing',sessionActive:accountSession.mode==='active',eligible,role,pendingEntityIds,conflicts});
 const candidates=(records??[]).flatMap(record=>{const q=quoteOrderMenuOffer({record,order,restaurantId:order.restaurantId,nowMs:Date.now(),proExpiresAtMs:entitlement.proExpiresAtMs,proVerified:eligible,availableProductIds:new Set(products.filter(p=>p.restaurantId===order.restaurantId&&p.available&&!p.deleted).map(p=>p.id))});return q?[q]:[];});
 async function request(offerId?:string){
  if(!allowed||!firebaseUser||running.current)return;
  const stamp=epoch.current;running.current=true;setBusy(true);setMessage('');setQuote(null);
  try{
   const deviceId=await getOrCreateDeviceId(),token=await firebaseUser.getIdToken();if(stamp!==epoch.current)return;
   const response=await fetch('/api/pro/menu-offers/'+(offerId?'quote':'available'),{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:cloudRestaurantId,deviceId,generation:accountSession.generation,orderId:order.id,offerId}),signal:AbortSignal.timeout(20000)});
   const data=await response.json();if(stamp!==epoch.current)return;if(!response.ok||!data.ok)throw new Error(data.error||'No se pudo consultar.');
   if(offerId){if(data.quote?.orderId!==order.id||data.quote.orderVersion!==order.version||data.quote.offerId!==offerId||!Number.isSafeInteger(data.quote.discountCop)||data.quote.discountCop<=0)throw new Error('La cuenta cambió. Actualiza y consulta nuevamente.');setQuote(data.quote);}
   else{if(!Array.isArray(data.records)||data.records.some((r:MenuOfferRecord)=>!validateMenuOffer(r?.offer)||!Number.isSafeInteger(r.revision)))throw new Error('Respuesta inválida.');setRecords(data.records);setCheckoutReady(data.checkoutReady===true);}
  }catch(e){if(stamp===epoch.current)setMessage(e instanceof Error?e.message:'Error consultando promociones.');}
  finally{if(stamp===epoch.current){running.current=false;setBusy(false);}}
 }
 async function change(operation:{kind:'apply';quote:OrderOfferQuote}|{kind:'remove';expectedVersion:number}){
  if(!canChange||running.current||(operation.kind==='apply'&&!checkoutReady))return;
  if(!window.confirm(operation.kind==='apply'?'¿Aplicar esta promoción a la cuenta?':'¿Retirar la promoción y recuperar el precio normal?'))return;
  const stamp=epoch.current;running.current=true;setBusy(true);setMessage('');
  try{await changeOrderPromotion(order.id,operation);if(stamp===epoch.current){setQuote(null);setRecords(null);setMessage('Operación confirmada.');}}
  catch(e){if(stamp===epoch.current)setMessage(e instanceof Error?e.message:'No se confirmó la operación.');}
  finally{if(stamp===epoch.current){running.current=false;setBusy(false);}}
 }
 async function recover(){
  if(running.current)return;
  const stamp=epoch.current;running.current=true;setBusy(true);setMessage('');
  try{const result=await recoverOrderPromotion(order.id);if(stamp===epoch.current){setPending(false);setMessage(result);}}
  catch(e){if(stamp===epoch.current)setMessage(e instanceof Error?e.message:'No se pudo recuperar.');}
  finally{if(stamp===epoch.current){running.current=false;setBusy(false);}}
 }
 if(pending)return <section className="rounded-xl border border-amber-500 p-2 space-y-2"><p className="text-xs font-semibold">Promoción pendiente de confirmar</p><p className="text-xs">Revisa la cuenta antes de cobrar o modificar productos.</p><button type="button" disabled={busy||!isOnline||(!effectiveCloudSyncEnabled&&restaurant.ownerId!==firebaseUser?.uid)||accountSession.mode!=='active'||!['admin','cajero'].includes(role)} onClick={()=>void recover()} className="rounded-lg border px-3 py-2 text-xs disabled:opacity-50">{busy?'Verificando…':'Recuperar cuenta'}</button>{message&&<p role="status" className="text-xs">{message}</p>}</section>;
 if(order.appliedMenuOffer)return <section className="space-y-2"><p className="text-xs text-emerald-700 dark:text-emerald-400">Promoción: {order.appliedMenuOffer.name} · −{formatCOP(order.appliedMenuOffer.discountCop)}</p>{canChange&&<button type="button" disabled={busy} onClick={()=>void change({kind:'remove',expectedVersion:order.version})} className="rounded-lg border px-3 py-2 text-xs">Retirar promoción</button>}{message&&<p role="status" className="text-xs">{message}</p>}</section>;
 if(!eligible||!['admin','cajero','mesero'].includes(role)||order.discount!==0||order.paidAmount!==0)return null;
 return <section className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-2 space-y-2"><button type="button" disabled={!allowed||busy} onClick={()=>void request()} className="flex items-center gap-2 font-semibold text-xs disabled:opacity-50"><Tag className="w-4 h-4 text-[#D99B16]"/>{busy?'Consultando…':'Consultar promociones · Pro'}</button>
 {!allowed&&<p className="text-[11px] opacity-75">Conecta y sincroniza la cuenta antes de consultar.</p>}
 {records&&allowed&&!candidates.length&&<p className="text-xs">No hay promociones aplicables a estos productos.</p>}
 {allowed&&candidates.map(q=><button key={q.offerId} type="button" disabled={busy} onClick={()=>void request(q.offerId)} className="w-full text-left rounded-lg border p-2 text-xs">{q.name} · ahorro estimado {formatCOP(q.discountCop)}</button>)}
 {allowed&&quote&&<div className="space-y-2"><p role="status" className="text-xs">Cotización confirmada: {quote.name}, ahorro {formatCOP(quote.discountCop)}. Aún no aplicado al pedido.</p>{!checkoutReady&&<p className="text-xs opacity-75">Vista previa: aplicación de promociones al cobro aún no habilitada.</p>}{checkoutReady&&canChange&&!canApplyPromotionAtCheckout(order)&&<p className="text-xs">Entrega el pedido y finaliza la comanda para aplicar la promoción al cobrar.</p>}{checkoutReady&&canChange&&canApplyPromotionAtCheckout(order)&&<button type="button" disabled={busy} onClick={()=>void change({kind:'apply',quote})} className="rounded-lg bg-[#FFD768] text-[#1C1917] px-3 py-2 text-xs font-semibold">Aplicar promoción</button>}</div>}
 {message&&<p role="status" className="text-xs">{message}</p>}</section>;
}
