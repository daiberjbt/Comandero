// Restaurant offers, distinct from platform subscription promotions.
// Quotes only: no modification of orders, catalog prices, taxes, or historical sales.
import type {OrderItem} from '../types/models';
import {validPurchaseDate} from './purchaseLedger';
export type OfferBenefit={kind:'percent';basisPoints:number}|{kind:'fixed';amountCop:number}|{kind:'combo';priceCop:number};
export type MenuOffer={id:string;name:string;enabled:boolean;startDate:string;endDate:string;weekdays:number[];startMinute:number;endMinute:number;requirements:{productId:string;quantity:number}[];benefit:OfferBenefit};
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
const integer=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
export function validateMenuOffer(raw:unknown):MenuOffer|null{
 if(!raw||typeof raw!=='object')return null;
 const x=raw as Record<string,unknown>;
 if(!id(x.id)||typeof x.name!=='string'||!x.name.trim()||x.name.trim().length>100||typeof x.enabled!=='boolean'||!validPurchaseDate(x.startDate)||!validPurchaseDate(x.endDate)||x.startDate>x.endDate||!integer(x.startMinute,0,1439)||!integer(x.endMinute,1,1440)||x.startMinute>=x.endMinute||!Array.isArray(x.weekdays)||x.weekdays.length<1||x.weekdays.length>7||x.weekdays.some(d=>!integer(d,0,6))||new Set(x.weekdays).size!==x.weekdays.length||!Array.isArray(x.requirements)||x.requirements.length<1||x.requirements.length>20)return null;
 const seen=new Set<string>(),requirements:MenuOffer['requirements']=[];
 for(const r of x.requirements){if(!r||!id(r.productId)||!integer(r.quantity,1,20)||seen.has(r.productId))return null;seen.add(r.productId);requirements.push({productId:r.productId,quantity:r.quantity});}
 const b=x.benefit as Record<string,unknown>|null;
 let benefit:OfferBenefit;
 if(b?.kind==='percent'&&integer(b.basisPoints,1,10000))benefit={kind:'percent',basisPoints:b.basisPoints};
 else if(b?.kind==='fixed'&&integer(b.amountCop,1,500000000))benefit={kind:'fixed',amountCop:b.amountCop};
 else if(b?.kind==='combo'&&integer(b.priceCop,1,500000000)&&requirements.reduce((s,r)=>s+r.quantity,0)>=2)benefit={kind:'combo',priceCop:b.priceCop};
 else return null;
 return {id:x.id,name:x.name.trim(),enabled:x.enabled,startDate:x.startDate,endDate:x.endDate,weekdays:[...x.weekdays].sort((a,b)=>a-b),startMinute:x.startMinute,endMinute:x.endMinute,requirements:requirements.sort((a,b)=>a.productId.localeCompare(b.productId)),benefit};
}
const clock=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function isMenuOfferActive(offer:MenuOffer,nowMs:number,proExpiresAtMs:number|null,proVerified:boolean){
 if(!proVerified||!Number.isSafeInteger(nowMs)||!Number.isSafeInteger(proExpiresAtMs)||proExpiresAtMs!<=nowMs||!offer.enabled)return false;
 const parts=Object.fromEntries(clock.formatToParts(new Date(nowMs)).map(p=>[p.type,p.value]));
 const date=parts.year+'-'+parts.month+'-'+parts.day,minute=Number(parts.hour)*60+Number(parts.minute),weekday=new Date(date+'T12:00:00Z').getUTCDay();
 return date>=offer.startDate&&date<=offer.endDate&&offer.weekdays.includes(weekday)&&minute>=offer.startMinute&&minute<offer.endMinute;
}
export type OfferQuote={offerId:string;name:string;discountCop:number;matchedBaseCop:number;groups:number};
// One offer only, cheapest eligible base units first. Extras and variants are not discounted.
// Existing discounts and partial payments make an order ineligible; cancelled lines never count.
export function quoteMenuOffer(input:{offer:MenuOffer;items:readonly OrderItem[];nowMs:number;proExpiresAtMs:number|null;proVerified:boolean;existingDiscountCop:number;paidAmountCop:number}):OfferQuote|null{
 const {items,nowMs,proExpiresAtMs,proVerified,existingDiscountCop,paidAmountCop}=input;
 const offer=validateMenuOffer(input.offer);
 if(!offer||!isMenuOfferActive(offer,nowMs,proExpiresAtMs,proVerified)||existingDiscountCop!==0||paidAmountCop!==0||items.length>1000)return null;
 const byProduct=new Map<string,{price:number;qty:number}[]>(),seen=new Set<string>();
 for(const item of items){
  if(item.kitchenStatus==='cancelled')continue;
  if(!id(item.itemId)||seen.has(item.itemId)||!id(item.productId)||!integer(item.unitPrice,0,500000000)||!integer(item.quantity,1,1000))return null;
  seen.add(item.itemId);
  const rows=byProduct.get(item.productId)??[];rows.push({price:item.unitPrice,qty:item.quantity});byProduct.set(item.productId,rows);
 }
 const groups=Math.min(1000,...offer.requirements.map(r=>Math.floor((byProduct.get(r.productId)??[]).reduce((s,i)=>s+i.qty,0)/r.quantity)));
 if(groups<1)return null;
 let matchedBaseCop=0;
 for(const r of offer.requirements){
  let remaining=groups*r.quantity;
  for(const line of (byProduct.get(r.productId)??[]).sort((a,b)=>a.price-b.price)){
   const used=Math.min(remaining,line.qty);matchedBaseCop+=used*line.price;remaining-=used;if(!remaining)break;
  }
 }
 if(!Number.isSafeInteger(matchedBaseCop)||matchedBaseCop<=0||matchedBaseCop>500000000)return null;
 const b=offer.benefit;
 const discountCop=b.kind==='percent'?Math.floor(matchedBaseCop*b.basisPoints/10000):b.kind==='fixed'?Math.min(matchedBaseCop,b.amountCop*groups):Math.max(0,matchedBaseCop-b.priceCop*groups);
 if(!discountCop)return null;
 return {offerId:offer.id,name:offer.name,discountCop,matchedBaseCop,groups};
}

export type MenuOfferRecord={offer:MenuOffer;revision:number};
export type MenuOfferAction={kind:'save';offer:MenuOffer;expectedRevision:number};
/** Optimistic revisions prevent lost updates; exact retries do not create a new revision. */
export function applyMenuOfferAction(records:readonly MenuOfferRecord[],raw:unknown):{records:MenuOfferRecord[];duplicate:boolean}|null{
 if(!raw||typeof raw!=='object')return null;
 const x=raw as Record<string,unknown>,offer=validateMenuOffer(x.offer);
 if(x.kind!=='save'||!offer||!integer(x.expectedRevision,0,1000000))return null;
 const old=records.find(r=>r.offer.id===offer.id);
 if(old&&old.revision===x.expectedRevision+1&&JSON.stringify(old.offer)===JSON.stringify(offer))return {records:[...records],duplicate:true};
 if((old?.revision??0)!==x.expectedRevision||(!old&&records.length>=100)||x.expectedRevision>=1000000)return null;
 const next={offer,revision:x.expectedRevision+1};
 return {records:old?records.map(r=>r.offer.id===offer.id?next:r):[...records,next],duplicate:false};
}

/** Bound a quote to a specific unpaid order version; the server must recompute before commit. */
export type OrderOfferQuote=OfferQuote&{orderId:string;orderVersion:number;offerRevision:number};
export function quoteOrderMenuOffer(input:{record:MenuOfferRecord;order:import('../types/models').OrderRecord;restaurantId:string;nowMs:number;proExpiresAtMs:number|null;proVerified:boolean;availableProductIds:ReadonlySet<string>}):OrderOfferQuote|null{
 const {record,order,restaurantId,nowMs,proExpiresAtMs,proVerified,availableProductIds}=input;
 if(!id(restaurantId)||order.restaurantId!==restaurantId||!id(order.id)||!integer(order.version,1,Number.MAX_SAFE_INTEGER)||!['open','pending','preparing','ready','delivered'].includes(order.status)||!Array.isArray(order.payments)||order.payments.length!==0||!integer(record.revision,1,1000000))return null;
 const offer=validateMenuOffer(record.offer);
 if(!offer||offer.requirements.some(r=>!availableProductIds.has(r.productId)))return null;
 const quote=quoteMenuOffer({offer,items:order.items,nowMs,proExpiresAtMs,proVerified,existingDiscountCop:order.discount,paidAmountCop:order.paidAmount});
 return quote?{...quote,orderId:order.id,orderVersion:order.version,offerRevision:record.revision}:null;
}
export function sameOrderOfferQuote(expected:OrderOfferQuote,actual:OrderOfferQuote|null):boolean{
 return !!actual&&expected.orderId===actual.orderId&&expected.orderVersion===actual.orderVersion&&expected.offerId===actual.offerId&&expected.offerRevision===actual.offerRevision&&expected.discountCop===actual.discountCop&&expected.matchedBaseCop===actual.matchedBaseCop&&expected.groups===actual.groups&&expected.name===actual.name;
}

/** Freeze the exact financial basket when an offer is accepted. Kitchen progress and notes
 * are not financial changes. No re-evaluation of historical offer schedules. */
export type AppliedMenuOffer={offerId:string;offerRevision:number;name:string;discountCop:number;appliedAtMs:number;basketKey:string};
export function offerBasketKey(items:readonly OrderItem[]):string|null{
 const seen=new Set<string>(),rows:unknown[][]=[];
 for(const i of items){
  if(i.kitchenStatus==='cancelled')continue;
  if(!id(i.itemId)||seen.has(i.itemId)||!id(i.productId)||!integer(i.quantity,1,200)||!integer(i.unitPrice,0,500000000)||!integer(i.variantPrice,0,500000000)||!Array.isArray(i.addons))return null;
  seen.add(i.itemId);
  const addons=i.addons.map(a=>[a.id,a.extraPrice] as const);
  if(addons.some(([key,price])=>!id(key)||!integer(price,0,500000000)))return null;
  addons.sort((a,b)=>a[0].localeCompare(b[0])||a[1]-b[1]);
  rows.push([i.itemId,i.productId,i.quantity,i.unitPrice,i.variantPrice,addons]);
 }
 rows.sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 return JSON.stringify(rows);
}
export function freezeMenuOffer(quote:OrderOfferQuote,items:readonly OrderItem[],nowMs:number):AppliedMenuOffer|null{
 const basketKey=offerBasketKey(items);
 if(!basketKey||basketKey.length>50000||!integer(quote.discountCop,1,500000000)||!integer(nowMs,1,8640000000000000))return null;
 return {offerId:quote.offerId,offerRevision:quote.offerRevision,name:quote.name,discountCop:quote.discountCop,appliedAtMs:nowMs,basketKey};
}
/** Explicit removal must precede financial edits. Ordinary orders remain unrestricted. */
export function canKeepAppliedMenuOffer(applied:AppliedMenuOffer|undefined,items:readonly OrderItem[],discountCop:number):boolean{
 return !applied||(applied.discountCop===discountCop&&offerBasketKey(items)===applied.basketKey);
}

/** Fail closed on malformed remote promotion metadata instead of silently treating it as manual. */
export function parseAppliedMenuOffer(raw:unknown):AppliedMenuOffer{
 if(!raw||typeof raw!=='object')throw new Error('Promoción guardada inválida.');
 const x=raw as Record<string,unknown>;
 if(!id(x.offerId)||!integer(x.offerRevision,1,1000000)||typeof x.name!=='string'||!x.name.trim()||x.name.length>100||!integer(x.discountCop,1,500000000)||!integer(x.appliedAtMs,1,8640000000000000)||typeof x.basketKey!=='string'||!x.basketKey.length||x.basketKey.length>50000)throw new Error('Promoción guardada inválida.');
 return {offerId:x.offerId,offerRevision:x.offerRevision,name:x.name,discountCop:x.discountCop,appliedAtMs:x.appliedAtMs,basketKey:x.basketKey};
}

/** Client preflight is advisory; server version and Firestore CAS remain authoritative.
 * Include failed operations and unresolved conflicts, not just pending successful retries. */
export function canRequestOrderOfferChange(input:{order:import('../types/models').OrderRecord;restaurantId:string;online:boolean;syncEnabled:boolean;syncing:boolean;sessionActive:boolean;eligible:boolean;role:string;pendingEntityIds:ReadonlySet<string>;conflicts:readonly {entityId:string;entityType:string}[]}):boolean{
 const {order}=input;
 return input.online&&input.syncEnabled&&!input.syncing&&input.sessionActive&&input.eligible&&['admin','cajero'].includes(input.role)&&order.restaurantId===input.restaurantId&&order.paidAmount===0&&order.payments.length===0&&!['paid','cancelled'].includes(order.status)&&!input.pendingEntityIds.has(order.id)&&(!order.tableId||!input.pendingEntityIds.has(order.tableId))&&!input.conflicts.some(c=>c.entityId===order.id||(order.tableId&&c.entityId===order.tableId));
}

/** Reconcile only an authoritative next-version response to the unchanged local order.
 * Never synthesize a new cloud write or resurrect a prior snapshot. */
export function reconcileOrderOfferResponse(order:import('../types/models').OrderRecord,expectedVersion:number,raw:unknown):import('../types/models').OrderRecord|null{
 if(!raw||typeof raw!=='object'||![expectedVersion,expectedVersion+1].includes(order.version)||order.paidAmount!==0||order.payments.length||['paid','cancelled'].includes(order.status))return null;
 const x=raw as Record<string,unknown>,totals=x.totals as Record<string,unknown>|undefined;
 if(x.ok!==true||x.version!==expectedVersion+1||!totals)return null;
 const {subtotal,discount,ivaTax,incTax,tax,tip,total}=totals;
 if(!integer(subtotal,0,500000000)||subtotal!==order.subtotal||!integer(discount,0,subtotal)||!integer(ivaTax,0,subtotal)||!integer(incTax,0,subtotal)||!integer(tax,0,subtotal)||tax!==ivaTax+incTax||!integer(tip,0,100000000)||tip!==order.tip||!integer(total,1,600000000)||total!==subtotal-discount+tax+tip)return null;
 // A listener can receive the same commit before the HTTP response. Accept only
 // exact authoritative financial values and canonical metadata, never a newer order.
 if(order.version===expectedVersion+1){
  if(order.discount!==discount||order.tax!==tax||order.ivaTax!==ivaTax||order.incTax!==incTax||order.total!==total)return null;
  if(x.appliedMenuOffer===null)return order.appliedMenuOffer===undefined&&discount===0?order:null;
  try{
   const applied=parseAppliedMenuOffer(x.appliedMenuOffer);
   return order.appliedMenuOffer&&JSON.stringify(parseAppliedMenuOffer(order.appliedMenuOffer))===JSON.stringify(applied)&&canKeepAppliedMenuOffer(applied,order.items,discount)?order:null;
  }catch{return null;}
 }
 let appliedMenuOffer:AppliedMenuOffer|undefined;
 if(x.appliedMenuOffer===null){if(!order.appliedMenuOffer||discount!==0)return null;}
 else{
  if(order.appliedMenuOffer||order.discount!==0)return null;
  try{appliedMenuOffer=parseAppliedMenuOffer(x.appliedMenuOffer);}catch{return null;}
  if(!canKeepAppliedMenuOffer(appliedMenuOffer,order.items,discount))return null;
 }
 return {...order,subtotal,discount,ivaTax,incTax,tax,tip,total,version:expectedVersion+1,appliedMenuOffer,updatedAtMs:Date.now()};
}

// Recovery must fence the original expected version before releasing a pending journal.
// A read alone cannot prove that an in-flight request will not commit afterwards.
export type PromotionRecoveryOutcome='applied'|'removed'|'superseded'|'fenced';
export function classifyPromotionRecovery(order:import('../types/models').OrderRecord,expectedVersion:number,operation:{kind:'apply';quote:OrderOfferQuote}|{kind:'remove';expectedVersion:number}):PromotionRecoveryOutcome|null{
 if(!integer(expectedVersion,1,Number.MAX_SAFE_INTEGER-1)||!integer(order.version,1,Number.MAX_SAFE_INTEGER)||order.version<expectedVersion)return null;
 if(order.version===expectedVersion)return 'fenced';
 if(order.version===expectedVersion+1){
  if(operation.kind==='apply'){
   const a=order.appliedMenuOffer,q=operation.quote;
   if(a&&q&&a.offerId===q.offerId&&a.offerRevision===q.offerRevision&&a.discountCop===q.discountCop&&a.name===q.name&&canKeepAppliedMenuOffer(a,order.items,order.discount))return 'applied';
  }else if(!order.appliedMenuOffer&&order.discount===0)return 'removed';
 }
 return 'superseded';
}

/** Apply at checkout, after kitchen completion, to avoid freezing a live comanda. */
export function canApplyPromotionAtCheckout(order:Pick<import('../types/models').OrderRecord,'status'|'items'|'orderType'>):boolean{
 if(!Array.isArray(order.items)||!order.items.some(i=>i.kitchenStatus!=='cancelled'))return false;
 if(order.orderType==='direct'&&order.status==='open')return order.items.every(i=>i.kitchenStatus==='draft'||i.kitchenStatus==='cancelled');
 return order.status==='delivered'&&!order.items.some(i=>i.kitchenStatus==='draft');
}

/** Preserve canonical financial totals of an accepted promotion; only tip can change. */
export function promotionalPaymentTotals(order:import('../types/models').OrderRecord,tip:number){
 if(!order.appliedMenuOffer||!canKeepAppliedMenuOffer(order.appliedMenuOffer,order.items,order.discount)||!integer(tip,0,100000000)||!integer(order.subtotal,0,500000000)||!integer(order.discount,1,order.subtotal)||!integer(order.tax,0,order.subtotal)||!integer(order.ivaTax,0,order.tax)||!integer(order.incTax,0,order.tax)||order.ivaTax+order.incTax!==order.tax||order.total!==order.subtotal-order.discount+order.tax+order.tip)throw new Error('Los valores de la promoción no coinciden con la cuenta.');
 return {subtotal:order.subtotal,discount:order.discount,ivaTax:order.ivaTax,incTax:order.incTax,tax:order.tax,tip,total:order.subtotal-order.discount+order.tax+tip};
}

/** Validate coupled checkout documents before ANY transaction writes. */
export function promotionalCheckoutConflict(input:{orderId:string;localTableId?:string;remoteTableId?:string;cashSessionId?:string;cashExists:boolean;cashOpen:boolean;releaseTableId?:string;tableExists:boolean;tableOrderId?:string}):string{
 if(input.cashSessionId&&(!input.cashExists||!input.cashOpen))return 'La caja asociada no existe o ya está cerrada.';
 if(input.remoteTableId!==input.localTableId)return 'El pedido fue transferido a otra mesa.';
 if(input.releaseTableId&&(!input.tableExists||input.releaseTableId!==input.localTableId||input.tableOrderId!==input.orderId))return 'La mesa cambió o ya no existe.';
 return '';
}
