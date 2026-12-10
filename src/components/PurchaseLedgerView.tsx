import {useEffect,useRef,useState} from 'react';
import {Download,Package,RefreshCw,Truck} from 'lucide-react';
import {useComandero} from '../context/ComanderoContext';
import {getOrCreateDeviceId,getDb} from '../db/indexedDb';
import {formatCOP} from '../utils/currency';
import {purchaseCategories,summarizePurchases,scopedLedgerId,monthlyPurchaseBackup,validateSupplier,validatePurchase,type LedgerState,type LedgerAction,type PurchaseCategory} from '../utils/purchaseLedger';

type PendingAction=LedgerAction|{kind:'restore';backup:unknown};
const localDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const field='w-full rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] p-3 text-sm';
const panel='rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-3';
const primary='rounded-xl bg-[#FFD768] text-[#1C1917] font-semibold text-sm px-4 py-3 disabled:opacity-50';
const secondary='rounded-xl border border-[#E7DFD1] dark:border-[#35302A] text-sm font-semibold px-3 py-2 disabled:opacity-50';
const moneyInput=(s:string)=>/^\d+$/.test(s)?Number(s):NaN;
export function PurchaseLedgerView(){
 const {role,restaurant,firebaseUser,cloudRestaurantId,accountSession,entitlement,isOnline,effectiveCloudSyncEnabled}=useComandero();
 const owner=!!firebaseUser&&restaurant.ownerId===firebaseUser.uid;
 const eligible=entitlement.verified&&entitlement.proConfigured&&!entitlement.proExpired&&!entitlement.clockTampered&&typeof entitlement.proExpiresAtMs==='number'&&entitlement.proExpiresAtMs>Date.now();
 const ready=role==='admin'&&!!firebaseUser&&!!cloudRestaurantId&&isOnline&&accountSession.mode==='active'&&Number.isSafeInteger(accountSession.generation)&&(eligible||owner);
 const writable=ready&&eligible&&effectiveCloudSyncEnabled;
 const [state,setState]=useState<LedgerState|null>(null),[readOnly,setReadOnly]=useState(true),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [form,setForm]=useState<'supplier'|'purchase'|'payment'|null>(null);
 const [supplierName,setSupplierName]=useState(''),[contact,setContact]=useState('');
 const [supplierId,setSupplierId]=useState(''),[description,setDescription]=useState(''),[category,setCategory]=useState<PurchaseCategory>('food'),[date,setDate]=useState(localDate),[amount,setAmount]=useState(''),[paid,setPaid]=useState('0'),[reference,setReference]=useState(''),[notes,setNotes]=useState(''),[purchaseId,setPurchaseId]=useState('');
 const [month,setMonth]=useState(()=>localDate().slice(0,7));
 const [allPending,setAllPending]=useState<number|null>(null);
 const [pending,setPending]=useState<PendingAction|null>(null);
 const epoch=useRef(0),running=useRef(false);
 const [recovered,setRecovered]=useState(false);
 const pendingKey='purchasePending::'+firebaseUser?.uid+'::'+cloudRestaurantId;
 // Recover only inside the currently authenticated account database.
 useEffect(()=>{
  let cancelled=false;setRecovered(false);
  if(role!=='admin'||!firebaseUser||!cloudRestaurantId)return;
  void (async()=>{try{const db=await getDb();const row=await db.get('meta',pendingKey);if(!cancelled){setPending((row?.value as PendingAction|undefined)??null);setRecovered(true);}}catch{if(!cancelled)setMessage('No se pudo recuperar el registro local. No se habilitarán nuevos guardados.');}})();
  return()=>{cancelled=true;};
 },[pendingKey,role,accountSession.generation]);
 useEffect(()=>{epoch.current++;running.current=false;setState(null);setAllPending(null);setReadOnly(true);setMessage('');setBusy(false);setPending(null);setForm(null);setSupplierName('');setContact('');setSupplierId('');setDescription('');setCategory('food');setDate(localDate());setAmount('');setPaid('0');setReference('');setNotes('');setPurchaseId('');return()=>{epoch.current++;running.current=false;};},[firebaseUser?.uid,cloudRestaurantId,accountSession.generation,role]);
 async function request(action?:PendingAction){
  if(!ready||!firebaseUser||running.current||(action&&(!writable||!recovered)))return;
  const stamp=epoch.current;running.current=true;setBusy(true);setMessage('');
  let journalDb:Awaited<ReturnType<typeof getDb>>|undefined;
  try{
   if(action){
    if(!recovered)return;
    journalDb=await getDb();if(stamp!==epoch.current)return;
    const tx=journalDb.transaction('meta','readwrite');const previous=await tx.store.get(pendingKey);
    if(previous?.value&&JSON.stringify(previous.value)!==JSON.stringify(action)){await tx.done;setPending(previous.value as PendingAction);throw new Error('Existe un guardado pendiente. Confírmalo primero.');}
    await tx.store.put({key:pendingKey,value:action});await tx.done;if(stamp!==epoch.current)return;setPending(action);
   }
   const clearOwnJournal=async()=>{
    if(!journalDb||!action)return;
    const tx=journalDb.transaction('meta','readwrite'),row=await tx.store.get(pendingKey);
    if(JSON.stringify(row?.value)===JSON.stringify(action))await tx.store.delete(pendingKey);
    await tx.done;
   };
   const deviceId=await getOrCreateDeviceId(),token=await firebaseUser.getIdToken();
   if(stamp!==epoch.current)return;
   const response=await fetch(action?.kind==='restore'?'/api/pro/purchases/restore':'/api/pro/purchases',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:cloudRestaurantId,deviceId,generation:accountSession.generation,action,month}),signal:AbortSignal.timeout(20000)});
   const data=await response.json();if(stamp!==epoch.current)return;
   if(!response.ok||!data.ok){if(response.status===400&&action&&journalDb){await clearOwnJournal();if(stamp===epoch.current)setPending(null);}if(response.status===403){setState(null);setReadOnly(true);}throw new Error(data.error||'No se pudo completar la solicitud.');}
   if(!Array.isArray(data.state?.suppliers)||!Array.isArray(data.state?.purchases)||!Array.isArray(data.state?.payments))throw new Error('Respuesta inválida.');
   if(!Number.isSafeInteger(data.allPendingCop)||data.allPendingCop<0)throw new Error('Saldo inválido.');
   setState(data.state);setAllPending(data.allPendingCop);setReadOnly(data.readOnly===true);
   if(action&&journalDb){await clearOwnJournal();if(stamp===epoch.current){setPending(null);setForm(null);setMessage('Registro guardado correctamente.');}}
  }catch(e){if(stamp===epoch.current)setMessage(e instanceof Error?e.message:'No se pudo confirmar la operación.');}
  finally{if(stamp===epoch.current){running.current=false;setBusy(false);}}
 }
 useEffect(()=>{if(ready)void request();},[ready,cloudRestaurantId,firebaseUser?.uid,accountSession.generation,role,month]);
 const canEdit=recovered&&writable&&!readOnly&&!!state&&!busy&&!pending;
 function open(next:'supplier'|'purchase'|'payment',id=''){
  if(!canEdit)return;
  setForm(next);setSupplierName('');setContact('');setSupplierId(state?.suppliers.find(s=>!s.archived)?.id||'');setDescription('');setCategory('food');setDate(localDate());setAmount('');setPaid('0');setReference('');setNotes('');setPurchaseId(id);setMessage('');
 }
 function submit(){
  if(!canEdit||!state)return;
  const id=crypto.randomUUID();
  if(form==='supplier'){
   const supplier=validateSupplier({id,name:supplierName,contact,archived:false});if(!supplier){setMessage('Escribe un nombre válido para el proveedor.');return;}void request({kind:'supplier',supplier});return;
  }
  if(form==='purchase'){
   const supplier=state.suppliers.find(s=>s.id===supplierId);
   const purchase=supplier&&/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(date)&&validatePurchase({id:scopedLedgerId(date.slice(0,7),id),supplierId,description,category,date,amountCop:moneyInput(amount),paidCop:moneyInput(paid),reference,notes},supplier);
   if(!purchase){setMessage('Verifica la fecha, el proveedor y los valores. El pago no puede superar el total.');return;}void request({kind:'purchase',purchase});return;
  }
  const p=state.purchases.find(p=>p.id===purchaseId),value=moneyInput(amount);
  if(!p||!Number.isSafeInteger(value)||value<=0||value>p.amountCop-p.paidCop||!date||date<p.date){setMessage('Ingresa un abono válido que no supere el saldo pendiente.');return;}
  void request({kind:'payment',payment:{id:scopedLedgerId(p.date.slice(0,7),id),purchaseId,amountCop:value,date,reference}});
 }
 async function restore(file:File){
  if(!canEdit||!owner||running.current)return;
  if(file.size>900000){setMessage('El respaldo supera el tamaño permitido.');return;}
  const stamp=epoch.current;
  try{
   const backup=JSON.parse(await file.text());
   if(stamp!==epoch.current)return;
   if(backup?.schemaVersion!==1||backup?.restaurantId!==cloudRestaurantId||!Array.isArray(backup?.purchases)){setMessage('El respaldo no corresponde a este restaurante.');return;}
   if(!window.confirm('¿Restaurar el respaldo? Se conservarán los registros existentes y se rechazarán los conflictos.'))return;
   await request({kind:'restore',backup});
  }catch{if(stamp===epoch.current)setMessage('No se pudo leer el respaldo.');}
 }
 async function download(onlyMonth=false){
  if(!state||!ready||!firebaseUser||running.current)return;
  const stamp=epoch.current;running.current=true;setBusy(true);
  try{
   let exportState=state;
   if(!onlyMonth){const deviceId=await getOrCreateDeviceId(),token=await firebaseUser.getIdToken();if(stamp!==epoch.current)return;const response=await fetch('/api/pro/purchases',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:cloudRestaurantId,deviceId,generation:accountSession.generation}),signal:AbortSignal.timeout(60000)});const data=await response.json();if(stamp!==epoch.current)return;if(!response.ok||!data.ok||!Array.isArray(data.state?.purchases))throw new Error(data.error||'No se pudo descargar el historial.');exportState=data.state;}
  const blob=new Blob([JSON.stringify(onlyMonth?monthlyPurchaseBackup(exportState,cloudRestaurantId!,month):{schemaVersion:1,restaurantId:cloudRestaurantId,exportedAt:new Date().toISOString(),...exportState})],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='comandero-compras-'+(onlyMonth?month:localDate())+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){if(stamp===epoch.current)setMessage(e instanceof Error?e.message:'No se pudo descargar.');}finally{if(stamp===epoch.current){running.current=false;setBusy(false);}}
 }
 if(role!=='admin')return null;
 const lastDay=month&&/^\d{4}-\d{2}$/.test(month)?new Date(Number(month.slice(0,4)),Number(month.slice(5)),0).getDate():0;
 const summary=state&&lastDay?summarizePurchases(state.purchases,month+'-01',month+'-'+String(lastDay).padStart(2,'0')):null;
 const purchases=state?.purchases.filter(p=>p.date.startsWith(month+'-')).sort((a,b)=>b.date.localeCompare(a.date))||[];
 return <section className={panel}>
  <div className="flex flex-wrap justify-between items-center gap-3"><div><h2 className="text-lg font-bold flex items-center gap-2"><Truck className="w-5 h-5"/>Compras y proveedores <span className="text-xs bg-[#FFD768] text-[#1C1917] px-2 py-1 rounded-full">PRO</span></h2><p className="text-xs mt-1 opacity-75">Controla lo que compras, lo que has pagado y lo que debes.</p></div>{ready&&<button className={secondary} disabled={busy||!!pending} onClick={()=>void request()}><RefreshCw className="inline w-4 h-4 mr-1"/>Actualizar</button>}</div>
  {!eligible&&<p className="text-sm">Necesitas Plan Pro vigente para registrar nuevas compras. El propietario puede descargar los datos existentes.</p>}
  {!ready&&<p className="text-sm">Conéctate y valida tu sesión para consultar este módulo. Los pedidos y la caja siguen funcionando sin conexión.</p>}
  {message&&<p role="status" className="text-sm rounded-xl bg-[#F3EDE2] dark:bg-[#292521] p-3">{message}</p>}
  {pending&&<div className="space-y-2"><p className="text-xs">No se confirmó el guardado. Reintenta la misma operación para evitar duplicados.</p><button className={primary} disabled={busy||!writable||!recovered} onClick={()=>void request(pending)}>Reintentar guardado</button></div>}
  {ready&&<label className="block text-xs font-semibold">Mes de compras<input type="month" className={field} disabled={busy||!!pending||!!form} value={month} onChange={e=>{if(/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)){setState(null);setMonth(e.target.value);}}}/></label>}
  {ready&&state&&<>
   <button type="button" className={secondary} onClick={()=>download(true)}>Descargar respaldo del mes seleccionado</button>
   <p className="text-xs opacity-75">Para historiales extensos, restaura respaldos mensuales por separado. El historial completo también puede descargarse para consulta.</p>
   {owner&&<label className="block text-sm font-semibold">Restaurar respaldo de compras<input type="file" accept=".json,application/json" className={field} disabled={!canEdit} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void restore(file);}}/><span className="text-xs font-normal opacity-75">Solo archivos de este restaurante. No se reemplaza el historial existente.</span></label>}
   {summary&&<div className="grid grid-cols-2 lg:grid-cols-4 gap-2">{[['Compras del mes',formatCOP(summary.totalCop)],['Pagado de estas compras',formatCOP(summary.paidCop)],['Deuda total con proveedores',allPending===null?'—':formatCOP(allPending)],['Compras del mes',String(summary.count)]].map(([label,value],i)=><div key={i} className="rounded-xl bg-[#F6F2EA] dark:bg-[#292521] p-3"><p className="text-xs opacity-80">{label}</p><p className="text-lg font-bold tabular-nums">{value}</p></div>)}</div>}
   <p className="text-xs opacity-75">Estos registros no descuentan dinero de caja automáticamente. Las compras no representan por sí solas el costo de los platos vendidos.</p>
   <div className="flex flex-wrap gap-2"><button className={primary} disabled={!canEdit||!state.suppliers.some(s=>!s.archived)} onClick={()=>open('purchase')}><Package className="inline w-4 h-4 mr-1"/>Registrar compra</button><button className={secondary} disabled={!canEdit} onClick={()=>open('supplier')}>Nuevo proveedor</button><button className={secondary} onClick={()=>download()}><Download className="inline w-4 h-4 mr-1"/>Descargar historial</button></div>
   {form&&<form className="space-y-3 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-3" onSubmit={e=>{e.preventDefault();submit();}}><h3 className="font-bold">{form==='supplier'?'Nuevo proveedor':form==='purchase'?'Registrar compra':'Registrar abono'}</h3>
   <fieldset disabled={!canEdit} className="space-y-3">
   {form==='supplier'?<><label className="block text-sm">Nombre<input className={field} required maxLength={100} value={supplierName} onChange={e=>setSupplierName(e.target.value)}/></label><label className="block text-sm">Contacto (opcional)<input className={field} maxLength={120} value={contact} onChange={e=>setContact(e.target.value)}/></label></>:<>
   {form==='purchase'&&<><label className="block text-sm">Proveedor<select className={field} required value={supplierId} onChange={e=>setSupplierId(e.target.value)}>{state.suppliers.filter(s=>!s.archived).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label className="block text-sm">¿Qué compraste?<input className={field} required maxLength={160} placeholder="Ej. Carne y verduras" value={description} onChange={e=>setDescription(e.target.value)}/></label><label className="block text-sm">Categoría<select className={field} value={category} onChange={e=>setCategory(e.target.value as PurchaseCategory)}>{Object.entries(purchaseCategories).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label></>}
   {form==='payment'&&<p className="text-sm">Saldo pendiente: {formatCOP((state.purchases.find(p=>p.id===purchaseId)?.amountCop||0)-(state.purchases.find(p=>p.id===purchaseId)?.paidCop||0))}</p>}
   <label className="block text-sm">Fecha<input className={field} required type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label className="block text-sm">{form==='payment'?'Valor del abono':'Valor total de la compra'} (COP)<input className={field} required inputMode="numeric" pattern="[0-9]+" maxLength={9} value={amount} onChange={e=>setAmount(e.target.value)}/></label>
   {form==='purchase'&&<label className="block text-sm">Valor pagado al comprar (COP)<input className={field} required inputMode="numeric" pattern="[0-9]+" maxLength={9} value={paid} onChange={e=>setPaid(e.target.value)}/><span className="text-xs opacity-75">Escribe 0 si quedó pendiente de pago.</span></label>}
   <label className="block text-sm">Referencia o factura (opcional)<input className={field} maxLength={80} value={reference} onChange={e=>setReference(e.target.value)}/></label>
   {form==='purchase'&&<label className="block text-sm">Observaciones (opcional)<textarea className={field} maxLength={200} value={notes} onChange={e=>setNotes(e.target.value)}/></label>}</>}
   <div className="flex gap-2"><button className={primary} type="submit">Guardar</button><button className={secondary} type="button" onClick={()=>setForm(null)}>Cancelar</button></div></fieldset></form>}
   <h3 className="font-bold">Historial de compras</h3>{!purchases.length&&<p className="text-sm opacity-75">No hay compras registradas en este mes.</p>}{purchases.map(p=><article key={p.id} className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-3 space-y-1"><div className="flex justify-between gap-2"><strong>{p.description}</strong><strong>{formatCOP(p.amountCop)}</strong></div><p className="text-xs opacity-75">{p.supplierName} · {p.date} · {purchaseCategories[p.category]}</p><p className="text-sm">{p.paidCop===p.amountCop?'Pagado':'Pendiente: '+formatCOP(p.amountCop-p.paidCop)}</p>{p.reference&&<p className="text-xs">Ref: {p.reference}</p>}{p.notes&&<p className="text-xs">{p.notes}</p>}{p.paidCop<p.amountCop&&<button className={secondary} disabled={!canEdit} onClick={()=>open('payment',p.id)}>Registrar abono</button>}</article>)}
   <h3 className="font-bold">Proveedores ({state.suppliers.length})</h3>{!state.suppliers.length&&<p className="text-sm">Agrega tu primer proveedor para comenzar.</p>}{state.suppliers.map(s=><div key={s.id} className="border-b border-[#E7DFD1] dark:border-[#35302A] py-2"><strong className="text-sm">{s.name}</strong><p className="text-xs opacity-75">{s.contact||'Sin contacto registrado'}</p></div>)}
  </>}
 </section>;
}
