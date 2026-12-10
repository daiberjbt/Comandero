import {useEffect,useMemo,useRef,useState} from 'react';
import {Wallet,RefreshCw,Download,Plus} from 'lucide-react';
import {useComandero} from '../context/ComanderoContext';
import {getDb,getOrCreateDeviceId} from '../db/indexedDb';
import {reservePurchaseOperation,clearPurchaseOperation,recoverPurchaseOperation,type PurchaseJournalDb} from '../db/purchaseJournal';
import {expenseCategories,validateExpense,mergeExpenseBackup,summarizeOperatingResult,type ExpenseEntry,type ExpenseAction,type ExpenseCategory} from '../utils/expenseLedger';
import {scopedLedgerId} from '../utils/purchaseLedger';
import {formatCOP} from '../utils/currency';
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const field='w-full rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] p-3 text-sm';
const panel='rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-3';
const primary='rounded-xl bg-[#FFD768] text-[#1C1917] font-semibold text-sm px-4 py-3 disabled:opacity-50';
const secondary='rounded-xl border border-[#E7DFD1] dark:border-[#35302A] text-sm font-semibold px-3 py-2 disabled:opacity-50';
type Pending={month:string;action:ExpenseAction};
export function ExpenseLedgerView(){
 const {firebaseUser,cloudRestaurantId,accountSession,role,restaurant,entitlement,isOnline,effectiveCloudSyncEnabled}=useComandero();
 const owner=!!firebaseUser&&restaurant.ownerId===firebaseUser.uid;
 const eligible=entitlement.verified&&entitlement.proConfigured&&!entitlement.proExpired&&!entitlement.clockTampered&&typeof entitlement.proExpiresAtMs==='number'&&entitlement.proExpiresAtMs>Date.now();
 const ready=role==='admin'&&!!firebaseUser&&!!cloudRestaurantId&&isOnline&&accountSession.mode==='active'&&Number.isSafeInteger(accountSession.generation)&&(eligible||owner);
 return <ExpensePanel key={JSON.stringify([firebaseUser?.uid,cloudRestaurantId,accountSession.generation,role,ready,eligible])} ready={ready} writable={ready&&eligible&&effectiveCloudSyncEnabled} owner={owner} eligible={eligible}/>;
}
function ExpensePanel({ready,writable,owner,eligible}:{ready:boolean;writable:boolean;owner:boolean;eligible:boolean}){
 const {firebaseUser,cloudRestaurantId,accountSession,orders,cashSessions,restaurant}=useComandero();
 const [month,setMonth]=useState(()=>today().slice(0,7)),[entries,setEntries]=useState<ExpenseEntry[]|null>(null),[readOnly,setReadOnly]=useState(true),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [pending,setPending]=useState<Pending|null>(null),[recovered,setRecovered]=useState(false),[form,setForm]=useState(false);
 const [date,setDate]=useState(today),[category,setCategory]=useState<ExpenseCategory>('rent'),[description,setDescription]=useState(''),[amount,setAmount]=useState(''),[reference,setReference]=useState(''),[notes,setNotes]=useState('');
 const [cost,setCost]=useState(''),[confirmed,setConfirmed]=useState(false),[adjustments,setAdjustments]=useState('');
 const epoch=useRef(0),running=useRef(false);
 const key='expensePending::'+firebaseUser?.uid+'::'+cloudRestaurantId;
 useEffect(()=>{const stamp=++epoch.current;
  if(ready)void(async()=>{try{const db=await getDb();const value=await recoverPurchaseOperation(db as unknown as PurchaseJournalDb,key);if(epoch.current===stamp){setPending(value as Pending|null);setRecovered(true);}}catch{if(epoch.current===stamp)setMessage('No se pudo recuperar el registro local.');}})();
  return()=>{epoch.current++;running.current=false;};
 },[key,ready]);
 async function request(operation?:Pending){
  if(!ready||!firebaseUser||running.current||(operation&&(!writable||!recovered)))return;
  const stamp=epoch.current;running.current=true;setBusy(true);setMessage('');
  const target=operation?.month??month;
  let db:PurchaseJournalDb|undefined;
  try{
   if(operation){db=await getDb() as unknown as PurchaseJournalDb;if(stamp!==epoch.current)return;const reserved=await reservePurchaseOperation(db,key,operation);if(stamp!==epoch.current)return;if(!reserved.ok){setPending(reserved.pending as Pending);throw new Error('Confirma primero el gasto pendiente.');}setPending(operation);}
   const deviceId=await getOrCreateDeviceId(),token=await firebaseUser.getIdToken();if(stamp!==epoch.current)return;
   const response=await fetch(operation?.action.kind==='restore'?'/api/pro/expenses/restore':'/api/pro/expenses',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:cloudRestaurantId,deviceId,generation:accountSession.generation,month:target,action:operation?.action}),signal:AbortSignal.timeout(20000)});
   const data=await response.json();if(stamp!==epoch.current)return;
   if(!response.ok||!data.ok){if(response.status===400&&operation&&db){await clearPurchaseOperation(db,key,operation);if(stamp===epoch.current)setPending(null);}if(response.status===403){setEntries(null);setReadOnly(true);}throw new Error(data.error||'No se pudo completar la solicitud.');}
   if(!Array.isArray(data.entries)||data.entries.some((e:ExpenseEntry)=>!validateExpense(e)||e.date.slice(0,7)!==target))throw new Error('Respuesta inválida.');
   setEntries(data.entries);setReadOnly(data.readOnly===true);setConfirmed(false);if(target!==month){setMonth(target);setCost('');setAdjustments('');setConfirmed(false);}
   if(operation&&db){await clearPurchaseOperation(db,key,operation);if(stamp===epoch.current){setPending(null);setForm(false);setMessage('Registro confirmado.');}}
  }catch(e){if(stamp===epoch.current)setMessage(e instanceof Error?e.message:'No se confirmó la operación.');}
  finally{if(stamp===epoch.current){running.current=false;setBusy(false);}}
 }
 useEffect(()=>{if(ready)void request();},[month,ready]);
 const canEdit=writable&&recovered&&!readOnly&&entries!==null&&!busy&&!pending;
 const summary=useMemo(()=>{if(!entries)return null;try{return summarizeOperatingResult({restaurantId:restaurant.id,month,orders,cashSessions,expenses:entries,costOfGoodsSoldCop:/^\d+$/.test(cost)&&Number(cost)<=500000000?Number(cost):null,historyConfirmed:confirmed&&/^-?\d+$/.test(adjustments)&&Math.abs(Number(adjustments))<=500000000,netSalesAdjustmentCop:/^-?\d+$/.test(adjustments)&&Math.abs(Number(adjustments))<=500000000?Number(adjustments):0});}catch{return null;}},[restaurant.id,month,orders,cashSessions,entries,cost,confirmed,adjustments]);
 function submit(){
  if(!canEdit)return;
  if(!date.startsWith(month+'-')){setMessage('Selecciona una fecha del mes consultado.');return;}
  const expense=validateExpense({id:scopedLedgerId(month,crypto.randomUUID()),date,category,description,amountCop:/^\d+$/.test(amount)?Number(amount):NaN,reference,notes});
  if(!expense){setMessage('Revisa la descripción, fecha y valor.');return;}
  void request({month,action:{kind:'expense',expense}});
 }
 async function restoreMonth(file:File){
  if(!canEdit||!owner||!entries)return;
  if(file.size>900000){setMessage('El archivo supera 900 KB.');return;}
  const stamp=epoch.current;
  try{
   const backup=JSON.parse(await file.text());if(stamp!==epoch.current||running.current)return;
   if(!mergeExpenseBackup(entries,backup,cloudRestaurantId,month)){setMessage('El respaldo no corresponde al mes o restaurante, o contiene conflictos.');return;}
   if(window.confirm('¿Restaurar los gastos faltantes? Los registros existentes no se modificarán.'))await request({month,action:{kind:'restore',backup}});
  }catch{if(stamp===epoch.current)setMessage('No se pudo leer el respaldo.');}
 }
 function exportMonth(){
  if(!ready||!entries||busy)return;
  const blob=new Blob([JSON.stringify({schemaVersion:1,restaurantId:cloudRestaurantId,month,entries})],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='comandero-gastos-'+month+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 return <section className={panel}>
  <div className="flex flex-wrap justify-between items-center gap-2"><div><h2 className="font-bold text-lg flex items-center gap-2"><Wallet className="w-5 h-5"/>Gastos y rentabilidad <span className="text-xs bg-[#FFD768] text-[#1C1917] rounded-full px-2 py-1">PRO</span></h2><p className="text-xs opacity-75 mt-1">Conoce cuánto cuesta operar tu restaurante.</p></div>{ready&&<button className={secondary} disabled={busy||!!pending} onClick={()=>void request()}><RefreshCw className="inline w-4 h-4 mr-1"/>Actualizar</button>}</div>
  {!eligible&&<p className="text-sm">Necesitas Plan Pro vigente para registrar gastos. El propietario conserva acceso de consulta y exportación.</p>}
  {!ready&&<p className="text-sm">Conéctate y valida tu sesión. Los pedidos y la caja siguen disponibles sin conexión.</p>}
  {message&&<p role="status" className="rounded-xl bg-[#F3EDE2] dark:bg-[#292521] p-3 text-sm">{message}</p>}
  {pending&&<div className="space-y-2"><p className="text-xs">Existe un gasto pendiente de confirmar del mes {pending.month}.</p><button className={primary} disabled={busy||!writable||!recovered} onClick={()=>void request(pending)}>Reintentar guardado</button></div>}
  {ready&&<label className="block text-sm font-semibold">Mes de consulta<input type="month" className={field} value={month} disabled={busy||!!pending||form} onChange={e=>{if(/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)){setEntries(null);setMonth(e.target.value);setCost('');setAdjustments('');setConfirmed(false);}}}/></label>}
  {ready&&entries&&<>
   {summary?<div className="grid grid-cols-2 gap-2">{[['Ventas netas disponibles',formatCOP(summary.netSalesCop)],['Gastos operativos',formatCOP(summary.recordedExpensesCop)],['Salidas de caja (separadas)',formatCOP(summary.cashOutflowsCop)],['Resultado operativo estimado',summary.operatingResultCop===null?'Sin calcular':formatCOP(summary.operatingResultCop)]].map(([label,value])=><div key={label} className="rounded-xl bg-[#F6F2EA] dark:bg-[#292521] p-3"><p className="text-xs opacity-80">{label}</p><p className="font-bold text-lg tabular-nums">{value}</p></div>)}</div>:<p className="text-sm">No se pueden calcular los indicadores con los datos disponibles.</p>}
   <p className="text-xs opacity-75">Las ventas disponibles son los pedidos pagados cargados en este dispositivo, sin impuestos ni propinas. Las salidas de caja no se suman automáticamente a los gastos. Las compras de inventario no equivalen al costo de lo vendido.</p>
   {eligible&&<div className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-3 space-y-2"><h3 className="font-semibold">Estimar rentabilidad</h3><label className="block text-sm">Costo de los alimentos e insumos efectivamente vendidos (COP)<input className={field} inputMode="numeric" maxLength={9} value={cost} onChange={e=>{setCost(e.target.value);setConfirmed(false);}} placeholder="Ej. 1500000"/></label><label className="block text-sm">Ajustes netos de ventas (COP)<input className={field} inputMode="text" maxLength={10} value={adjustments} onChange={e=>{setAdjustments(e.target.value);setConfirmed(false);}} placeholder="0 si no hubo ajustes"/></label><p className="text-xs opacity-75">Incluye devoluciones y descuentos posteriores con signo negativo, correcciones de ingresos con signo positivo, sin impuestos ni propinas. No se consultan ajustes automáticamente para evitar lecturas adicionales por pedido.</p><label className="flex gap-2 text-xs items-start"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Confirmo que revisé el historial completo de ventas, devoluciones, ajustes y gastos del período.</label><p className="text-xs opacity-75">Si faltan ventas o gastos, la estimación no será representativa. No constituye utilidad neta contable. El costo ingresado es una simulación y no se guarda.</p>{summary?.marginPct!=null&&<p className="font-semibold text-sm">Margen operativo estimado: {summary.marginPct.toFixed(1)} %</p>}</div>}
   <div className="flex flex-wrap gap-2"><button className={primary} disabled={!canEdit} onClick={()=>{setForm(true);setDate(month===today().slice(0,7)?today():month+'-01');setDescription('');setAmount('');setReference('');setNotes('');}}><Plus className="inline w-4 h-4 mr-1"/>Registrar gasto</button><button className={secondary} disabled={busy} onClick={exportMonth}><Download className="inline w-4 h-4 mr-1"/>Exportar mes</button></div>
   {form&&<form className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-3 space-y-2" onSubmit={e=>{e.preventDefault();submit();}}><fieldset disabled={!canEdit} className="space-y-2"><label className="block text-sm">Categoría<select className={field} value={category} onChange={e=>setCategory(e.target.value as ExpenseCategory)}>{Object.entries(expenseCategories).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label><label className="block text-sm">¿En qué gastaste?<input className={field} required maxLength={160} value={description} onChange={e=>setDescription(e.target.value)}/></label><label className="block text-sm">Fecha<input className={field} required type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label className="block text-sm">Valor (COP)<input className={field} required inputMode="numeric" pattern="[0-9]+" maxLength={9} value={amount} onChange={e=>setAmount(e.target.value)}/></label><label className="block text-sm">Referencia (opcional)<input className={field} maxLength={80} value={reference} onChange={e=>setReference(e.target.value)}/></label><label className="block text-sm">Observaciones (opcional)<textarea className={field} maxLength={200} value={notes} onChange={e=>setNotes(e.target.value)}/></label><div className="flex gap-2"><button className={primary} type="submit">Guardar</button><button className={secondary} type="button" onClick={()=>setForm(false)}>Cancelar</button></div></fieldset></form>}
   {owner&&<label className="block text-sm font-semibold">Restaurar respaldo del mes<input type="file" accept=".json,application/json" className={field} disabled={!canEdit||form} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void restoreMonth(file);}}/><span className="text-xs font-normal opacity-75">Solo registros faltantes del mismo restaurante y mes. No se modifican gastos existentes.</span></label>}
   <h3 className="font-bold">Gastos registrados</h3>{!entries.length&&<p className="text-sm opacity-75">Todavía no hay gastos en este mes.</p>}
   {[...entries].sort((a,b)=>b.date.localeCompare(a.date)).map(e=><article key={e.id} className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-3 space-y-1"><div className="flex justify-between gap-2"><strong>{e.description}</strong><strong>{formatCOP(e.amountCop)}</strong></div><p className="text-xs opacity-75">{e.date} · {expenseCategories[e.category]}{e.voided?' · Anulado':''}</p>{e.reference&&<p className="text-xs">Ref: {e.reference}</p>}{e.notes&&<p className="text-xs">{e.notes}</p>}{owner&&!e.voided&&<button className={secondary} disabled={!canEdit||form} onClick={()=>{if(window.confirm('¿Anular este gasto? Se conservará el registro, pero no se incluirá en los totales.'))void request({month,action:{kind:'void',id:e.id}});}}>Anular</button>}</article>)}
  </>}
 </section>;
}
