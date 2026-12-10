// Financial reporting is separate from cash reconciliation. All values in integer COP.
import {validPurchaseDate,ledgerIdMonth} from './purchaseLedger';
import type {OrderRecord,CashSession} from '../types/models';
export const expenseCategories={rent:'Arriendo',utilities:'Servicios públicos',payroll:'Nómina',maintenance:'Mantenimiento',transport:'Transporte',marketing:'Publicidad',fees:'Comisiones y servicios',other:'Otros'} as const;
export type ExpenseCategory=keyof typeof expenseCategories;
export type Expense={id:string;date:string;category:ExpenseCategory;description:string;amountCop:number;reference:string;notes:string};
export type ExpenseEntry=Expense&{voided?:true};
export type ExpenseAction={kind:'expense';expense:Expense}|{kind:'void';id:string}|{kind:'restore';backup:unknown};
const money=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=500000000;
const text=(v:unknown,max:number)=>typeof v==='string'&&v.trim().length<=max?v.trim():null;
export function validateExpense(raw:unknown):Expense|null{
 if(!raw||typeof raw!=='object')return null;
 const x=raw as Record<string,unknown>,description=text(x.description,160),reference=text(x.reference,80),notes=text(x.notes,200);
 if(typeof x.id!=='string'||!validPurchaseDate(x.date)||ledgerIdMonth(x.id)!==x.date.slice(0,7)||typeof x.category!=='string'||!Object.hasOwn(expenseCategories,x.category)||!description||reference===null||notes===null||!money(x.amountCop)||x.amountCop===0)return null;
 return {id:x.id,date:x.date,category:x.category as ExpenseCategory,description,amountCop:x.amountCop,reference,notes};
}
export function applyExpenseAction(entries:readonly ExpenseEntry[],raw:unknown,month:string):{entries:ExpenseEntry[];duplicate:boolean}|null{
 if(!raw||typeof raw!=='object'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return null;
 const x=raw as Record<string,unknown>;
 if(x.kind==='expense'){
  const entry=validateExpense(x.expense);if(!entry||entry.date.slice(0,7)!==month)return null;
  const old=entries.find(e=>e.id===entry.id);
  if(old){const {voided,...original}=old;return JSON.stringify(original)===JSON.stringify(entry)?{entries:[...entries],duplicate:true}:null;}
  if(entries.length>=1000)return null;
  return {entries:[...entries,entry],duplicate:false};
 }
 if(x.kind==='void'&&typeof x.id==='string'&&ledgerIdMonth(x.id)===month){
  const old=entries.find(e=>e.id===x.id);if(!old)return null;
  if(old.voided)return {entries:[...entries],duplicate:true};
  return {entries:entries.map(e=>e.id===x.id?{...e,voided:true}:e),duplicate:false};
 }
 return null;
}
const bogotaDay=(ts:number)=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ts));
export function summarizeOperatingResult(input:{restaurantId:string;month:string;orders:readonly Pick<OrderRecord,'id'|'restaurantId'|'status'|'closedAtMs'|'total'|'tax'|'tip'>[];cashSessions:readonly Pick<CashSession,'id'|'restaurantId'|'movements'>[];expenses:readonly ExpenseEntry[];costOfGoodsSoldCop:number|null;historyConfirmed:boolean;netSalesAdjustmentCop?:number}){
 const {restaurantId,month,orders,cashSessions,expenses,costOfGoodsSoldCop,historyConfirmed,netSalesAdjustmentCop=0}=input;
 if(!Number.isSafeInteger(netSalesAdjustmentCop)||Math.abs(netSalesAdjustmentCop)>500000000)throw new Error('Ajuste de ventas inválido.');
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||costOfGoodsSoldCop!==null&&!money(costOfGoodsSoldCop))throw new Error('Datos del período inválidos.');
 const seen=new Set<string>(),movements=new Set<string>(),expenseIds=new Set<string>();
 let netSalesCop=0,recordedExpensesCop=0,cashOutflowsCop=0,paidOrders=0;
 for(const o of orders){
  if(o.restaurantId!==restaurantId||o.status!=='paid'||!Number.isFinite(o.closedAtMs)||!bogotaDay(o.closedAtMs!).startsWith(month+'-'))continue;
  if(seen.has(o.id))throw new Error('Pedido duplicado.');seen.add(o.id);
  if(![o.total,o.tax,o.tip].every(money)||o.tax+o.tip>o.total)throw new Error('Totales de venta inconsistentes.');
  netSalesCop+=o.total-o.tax-o.tip;paidOrders++;
 }
 for(const e of expenses){
  if(!validateExpense(e)||e.date.slice(0,7)!==month||expenseIds.has(e.id))throw new Error('Gasto inválido o duplicado.');
  expenseIds.add(e.id);if(!e.voided)recordedExpensesCop+=e.amountCop;
 }
 // Cash withdrawals are shown separately, not added automatically to expenses.
 for(const s of cashSessions){if(s.restaurantId!==restaurantId)continue;for(const m of s.movements){
  if(m.type!=='expense'||!Number.isFinite(m.createdAtMs)||!bogotaDay(m.createdAtMs).startsWith(month+'-'))continue;
  if(movements.has(m.id))throw new Error('Movimiento duplicado.');movements.add(m.id);
  if(!money(m.amount))throw new Error('Movimiento inválido.');cashOutflowsCop+=m.amount;
 }}
 const adjustedNetSalesCop=netSalesCop+netSalesAdjustmentCop;
 const operatingResultCop=historyConfirmed&&costOfGoodsSoldCop!==null?adjustedNetSalesCop-costOfGoodsSoldCop-recordedExpensesCop:null;
 return {netSalesCop,adjustedNetSalesCop,recordedExpensesCop,cashOutflowsCop,paidOrders,operatingResultCop,marginPct:operatingResultCop!==null&&adjustedNetSalesCop>0?100*operatingResultCop/adjustedNetSalesCop:null};
}

/** Restore only missing entries. Existing records, including their cancellation state, are immutable. */
export function mergeExpenseBackup(current:readonly ExpenseEntry[],raw:unknown,restaurantId:string,month:string):{entries:ExpenseEntry[];duplicate:boolean}|null{
 if(!raw||typeof raw!=='object')return null;
 const x=raw as Record<string,unknown>;
 if(x.schemaVersion!==1||x.restaurantId!==restaurantId||x.month!==month||!Array.isArray(x.entries)||x.entries.length>1000)return null;
 const merged=new Map(current.map(e=>[e.id,e])),seen=new Set<string>();
 for(const rawEntry of x.entries){
  const entry=validateExpense(rawEntry);
  if(!entry||entry.date.slice(0,7)!==month||seen.has(entry.id)||(rawEntry.voided!==undefined&&rawEntry.voided!==true))return null;
  seen.add(entry.id);
  const candidate:ExpenseEntry={...entry,...(rawEntry.voided?{voided:true as const}:{})};
  const old=merged.get(entry.id);
  if(old){
   const {voided:oldVoid,...original}=old;
   if(JSON.stringify(original)!==JSON.stringify(entry))return null;
   // A stale export may not undo a cancellation. An imported cancellation may not void a live entry.
   if(candidate.voided&&!oldVoid)return null;
  }else merged.set(entry.id,candidate);
 }
 if(merged.size>1000)return null;
 return {entries:[...merged.values()],duplicate:merged.size===current.length};
}
