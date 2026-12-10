// Purchase ledger domain. No mutation of cash, orders or existing catalog.
export type PurchaseCategory='food'|'drinks'|'supplies'|'other';
export type Supplier={id:string;name:string;contact:string;archived:boolean};
export type Purchase={id:string;supplierId:string;supplierName:string;description:string;category:PurchaseCategory;date:string;amountCop:number;paidCop:number;reference:string;notes:string};
export const purchaseCategories:Record<PurchaseCategory,string>={food:'Alimentos',drinks:'Bebidas',supplies:'Insumos',other:'Otros'};
const idPattern=/^[a-zA-Z0-9_-]{1,128}$/;
const text=(v:unknown,max:number)=>typeof v==='string'&&v.trim().length<=max?v.trim():null;
const money=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=500000000;
export function validPurchaseDate(v:unknown):v is string{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const d=new Date(v+'T12:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;
}
export function validateSupplier(raw:unknown):Supplier|null{
 if(!raw||typeof raw!=='object')return null;
 const x=raw as Record<string,unknown>,name=text(x.name,100),contact=text(x.contact,120);
 if(typeof x.id!=='string'||!idPattern.test(x.id)||!name||contact===null||typeof x.archived!=='boolean')return null;
 return {id:x.id,name,contact,archived:x.archived};
}
export function validatePurchase(raw:unknown,supplier:Supplier):Purchase|null{
 if(!raw||typeof raw!=='object'||supplier.archived)return null;
 const x=raw as Record<string,unknown>,description=text(x.description,160),reference=text(x.reference,80),notes=text(x.notes,200);
 if(typeof x.id!=='string'||!idPattern.test(x.id)||x.supplierId!==supplier.id||!description||reference===null||notes===null||typeof x.category!=='string'||!Object.hasOwn(purchaseCategories,x.category)||!validPurchaseDate(x.date)||!money(x.amountCop)||x.amountCop===0||!money(x.paidCop)||x.paidCop>x.amountCop)return null;
 return {id:x.id,supplierId:supplier.id,supplierName:supplier.name,description,category:x.category as PurchaseCategory,date:x.date,amountCop:x.amountCop,paidCop:x.paidCop,reference,notes};
}
export function summarizePurchases(records:readonly Purchase[],start:string,end:string){
 if(!validPurchaseDate(start)||!validPurchaseDate(end)||start>end)throw new Error('Selecciona un rango de fechas válido.');
 const unique=new Map<string,Purchase>();for(const p of records){if(unique.has(p.id))throw new Error('El registro contiene compras duplicadas.');unique.set(p.id,p);}
 const inRange=[...unique.values()].filter(p=>p.date>=start&&p.date<=end);
 const totalCop=inRange.reduce((n,p)=>n+p.amountCop,0),paidCop=inRange.reduce((n,p)=>n+p.paidCop,0);
 return {count:inRange.length,totalCop,paidCop,pendingCop:totalCop-paidCop,allPendingCop:[...unique.values()].reduce((n,p)=>n+p.amountCop-p.paidCop,0)};
}
// Purchases are procurement cash obligations, not cost of goods sold or profit.

export type PurchasePayment={id:string;purchaseId:string;amountCop:number;date:string;reference:string};
export type LedgerAction={kind:'supplier';supplier:Supplier}|{kind:'purchase';purchase:Purchase}|{kind:'payment';payment:PurchasePayment};
export type LedgerState={suppliers:Supplier[];purchases:Purchase[];payments:PurchasePayment[]};
export function applyLedgerAction(state:LedgerState,raw:unknown):{state:LedgerState;duplicate:boolean}|null{
 if(!raw||typeof raw!=='object')return null;
 const x=raw as Record<string,unknown>;
 if(x.kind==='supplier'){
  const supplier=validateSupplier(x.supplier);if(!supplier)return null;
  const old=state.suppliers.find(s=>s.id===supplier.id);
  if(old)return JSON.stringify(old)===JSON.stringify(supplier)?{state,duplicate:true}:null;
  if(state.suppliers.length>=200||state.suppliers.some(s=>s.name.toLocaleLowerCase('es')===supplier.name.toLocaleLowerCase('es')))return null;
  return {state:{...state,suppliers:[...state.suppliers,supplier]},duplicate:false};
 }
 if(x.kind==='purchase'){
  const input=x.purchase as Record<string,unknown>|null;
  const supplier=state.suppliers.find(s=>s.id===input?.supplierId);
  if(!supplier)return null;
  const purchase=validatePurchase(input,supplier);if(!purchase)return null;
  const old=state.purchases.find(p=>p.id===purchase.id);
  if(old){const initialPaid=old.paidCop-state.payments.filter(p=>p.purchaseId===old.id).reduce((sum,p)=>sum+p.amountCop,0);return JSON.stringify({...old,paidCop:initialPaid})===JSON.stringify(purchase)?{state,duplicate:true}:null;}
  if(state.purchases.filter(p=>p.date.slice(0,7)===purchase.date.slice(0,7)).length>=1000)return null;
  return {state:{...state,purchases:[...state.purchases,purchase]},duplicate:false};
 }
 if(x.kind==='payment'){
  if(!x.payment||typeof x.payment!=='object')return null;
  const p=x.payment as Record<string,unknown>,reference=text(p.reference,80);
  if(typeof p.id!=='string'||!idPattern.test(p.id)||typeof p.purchaseId!=='string'||!idPattern.test(p.purchaseId)||!money(p.amountCop)||p.amountCop===0||!validPurchaseDate(p.date)||reference===null)return null;
  const payment:PurchasePayment={id:p.id,purchaseId:p.purchaseId,amountCop:p.amountCop,date:p.date,reference};
  const old=state.payments.find(e=>e.id===payment.id);
  if(old)return JSON.stringify(old)===JSON.stringify(payment)?{state,duplicate:true}:null;
  const purchase=state.purchases.find(e=>e.id===payment.purchaseId);
  if(!purchase||payment.date<purchase.date||payment.amountCop>purchase.amountCop-purchase.paidCop||state.payments.filter(e=>e.purchaseId===purchase.id).length>=2000)return null;
  return {state:{...state,purchases:state.purchases.map(e=>e.id===purchase.id?{...e,paidCop:e.paidCop+payment.amountCop}:e),payments:[...state.payments,payment]},duplicate:false};
 }
 return null;
}

/** Validate exported snapshot and merge append-only history without replacing live records. */
export function mergePurchaseBackup(current:LedgerState,raw:unknown,restaurantId:string):LedgerState|null{
 if(!raw||typeof raw!=='object')return null;
 const x=raw as Record<string,unknown>;
 if(x.schemaVersion!==1||x.restaurantId!==restaurantId||!Array.isArray(x.suppliers)||!Array.isArray(x.purchases)||!Array.isArray(x.payments)||x.suppliers.length>200||x.purchases.length>1000||x.payments.length>2000)return null;
 let snapshot:LedgerState={suppliers:[],purchases:[],payments:[]};
 const apply=(action:unknown)=>{const next=applyLedgerAction(snapshot,action);if(!next||next.duplicate)return false;snapshot=next.state;return true;};
 for(const supplier of x.suppliers)if(!apply({kind:'supplier',supplier}))return null;
 const totals=new Map<string,number>();
 for(const p of x.payments){
  if(!p||typeof p!=='object'||typeof p.purchaseId!=='string'||!money(p.amountCop)||p.amountCop===0)return null;
  const total=(totals.get(p.purchaseId)||0)+p.amountCop;if(!money(total))return null;totals.set(p.purchaseId,total);
 }
 for(const p of x.purchases){
  if(!p||typeof p!=='object'||!money(p.paidCop))return null;
  const initial=p.paidCop-(totals.get(p.id)||0);
  if(initial<0||!apply({kind:'purchase',purchase:{...p,paidCop:initial}}))return null;
  if(snapshot.purchases.at(-1)?.supplierName!==p.supplierName)return null;
 }
 for(const payment of x.payments)if(!apply({kind:'payment',payment}))return null;
 let merged=current;
 const add=(action:unknown)=>{const next=applyLedgerAction(merged,action);if(!next)return false;merged=next.state;return true;};
 for(const supplier of snapshot.suppliers)if(!add({kind:'supplier',supplier}))return null;
 for(const p of snapshot.purchases)if(!add({kind:'purchase',purchase:{...p,paidCop:p.paidCop-(totals.get(p.id)||0)}}))return null;
 for(const payment of snapshot.payments)if(!add({kind:'payment',payment}))return null;
 return merged;
}

export function partitionPurchaseLedger(state:LedgerState):Map<string,{purchases:Purchase[];payments:PurchasePayment[]}>{
 const months=new Map<string,{purchases:Purchase[];payments:PurchasePayment[]}>();
 const ids=new Map<string,string>();
 for(const p of state.purchases){
  if(!validPurchaseDate(p.date)||ids.has(p.id))throw new Error('Historial inválido.');
  const month=p.date.slice(0,7);ids.set(p.id,month);
  if(!months.has(month))months.set(month,{purchases:[],payments:[]});
  months.get(month)!.purchases.push(p);
 }
 for(const p of state.payments){const month=ids.get(p.purchaseId);if(!month)throw new Error('Abono sin compra.');months.get(month)!.payments.push(p);}
 return months;
}
export function monthlyPurchaseBackup(state:LedgerState,restaurantId:string,month:string){
 const group=partitionPurchaseLedger(state).get(month)??{purchases:[],payments:[]};
 return {schemaVersion:1,restaurantId,suppliers:state.suppliers,...group};
}

/** New IDs encode the purchase month; payments use the purchase month, not the payment date. */
export function scopedLedgerId(month:string,uuid:string):string{
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(uuid))throw new Error('Identificador inválido.');
 return 'm'+month+'_'+uuid;
}
export function ledgerIdMonth(id:unknown):string|null{
 if(typeof id!=='string')return null;
 return /^m(\d{4}-(?:0[1-9]|1[0-2]))_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.exec(id)?.[1]??null;
}
export function hasConsistentLedgerIds(state:LedgerState):boolean{
 const months=new Map(state.purchases.map(p=>[p.id,p.date.slice(0,7)]));
 return state.purchases.every(p=>!ledgerIdMonth(p.id)||ledgerIdMonth(p.id)===months.get(p.id))&&state.payments.every(p=>!ledgerIdMonth(p.id)||ledgerIdMonth(p.id)===months.get(p.purchaseId));
}
