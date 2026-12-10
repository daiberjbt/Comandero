import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {calculateOrderTotals} from '../src/utils/currency.ts';
import {applyMenuOfferAction,validateMenuOffer,quoteOrderMenuOffer,sameOrderOfferQuote,freezeMenuOffer,canKeepAppliedMenuOffer,classifyPromotionRecovery,canApplyPromotionAtCheckout,type OrderOfferQuote,type MenuOfferRecord} from '../src/utils/menuOffers.ts';
import {CommercialUnavailable} from './commercialRepository.ts';
import type {OrderRecord,CashSession,TableNode,PaymentMethodConfig} from '../src/types/models';
import {planPromotionalSettlement,type SettlementInput} from './promotionalSettlement';
type Field={stringValue?:string;integerValue?:string;booleanValue?:boolean;doubleValue?:number;arrayValue?:{values?:Field[]};mapValue?:{fields?:Record<string,Field>};nullValue?:null;timestampValue?:string};
type Doc={name:string;updateTime:string;fields?:Record<string,Field>};
function fieldValue(f:Field):unknown{
 if(typeof f.timestampValue==='string')return Date.parse(f.timestampValue);
 if(typeof f.stringValue==='string')return f.stringValue;
 if(typeof f.booleanValue==='boolean')return f.booleanValue;
 if(f.integerValue!==undefined)return Number(f.integerValue);
 if(f.doubleValue!==undefined)return f.doubleValue;
 if(f.arrayValue)return (f.arrayValue.values??[]).map(fieldValue);
 if(f.mapValue)return unpack(f.mapValue.fields);
 return null;
}
const unpack=(fields:Record<string,Field>={})=>Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,fieldValue(v)]));
function pack(v:unknown):Field{
 if(typeof v==='string')return {stringValue:v};
 if(typeof v==='boolean')return {booleanValue:v};
 if(typeof v==='number'&&Number.isFinite(v))return Number.isSafeInteger(v)?{integerValue:String(v)}:{doubleValue:v};
 if(Array.isArray(v))return {arrayValue:{values:v.map(pack)}};
 if(v&&typeof v==='object')return {mapValue:{fields:Object.fromEntries(Object.entries(v).filter(([,x])=>x!==undefined).map(([k,x])=>[k,pack(x)]))}};
 throw new CommercialUnavailable();
}
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);

export function createMenuOfferRepository(project:string,database:string,token:()=>Promise<string>,request:typeof fetch=fetch){
 if(!/^[a-z][a-z0-9-]+$/.test(project)||! /^(\(default\)|[a-zA-Z0-9_-]+)$/.test(database))throw new Error('Invalid Firestore destination');
 const root='projects/'+project+'/databases/'+database+'/documents',url='https://firestore.googleapis.com/v1/'+root;
 const call=async(path:string,init:RequestInit={})=>{try{return await request(url+path,{...init,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json'}});}catch{throw new CommercialUnavailable();}};
 const read=async(path:string):Promise<Doc|null>=>{const response=await call('/'+path);if(response.status===404)return null;if(!response.ok)throw new CommercialUnavailable();const doc=await response.json() as Doc;if(doc.name!==root+'/'+path||!doc.updateTime)throw new CommercialUnavailable();return doc;};
 const path=(r:string)=>{if(!/^[a-zA-Z0-9_-]{1,128}$/.test(r))throw new Error('Invalid restaurant');return '_proMenuOffers/'+r;};
 const decode=(doc:Doc|null):MenuOfferRecord[]=>{
  if(!doc)return [];
  try{
   const value=JSON.parse(doc.fields?.payload?.stringValue??'null');
   if(value?.schemaVersion!==1||!Array.isArray(value.records)||value.records.length>100)throw new Error();
   const seen=new Set<string>();
   return value.records.map((r:MenuOfferRecord)=>{const offer=validateMenuOffer(r?.offer);if(!offer||seen.has(offer.id)||!Number.isSafeInteger(r.revision)||r.revision<1||r.revision>1000000)throw new Error();seen.add(offer.id);return {offer,revision:r.revision};});
  }catch{throw new CommercialUnavailable();}
 };
 return {
  async list(r:string){return decode(await read(path(r)));},

  // Trusted server only. Identity comes from verified authentication, never the request body.
  async acquireCheckoutClaim(input:Omit<PromotionalCheckoutClaim,'createdAtMs'|'deviceId'|'generation'|'authTimeSec'>,session:{deviceId:string;generation:number;authTimeSec:number}){
   const {restaurantId:r,orderId,uid,cashSessionId}=input;
   if(![r,orderId,uid,cashSessionId,input.attemptId,session.deviceId].every(validId)||!Number.isSafeInteger(input.orderVersion)||input.orderVersion<1||!Number.isSafeInteger(session.generation)||session.generation<1||!Number.isSafeInteger(session.authTimeSec)||session.authTimeSec<1)return {status:'invalid' as const};
   const p='_proCheckoutClaims/'+r+'/orders/'+orderId;
   const cashLockPath='_proCheckoutClaims/'+r+'/cashLocks/'+cashSessionId;
   const auditPath='_proCheckoutRecoveryAudit/'+r+'/orders/'+orderId+'/attempts/'+input.attemptId;
   const accountPath='_platformCommercialV2/config/restaurants/acct_'+uid;
   const billingPath='_platformCommercialV2/config/restaurants/'+r;
   for(let i=0;i<3;i++){
    const [old,orderDoc,cash,billing,member,account,cashLock,audit]=await Promise.all([
     read(p),read('restaurants/'+r+'/orders/'+orderId),read('restaurants/'+r+'/cashSessions/'+cashSessionId),read(billingPath),read('restaurants/'+r+'/members/'+uid),read(accountPath),read(cashLockPath),read(auditPath)]);
    if(audit)return {status:'conflict' as const};
    const now=Date.now(),expiry=Number(billing?.fields?.proExpiresAtMs?.integerValue);
    if(!billing||billing.fields?.proRevoked?.booleanValue!==false||!Number.isSafeInteger(expiry)||expiry<=now)return {status:'expired' as const};
    if(!account||!member||member.fields?.status?.stringValue!=='active'||!['admin','cajero'].includes(member.fields?.role?.stringValue??'')||billing.fields?.authorizedDevices?.mapValue?.fields?.[session.deviceId]?.stringValue!==uid)return {status:'forbidden' as const};
    let active:any;
    try{active=JSON.parse(account.fields?.payload?.stringValue??'null')?.accountSession;}catch{throw new CommercialUnavailable();}
    if(!active||active.uid!==uid||active.restaurantId!==r||active.deviceId!==session.deviceId||active.generation!==session.generation||active.authTimeSec!==session.authTimeSec||!Number.isSafeInteger(active.expiresAtMs)||active.expiresAtMs<=now)return {status:'forbidden' as const};
    if(!orderDoc||!cash||cash.fields?.status?.stringValue!=='open'||cash.fields?.restaurantId?.stringValue!==r||cash.fields?.id?.stringValue!==cashSessionId)return {status:'invalid' as const};
    const order=unpack(orderDoc.fields) as unknown as OrderRecord;
    if(order.tableId!==undefined&&!validId(order.tableId))return {status:'invalid' as const};
    const table=order.tableId?await read('restaurants/'+r+'/tables/'+order.tableId):null;
    if(order.tableId&&(!table||table.fields?.currentOrderId?.stringValue!==orderId||table.fields?.restaurantId?.stringValue!==r||table.fields?.id?.stringValue!==order.tableId||table.fields?.deleted?.booleanValue!==false))return {status:'invalid' as const};
    const existing=old?unpack(old.fields) as unknown as PromotionalCheckoutClaim:null;
    if(existing&&(!Number.isSafeInteger(existing.createdAtMs)||existing.createdAtMs<0))throw new CommercialUnavailable();
    const plan=planPromotionalCheckoutClaim(existing,{...input,deviceId:session.deviceId,generation:session.generation,authTimeSec:session.authTimeSec},order,now);
    if(plan.status!=='acquire'&&plan.status!=='same')return {status:plan.status};
    // Verify even on retry; never return a stale authorization after a concurrent change.
    const checks=[...new Map([orderDoc,cash,billing,member,account,...(table?[table]:[])].map(d=>[d.name,d])).values()];
    const writes:Record<string,unknown>[] = [...checks.map(d=>({verify:d.name,currentDocument:{updateTime:d.updateTime}})),{verify:root+'/'+auditPath,currentDocument:{exists:false}}];
    const lockOrders=cashLock?unpack(cashLock.fields).orderIds:[];
    if(!Array.isArray(lockOrders)||lockOrders.length>100||!lockOrders.every(validId)||new Set(lockOrders).size!==lockOrders.length)throw new CommercialUnavailable();
    if(old){
     if(!cashLock||!lockOrders.includes(orderId))throw new CommercialUnavailable();
     writes.push({verify:old.name,currentDocument:{updateTime:old.updateTime}},{verify:cashLock.name,currentDocument:{updateTime:cashLock.updateTime}});
    }else{
     if(lockOrders.includes(orderId)||lockOrders.length>=100)return {status:'conflict' as const};
     writes.push({update:{name:root+'/'+p,fields:Object.fromEntries(Object.entries(plan.claim).map(([k,v])=>[k,pack(v)]))},currentDocument:{exists:false}},
     {update:{name:root+'/'+cashLockPath,fields:{orderIds:pack([...lockOrders,orderId])}},currentDocument:cashLock?{updateTime:cashLock.updateTime}:{exists:false}});
    }
    if(Math.min(expiry,active.expiresAtMs)<=Date.now())return {status:'expired' as const};
    const response=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
    if(response.ok)return {status:'ok' as const,claim:plan.claim};
    const err=await response.json().catch(()=>({}));
    if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status))throw new CommercialUnavailable();
   }
   return {status:'conflict' as const};
  },

  // Server-only settlement. An immutable receipt distinguishes a lost HTTP response
  // from a failed commit and is created atomically with the financial writes.
  async settleCheckoutClaim(input:Omit<PromotionalCheckoutClaim,'createdAtMs'|'deviceId'|'generation'|'authTimeSec'>,session:{deviceId:string;generation:number;authTimeSec:number},payment:SettlementInput,recovery?:{moneyReceived:true;reason:string}){
   const {restaurantId:r,orderId,uid,cashSessionId,attemptId,orderVersion}=input;
   if(![r,orderId,uid,cashSessionId,attemptId,session.deviceId].every(validId)||![orderVersion,session.generation,session.authTimeSec].every(v=>Number.isSafeInteger(v)&&v>0)||!payment||!Number.isSafeInteger(payment.tip)||!Array.isArray(payment.payments)||payment.payments.length<1||payment.payments.length>20)return {status:'invalid' as const};
   if(payment.payments.some(p=>!p||!validId(p.paymentId)||!validId(p.methodId)||!Number.isSafeInteger(p.amount)||!Number.isSafeInteger(p.receivedAmount)))return {status:'invalid' as const};
   if(recovery&&(recovery.moneyReceived!==true||typeof recovery.reason!=='string'||recovery.reason.trim().length<10||recovery.reason.trim().length>500))return {status:'invalid' as const};
   const digest=createHash('sha256').update(JSON.stringify({tip:payment.tip,payments:payment.payments.map(p=>({paymentId:p.paymentId,methodId:p.methodId,amount:p.amount,receivedAmount:p.receivedAmount}))})).digest('hex');
   const claimPath='_proCheckoutClaims/'+r+'/orders/'+orderId,receiptPath='_proCheckoutReceipts/'+r+'/orders/'+orderId,cashLockPath='_proCheckoutClaims/'+r+'/cashLocks/'+cashSessionId;
   for(let i=0;i<3;i++){
    const [claimDoc,receipt,orderDoc,cashDoc,billing,member,account,config,cashLock]=await Promise.all([read(claimPath),read(receiptPath),read('restaurants/'+r+'/orders/'+orderId),read('restaurants/'+r+'/cashSessions/'+cashSessionId),read('_platformCommercialV2/config/restaurants/'+r),read('restaurants/'+r+'/members/'+uid),read('_platformCommercialV2/config/restaurants/acct_'+uid),read('restaurants/'+r),read(cashLockPath)]);
    const now=Date.now(),expiry=Number(billing?.fields?.proExpiresAtMs?.integerValue);
    if(!billing||(!recovery&&(billing.fields?.proRevoked?.booleanValue!==false||!Number.isSafeInteger(expiry)||expiry<=now)))return {status:'expired' as const};
    if(!account||!member||member.fields?.status?.stringValue!=='active'||!['admin','cajero'].includes(member.fields?.role?.stringValue??'')||(recovery?(config?.fields?.ownerId?.stringValue!==uid||member.fields?.role?.stringValue!=='admin'):billing.fields?.authorizedDevices?.mapValue?.fields?.[session.deviceId]?.stringValue!==uid))return {status:'forbidden' as const};
    let active:any;try{active=JSON.parse(account.fields?.payload?.stringValue??'null')?.accountSession;}catch{throw new CommercialUnavailable();}
    if(!active||active.uid!==uid||active.restaurantId!==r||active.deviceId!==session.deviceId||active.generation!==session.generation||active.authTimeSec!==session.authTimeSec||!Number.isSafeInteger(active.expiresAtMs)||active.expiresAtMs<=now)return {status:'forbidden' as const};
    const identity={restaurantId:r,orderId,uid,cashSessionId,attemptId,orderVersion,deviceId:session.deviceId,generation:session.generation,authTimeSec:session.authTimeSec};
    const matches=(doc:Doc)=>{const v=unpack(doc.fields);return Object.entries(identity).every(([k,x])=>recovery&&['uid','deviceId','generation','authTimeSec'].includes(k)?true:v[k]===x);};
    if(receipt){
     const saved=unpack(receipt.fields);
     return matches(receipt)&&saved.digest===digest&&(recovery?saved.recoveredBy===uid&&saved.recoveryReason===recovery.reason.trim():saved.recoveredBy===undefined)?{status:'ok' as const,duplicate:true,receipt:saved}:{status:'conflict' as const};
    }
    if(!claimDoc||!matches(claimDoc)||!orderDoc||!cashDoc||!config||!cashLock)return {status:'conflict' as const};
    const lockOrders=unpack(cashLock.fields).orderIds;
    if(!Array.isArray(lockOrders)||!lockOrders.every(validId)||new Set(lockOrders).size!==lockOrders.length||!lockOrders.includes(orderId))throw new CommercialUnavailable();
    const remaining=lockOrders.filter(x=>x!==orderId);
    const order=unpack(orderDoc.fields) as unknown as OrderRecord,cash=unpack(cashDoc.fields) as unknown as CashSession;
    if(order.tableId!==undefined&&!validId(order.tableId))return {status:'invalid' as const};
    const tableDoc=order.tableId?await read('restaurants/'+r+'/tables/'+order.tableId):null;
    const table=tableDoc?unpack(tableDoc.fields) as unknown as TableNode:null;
    const methods=unpack(config.fields).paymentMethods as PaymentMethodConfig[];
    const originalClaim=unpack(claimDoc.fields) as unknown as PromotionalCheckoutClaim;
    const plan=planPromotionalSettlement(recovery?{...originalClaim,uid}:originalClaim,order,cash,table,methods,payment,now);
    if(!plan)return {status:'invalid' as const};
    const patch=(doc:Doc,data:Record<string,unknown>,removed:string[]=[])=>({update:{name:doc.name,fields:Object.fromEntries(Object.entries(data).map(([k,v])=>[k,pack(v)]))},updateMask:{fieldPaths:[...Object.keys(data),...removed]},updateTransforms:[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}],currentDocument:{updateTime:doc.updateTime}});
    const result={...identity,...(recovery?{uid:originalClaim.uid,deviceId:originalClaim.deviceId,generation:originalClaim.generation,authTimeSec:originalClaim.authTimeSec,recoveredBy:uid,recoveryDeviceId:session.deviceId,recoveryGeneration:session.generation,recoveryAuthTimeSec:session.authTimeSec,recoveryReason:recovery.reason.trim(),recoveryOutcome:'received_payment_reconciled'}:{}),digest,settledAtMs:now,paidAmount:plan.order.paidAmount,settledVersion:plan.order.version,paymentIds:payment.payments.map(p=>p.paymentId)};
    const writes:Record<string,unknown>[]=[...[...new Map([billing,member,account,config].map(d=>[d.name,d])).values()].map(d=>({verify:d.name,currentDocument:{updateTime:d.updateTime}})),
     patch(orderDoc,{status:plan.order.status,tip:plan.order.tip,total:plan.order.total,paidAmount:plan.order.paidAmount,payments:plan.order.payments,closedAtMs:now,version:plan.order.version}),
     patch(cashDoc,{expectedCash:plan.cash.expectedCash,totalSales:plan.cash.totalSales,salesByMethod:plan.cash.salesByMethod??{},appliedPaymentIds:plan.cash.appliedPaymentIds??[],version:plan.cash.version}),
     {delete:claimDoc.name,currentDocument:{updateTime:claimDoc.updateTime}},
     remaining.length?{update:{name:cashLock.name,fields:{orderIds:pack(remaining)}},currentDocument:{updateTime:cashLock.updateTime}}:{delete:cashLock.name,currentDocument:{updateTime:cashLock.updateTime}},
     {update:{name:root+'/'+receiptPath,fields:Object.fromEntries(Object.entries(result).map(([k,v])=>[k,pack(v)]))},currentDocument:{exists:false}}];
    if(tableDoc&&plan.table)writes.push(patch(tableDoc,{status:plan.table.status,version:plan.table.version},['currentOrderId','guestCount','occupiedAt']));
    if(active.expiresAtMs<=Date.now()||(!recovery&&expiry<=Date.now()))return {status:'expired' as const};
    const response=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
    if(response.ok)return {status:'ok' as const,duplicate:false,receipt:result};
    const err=await response.json().catch(()=>({}));
    if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status))throw new CommercialUnavailable();
   }
   return {status:'conflict' as const};
  },

  // Owner-only inspection, also after Pro expiry. No writes and no automatic
  // release: an absent receipt cannot prove physical money was not received.
  async inspectCheckoutRecovery(r:string,orderId:string,uid:string,session:{deviceId:string;generation:number;authTimeSec:number}){
   if(![r,orderId,uid,session.deviceId].every(validId)||![session.generation,session.authTimeSec].every(v=>Number.isSafeInteger(v)&&v>0))return {status:'invalid' as const};
   const [config,account,member,billing]=await Promise.all([read('restaurants/'+r),read('_platformCommercialV2/config/restaurants/acct_'+uid),read('restaurants/'+r+'/members/'+uid),read('_platformCommercialV2/config/restaurants/'+r)]);
   let active:any;try{active=JSON.parse(account?.fields?.payload?.stringValue??'null')?.accountSession;}catch{throw new CommercialUnavailable();}
   if(!config||config.fields?.ownerId?.stringValue!==uid||!member||member.fields?.status?.stringValue!=='active'||member.fields?.role?.stringValue!=='admin'||!billing||!active||active.uid!==uid||active.restaurantId!==r||active.deviceId!==session.deviceId||active.generation!==session.generation||active.authTimeSec!==session.authTimeSec||!Number.isSafeInteger(active.expiresAtMs)||active.expiresAtMs<=Date.now())return {status:'forbidden' as const};
   // Read receipt after the claim. A concurrent settlement may otherwise make
   // both appear missing. An ambiguous inspection never authorizes a new payment.
   const claimDoc=await read('_proCheckoutClaims/'+r+'/orders/'+orderId);
   const receiptDoc=await read('_proCheckoutReceipts/'+r+'/orders/'+orderId);
   const orderDoc=await read('restaurants/'+r+'/orders/'+orderId);
   if(!orderDoc)return {status:'invalid' as const};
   const order=unpack(orderDoc.fields) as unknown as OrderRecord;
   if(order.id!==orderId||order.restaurantId!==r||!Number.isSafeInteger(order.version)||!Number.isSafeInteger(order.paidAmount)||!Number.isSafeInteger(order.total))return {status:'invalid' as const};
   const receipt=receiptDoc?unpack(receiptDoc.fields):null;
   if(receipt){
    if(receipt.restaurantId!==r||receipt.orderId!==orderId||!validId(receipt.attemptId)||!Number.isSafeInteger(receipt.settledVersion)||receipt.settledVersion!==order.version||order.status!=='paid'||receipt.paidAmount!==order.paidAmount||order.paidAmount!==order.total||!Array.isArray(receipt.paymentIds)||!Array.isArray(order.payments)||!receipt.paymentIds.every(id=>validId(id)&&order.payments.some(p=>p.paymentId===id)))return {status:'conflict' as const};
    return {status:'ok' as const,outcome:'settled' as const,attemptId:receipt.attemptId,orderVersion:order.version,paidAmount:order.paidAmount,paymentIds:receipt.paymentIds};
   }
   if(claimDoc){
    const claim=unpack(claimDoc.fields) as unknown as PromotionalCheckoutClaim;
    if(claim.restaurantId!==r||claim.orderId!==orderId||!validId(claim.attemptId)||!validId(claim.cashSessionId)||!validId(claim.uid)||!Number.isSafeInteger(claim.createdAtMs)||claim.orderVersion!==order.version||!order.appliedMenuOffer||!['open','delivered'].includes(order.status))return {status:'conflict' as const};
    const lock=await read('_proCheckoutClaims/'+r+'/cashLocks/'+claim.cashSessionId);
    const ids=lock?unpack(lock.fields).orderIds:null;
    if(!Array.isArray(ids)||!ids.includes(orderId))return {status:'conflict' as const};
    return {status:'ok' as const,outcome:'pending_review' as const,attemptId:claim.attemptId,orderVersion:order.version,cashSessionId:claim.cashSessionId,claimedBy:claim.uid,createdAtMs:claim.createdAtMs,paidAmount:order.paidAmount,total:order.total};
   }
   return {status:'ok' as const,outcome:'unconfirmed' as const,orderVersion:order.version,paidAmount:order.paidAmount};
  },

  // Recovery-only reads: do not relax Firestore's subscription-based rules.
  // The exact immutable receipt/audit must exist before any financial snapshot is returned.
  async checkoutRecoverySnapshots(r:string,orderId:string,uid:string,session:{deviceId:string;generation:number;authTimeSec:number},input:{attemptId:string;kind:'settled'|'released'|'resolved';origin?:true}){
   if(![r,orderId,uid,session.deviceId,input?.attemptId].every(validId)||!(input.origin===true?input.kind==='resolved':['settled','released'].includes(input.kind))||![session.generation,session.authTimeSec].every(v=>Number.isSafeInteger(v)&&v>0))return {status:'invalid' as const};
   const [config,account,member,billing]=await Promise.all([read('restaurants/'+r),read('_platformCommercialV2/config/restaurants/acct_'+uid),read('restaurants/'+r+'/members/'+uid),read('_platformCommercialV2/config/restaurants/'+r)]);
   let active:any;try{active=JSON.parse(account?.fields?.payload?.stringValue??'null')?.accountSession;}catch{throw new CommercialUnavailable();}
   const owner=config?.fields?.ownerId?.stringValue===uid&&member?.fields?.role?.stringValue==='admin';
   const expiry=Number(billing?.fields?.proExpiresAtMs?.integerValue);
   const originAllowed=input.origin===true&&['admin','cajero'].includes(member?.fields?.role?.stringValue??'')&&billing?.fields?.proRevoked?.booleanValue===false&&Number.isSafeInteger(expiry)&&expiry>Date.now()&&billing?.fields?.authorizedDevices?.mapValue?.fields?.[session.deviceId]?.stringValue===uid;
   if(!config||(!input.origin?!owner:!originAllowed)||!member||member.fields?.status?.stringValue!=='active'||!billing||!active||active.uid!==uid||active.restaurantId!==r||active.deviceId!==session.deviceId||active.generation!==session.generation||active.authTimeSec!==session.authTimeSec||!Number.isSafeInteger(active.expiresAtMs)||active.expiresAtMs<=Date.now())return {status:'forbidden' as const};
   let kind:'settled'|'released'=input.kind==='released'?'released':'settled';
   const receiptPath='_proCheckoutReceipts/'+r+'/orders/'+orderId,auditPath='_proCheckoutRecoveryAudit/'+r+'/orders/'+orderId+'/attempts/'+input.attemptId;
   let proofDoc=await read(kind==='settled'?receiptPath:auditPath);
   if(input.origin===true&&(!proofDoc||unpack(proofDoc.fields).attemptId!==input.attemptId)){kind='released';proofDoc=await read(auditPath);}
   if(!proofDoc)return {status:'conflict' as const};
   const proof=unpack(proofDoc.fields);
   if(input.origin===true&&(kind==='settled'?(proof.uid!==uid||proof.deviceId!==session.deviceId):(proof.claimedBy!==uid||proof.claimDeviceId!==session.deviceId)))return {status:'forbidden' as const};
   if(proof.restaurantId!==r||proof.orderId!==orderId||proof.attemptId!==input.attemptId||!validId(proof.cashSessionId))return {status:'conflict' as const};
   const orderDoc=await read('restaurants/'+r+'/orders/'+orderId);
   if(!orderDoc)return {status:'conflict' as const};
   const order=unpack(orderDoc.fields) as unknown as OrderRecord;
   if(order.id!==orderId||order.restaurantId!==r||!order.appliedMenuOffer||!Array.isArray(order.payments)||order.payments.reduce((sum,p)=>sum+p.amount,0)!==order.paidAmount||!Number.isSafeInteger(order.paidAmount)||order.paidAmount<0||!Number.isSafeInteger(order.version)||order.version<1)return {status:'conflict' as const};
   if(kind==='released'){
    if(proof.outcome!=='released_without_payment'||(!input.origin&&proof.ownerUid!==uid)||proof.resolvedVersion!==order.version||proof.previousPaidAmount!==order.paidAmount||!['open','delivered'].includes(order.status)||order.total<=order.paidAmount)return {status:'conflict' as const};
    if(active.expiresAtMs<=Date.now()||(input.origin===true&&expiry<=Date.now()))return {status:'forbidden' as const};
    return {status:'ok' as const,kind:'released' as const,audit:proof,order};
   }
   if(proof.settledVersion!==order.version||proof.paidAmount!==order.paidAmount||order.status!=='paid'||order.paidAmount!==order.total||!Array.isArray(proof.paymentIds)||!proof.paymentIds.length||!proof.paymentIds.every(id=>validId(id)&&order.payments.some(p=>p.paymentId===id))||(order.tableId!==undefined&&!validId(order.tableId)))return {status:'conflict' as const};
   const [cashDoc,tableDoc]=await Promise.all([read('restaurants/'+r+'/cashSessions/'+proof.cashSessionId),order.tableId?read('restaurants/'+r+'/tables/'+order.tableId):Promise.resolve(null)]);
   if(!cashDoc||(order.tableId&&!tableDoc))return {status:'conflict' as const};
   const cash=unpack(cashDoc.fields) as unknown as CashSession,table=tableDoc?unpack(tableDoc.fields) as unknown as TableNode:null;
   if(cash.restaurantId!==r||cash.id!==proof.cashSessionId||!Array.isArray(cash.appliedPaymentIds)||!proof.paymentIds.every(id=>cash.appliedPaymentIds!.includes(id))||(table&&(table.restaurantId!==r||table.id!==order.tableId||table.currentOrderId===order.id)))return {status:'conflict' as const};
   if(active.expiresAtMs<=Date.now()||(input.origin===true&&expiry<=Date.now()))return {status:'forbidden' as const};
   return {status:'ok' as const,kind:'settled' as const,receipt:proof,order,cash,table};
  },

  // Release only when the owner explicitly confirms that no money was received.
  // A new order version fences delayed requests, and the immutable audit record
  // preserves the original attempt even after the claim and shift lock disappear.
  async releaseCheckoutWithoutPayment(r:string,orderId:string,uid:string,session:{deviceId:string;generation:number;authTimeSec:number},input:{attemptId:string;expectedVersion:number;noMoneyReceived:true;reason:string}){
   if(![r,orderId,uid,session.deviceId,input?.attemptId].every(validId)||![session.generation,session.authTimeSec,input.expectedVersion].every(v=>Number.isSafeInteger(v)&&v>0)||input.expectedVersion>=Number.MAX_SAFE_INTEGER||input.noMoneyReceived!==true||typeof input.reason!=='string'||input.reason.trim().length<10||input.reason.trim().length>500)return {status:'invalid' as const};
   const reason=input.reason.trim(),claimPath='_proCheckoutClaims/'+r+'/orders/'+orderId,receiptPath='_proCheckoutReceipts/'+r+'/orders/'+orderId,auditPath='_proCheckoutRecoveryAudit/'+r+'/orders/'+orderId+'/attempts/'+input.attemptId;
   for(let i=0;i<3;i++){
    const [config,account,member,billing,claimDoc,receipt,orderDoc,audit]=await Promise.all([read('restaurants/'+r),read('_platformCommercialV2/config/restaurants/acct_'+uid),read('restaurants/'+r+'/members/'+uid),read('_platformCommercialV2/config/restaurants/'+r),read(claimPath),read(receiptPath),read('restaurants/'+r+'/orders/'+orderId),read(auditPath)]);
    let active:any;try{active=JSON.parse(account?.fields?.payload?.stringValue??'null')?.accountSession;}catch{throw new CommercialUnavailable();}
    if(!config||config.fields?.ownerId?.stringValue!==uid||!member||member.fields?.status?.stringValue!=='active'||member.fields?.role?.stringValue!=='admin'||!billing||!account||!active||active.uid!==uid||active.restaurantId!==r||active.deviceId!==session.deviceId||active.generation!==session.generation||active.authTimeSec!==session.authTimeSec||!Number.isSafeInteger(active.expiresAtMs)||active.expiresAtMs<=Date.now())return {status:'forbidden' as const};
    if(audit){
     const previous=unpack(audit.fields);
     return previous.restaurantId===r&&previous.orderId===orderId&&previous.attemptId===input.attemptId&&previous.ownerUid===uid&&previous.originalVersion===input.expectedVersion&&previous.reason===reason&&previous.outcome==='released_without_payment'?{status:'ok' as const,duplicate:true,audit:previous}:{status:'conflict' as const};
    }
    if(receipt||!claimDoc||!orderDoc)return {status:'conflict' as const};
    const claim=unpack(claimDoc.fields) as unknown as PromotionalCheckoutClaim,order=unpack(orderDoc.fields) as unknown as OrderRecord;
    if(claim.restaurantId!==r||claim.orderId!==orderId||claim.attemptId!==input.attemptId||claim.orderVersion!==input.expectedVersion||!validId(claim.cashSessionId)||!validId(claim.uid)||!validId(claim.deviceId)||order.id!==orderId||order.restaurantId!==r||order.version!==input.expectedVersion||!order.appliedMenuOffer||!['open','delivered'].includes(order.status)||!Number.isSafeInteger(order.paidAmount)||order.paidAmount<0||!Number.isSafeInteger(order.total)||order.total<=order.paidAmount||!Array.isArray(order.payments)||order.payments.reduce((sum,p)=>sum+p.amount,0)!==order.paidAmount)return {status:'conflict' as const};
    const lock=await read('_proCheckoutClaims/'+r+'/cashLocks/'+claim.cashSessionId);
    const ids=lock?unpack(lock.fields).orderIds:null;
    if(!lock||!Array.isArray(ids)||!ids.every(validId)||new Set(ids).size!==ids.length||!ids.includes(orderId))return {status:'conflict' as const};
    const remaining=ids.filter(x=>x!==orderId);
    const result={restaurantId:r,orderId,attemptId:claim.attemptId,originalVersion:order.version,resolvedVersion:order.version+1,ownerUid:uid,ownerDeviceId:session.deviceId,ownerGeneration:session.generation,ownerAuthTimeSec:session.authTimeSec,claimedBy:claim.uid,claimDeviceId:claim.deviceId,cashSessionId:claim.cashSessionId,reason,outcome:'released_without_payment',resolvedAtMs:Date.now(),previousPaidAmount:order.paidAmount};
    const writes:Record<string,unknown>[]=[...[config,account,member,billing].map(d=>({verify:d.name,currentDocument:{updateTime:d.updateTime}})),{verify:root+'/'+receiptPath,currentDocument:{exists:false}},
     {update:{name:orderDoc.name,fields:{version:pack(result.resolvedVersion)}},updateMask:{fieldPaths:['version']},updateTransforms:[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}],currentDocument:{updateTime:orderDoc.updateTime}},
     {delete:claimDoc.name,currentDocument:{updateTime:claimDoc.updateTime}},
     remaining.length?{update:{name:lock.name,fields:{orderIds:pack(remaining)}},currentDocument:{updateTime:lock.updateTime}}:{delete:lock.name,currentDocument:{updateTime:lock.updateTime}},
     {update:{name:root+'/'+auditPath,fields:Object.fromEntries(Object.entries(result).map(([k,v])=>[k,pack(v)]))},currentDocument:{exists:false}}];
    if(active.expiresAtMs<=Date.now())return {status:'forbidden' as const};
    const response=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
    if(response.ok)return {status:'ok' as const,duplicate:false,audit:result};
    const err=await response.json().catch(()=>({}));
    if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status))throw new CommercialUnavailable();
   }
   return {status:'conflict' as const};
  },

  // Advisory quote only. Reads canonical Firestore data, never client-supplied prices.
  async quote(r:string,orderId:string,offerId:string){
   if(!validId(orderId)||!validId(offerId))return {status:'invalid' as const};
   const [offerDoc,orderDoc,billing]=await Promise.all([read(path(r)),read('restaurants/'+r+'/orders/'+orderId),read('_platformCommercialV2/config/restaurants/'+r)]);
   const expiry=Number(billing?.fields?.proExpiresAtMs?.integerValue);
   if(!billing||billing.fields?.proRevoked?.booleanValue!==false||!Number.isSafeInteger(expiry)||expiry<=Date.now())return {status:'expired' as const};
   const record=decode(offerDoc).find(x=>x.offer.id===offerId);
   if(!record||!orderDoc)return {status:'invalid' as const};
   const order=unpack(orderDoc.fields) as unknown as OrderRecord;
   if(order.id!==orderId||order.restaurantId!==r||!Array.isArray(order.items))return {status:'invalid' as const};
   const products=await Promise.all(record.offer.requirements.map(req=>read('restaurants/'+r+'/products/'+req.productId)));
   const available=new Set<string>();
   products.forEach((doc,i)=>{if(!doc)return;const product=unpack(doc.fields),expected=record.offer.requirements[i].productId;if(product.id===expected&&product.restaurantId===r&&product.deleted===false&&product.available===true)available.add(expected);});
   const quote=quoteOrderMenuOffer({record,order,restaurantId:r,nowMs:Date.now(),proExpiresAtMs:expiry,proVerified:true,availableProductIds:available});
   return quote?{status:'ok' as const,quote}:{status:'invalid' as const};
  },
  // Not exposed by HTTP until the UI and all order mutation paths are ready.
  async changeOrderOffer(r:string,orderId:string,operation:{kind:'apply';quote:OrderOfferQuote}|{kind:'remove';expectedVersion:number}){
   if(!validId(orderId)||!validId(r)||!operation||!['apply','remove'].includes(operation.kind))return {status:'invalid' as const};
   const expectedVersion=operation.kind==='apply'?operation.quote?.orderVersion:operation.expectedVersion;
   if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1||expectedVersion>=Number.MAX_SAFE_INTEGER)return {status:'invalid' as const};
   const claimPath='_proCheckoutClaims/'+r+'/orders/'+orderId;
   const [orderDoc,billing,restaurant,claim]=await Promise.all([read('restaurants/'+r+'/orders/'+orderId),read('_platformCommercialV2/config/restaurants/'+r),read('restaurants/'+r),read(claimPath)]);
   if(claim)return {status:'conflict' as const};
   const expiry=Number(billing?.fields?.proExpiresAtMs?.integerValue);
   if(!billing||billing.fields?.proRevoked?.booleanValue!==false||!Number.isSafeInteger(expiry)||expiry<=Date.now())return {status:'expired' as const};
   const order=unpack(orderDoc?.fields) as unknown as OrderRecord,config=unpack(restaurant?.fields);
   if(!orderDoc||!restaurant||config.id!==r||order.id!==orderId||order.restaurantId!==r||!['open','pending','preparing','ready','delivered'].includes(order.status)||order.paidAmount!==0||!Array.isArray(order.payments)||order.payments.length||!Array.isArray(order.items)||order.items.length>100)return {status:'invalid' as const};
   if(order.version!==expectedVersion)return {status:'conflict' as const};
   if(![config.taxRate,config.incRate].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=100)||!Number.isSafeInteger(order.tip)||order.tip<0||order.tip>100000000)return {status:'invalid' as const};
   const checks:Doc[]=[billing,restaurant];
   let applied:OrderRecord['appliedMenuOffer'];
   if(operation.kind==='apply'){
    const expected=operation.quote;
    if(!canApplyPromotionAtCheckout(order)||order.appliedMenuOffer||!expected||expected.orderId!==orderId||!validId(expected.offerId))return {status:'invalid' as const};
    const offerDoc=await read(path(r)),record=decode(offerDoc).find(x=>x.offer.id===expected.offerId);
    if(!offerDoc||!record)return {status:'invalid' as const};
    const products=await Promise.all(record.offer.requirements.map(req=>read('restaurants/'+r+'/products/'+req.productId)));
    const available=new Set<string>();
    products.forEach((doc,i)=>{if(!doc)return;const product=unpack(doc.fields),id=record.offer.requirements[i].productId;if(product.id===id&&product.restaurantId===r&&product.deleted===false&&product.available===true)available.add(id);});
    const actual=quoteOrderMenuOffer({record,order,restaurantId:r,nowMs:Date.now(),proExpiresAtMs:expiry,proVerified:true,availableProductIds:available});
    if(!actual||!sameOrderOfferQuote(expected,actual))return {status:'conflict' as const};
    applied=freezeMenuOffer(actual,order.items,Date.now())??undefined;
    if(!applied)return {status:'invalid' as const};
    checks.push(offerDoc,...products.filter((d):d is Doc=>!!d));
   }else if(!order.appliedMenuOffer||!canKeepAppliedMenuOffer(order.appliedMenuOffer,order.items,order.discount))return {status:'invalid' as const};
   const totals=calculateOrderTotals({items:order.items,discount:applied?.discountCop??0,taxRate:Number(config.taxRate),incRate:Number(config.incRate),tipAmount:order.tip});
   if(!Object.values(totals).every(Number.isSafeInteger)||totals.subtotal!==order.subtotal||totals.discount!==(applied?.discountCop??0)||totals.subtotal>500000000||totals.tax>totals.subtotal||totals.total>600000000||totals.total<=0)return {status:'invalid' as const};
   const patch={...totals,version:order.version+1,...(applied?{appliedMenuOffer:applied}:{})};
   const fields=Object.fromEntries(Object.entries(patch).map(([k,v])=>[k,pack(v)]));
   const fieldPaths=[...Object.keys(fields),...(!applied?['appliedMenuOffer']:[])];
   const writes=[{verify:root+'/'+claimPath,currentDocument:{exists:false}},...checks.map(doc=>({verify:doc.name,currentDocument:{updateTime:doc.updateTime}})),{update:{name:orderDoc.name,fields},updateMask:{fieldPaths},updateTransforms:[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}],currentDocument:{updateTime:orderDoc.updateTime}}];
   if(expiry<=Date.now())return {status:'expired' as const};
   const response=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
   if(response.ok)return {status:'ok' as const,version:patch.version,totals,appliedMenuOffer:applied??null};
   const err=await response.json().catch(()=>({}));
   if(['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status))return {status:'conflict' as const};
   throw new CommercialUnavailable();
  },
  // Fence a possibly still-running mutation by advancing its original order version.
  // If a concurrent commit wins, re-read instead of declaring the operation absent.
  async canAuthorizeRemoval(r:string,orderId:string,expectedVersion:number){
   if(!validId(r)||!validId(orderId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1||expectedVersion>=Number.MAX_SAFE_INTEGER)return false;
   const [doc,claim]=await Promise.all([read('restaurants/'+r+'/orders/'+orderId),read('_proCheckoutClaims/'+r+'/orders/'+orderId)]);
   if(!doc||claim)return false;
   const order=unpack(doc.fields) as unknown as OrderRecord;
   return order.id===orderId&&order.restaurantId===r&&order.version===expectedVersion&&['open','pending','preparing','ready','delivered'].includes(order.status)&&order.paidAmount===0&&Array.isArray(order.payments)&&order.payments.length===0&&Array.isArray(order.items)&&!!order.appliedMenuOffer&&canKeepAppliedMenuOffer(order.appliedMenuOffer,order.items,order.discount);
  },
  async recoverOrderOffer(r:string,orderId:string,operation:{kind:'apply';quote:OrderOfferQuote}|{kind:'remove';expectedVersion:number}){
   if(!validId(r)||!validId(orderId)||!operation||!['apply','remove'].includes(operation.kind))return {status:'invalid' as const};
   const expected=operation.kind==='apply'?operation.quote?.orderVersion:operation.expectedVersion;
   if(!Number.isSafeInteger(expected)||expected<1||expected>=Number.MAX_SAFE_INTEGER||operation.kind==='apply'&&operation.quote?.orderId!==orderId)return {status:'invalid' as const};
   for(let i=0;i<3;i++){
    const claimPath='_proCheckoutClaims/'+r+'/orders/'+orderId;
    const [doc,claim]=await Promise.all([read('restaurants/'+r+'/orders/'+orderId),read(claimPath)]);
    if(claim)return {status:'conflict' as const};
    if(!doc)return {status:'invalid' as const};
    const order=unpack(doc.fields) as unknown as OrderRecord;
    if(order.id!==orderId||order.restaurantId!==r||!Array.isArray(order.items)||!Array.isArray(order.payments))return {status:'invalid' as const};
    const outcome=classifyPromotionRecovery(order,expected,operation);
    if(!outcome)return {status:'invalid' as const};
    if(outcome!=='fenced')return {status:'ok' as const,outcome,version:order.version,order:{...order,updatedAtMs:Date.parse(doc.updateTime)}};
    if(['paid','cancelled'].includes(order.status))return {status:'invalid' as const};
    const writes=[{verify:root+'/'+claimPath,currentDocument:{exists:false}},{update:{name:doc.name,fields:{version:{integerValue:String(expected+1)}}},updateMask:{fieldPaths:['version']},updateTransforms:[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}],currentDocument:{updateTime:doc.updateTime}}];
    const response=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
    if(response.ok){const commit=await response.json();const updatedAtMs=Date.parse(commit.commitTime);if(!Number.isFinite(updatedAtMs))throw new CommercialUnavailable();return {status:'ok' as const,outcome:'fenced' as const,version:expected+1,order:{...order,version:expected+1,updatedAtMs}};}
    const err=await response.json().catch(()=>({}));
    if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status))throw new CommercialUnavailable();
   }
   return {status:'conflict' as const};
  },
  async mutate(r:string,raw:unknown){
   const p=path(r);
   for(let i=0;i<3;i++){
    const [old,billing]=await Promise.all([read(p),read('_platformCommercialV2/config/restaurants/'+r)]);
    const expiry=Number(billing?.fields?.proExpiresAtMs?.integerValue);
    if(!billing||billing.fields?.proRevoked?.booleanValue!==false||!Number.isSafeInteger(expiry)||expiry<=Date.now())return {status:'expired' as const};
    const result=applyMenuOfferAction(decode(old),raw);
    if(!result)return {status:'invalid' as const};
    if(expiry<=Date.now())return {status:'expired' as const};
    if(result.duplicate)return {status:'ok' as const,records:result.records};
    const payload=JSON.stringify({schemaVersion:1,records:result.records});
    if(Buffer.byteLength(payload,'utf8')>750000)return {status:'capacity' as const};
    const writes=[{verify:billing.name,currentDocument:{updateTime:billing.updateTime}},{update:{name:root+'/'+p,fields:{payload:{stringValue:payload}}},currentDocument:old?{updateTime:old.updateTime}:{exists:false}}];
    const response=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
    if(response.ok)return {status:'ok' as const,records:result.records};
    const err=await response.json().catch(()=>({}));if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status))throw new CommercialUnavailable();
   }
   return {status:'conflict' as const};
  }
 };
}

// A recovery permit binds an exact attempt to the account, tenant, order and version.
// No additional database document or listener is needed. Secret must remain server-only.
export function issuePromotionRecoveryPermit(secret:string,uid:string,restaurantId:string,orderId:string,operation:unknown,now=Date.now()):string{
 if(secret.length<32)throw new CommercialUnavailable();
 const payload=Buffer.from(JSON.stringify({uid,restaurantId,orderId,operation,issuedAt:now})).toString('base64url');
 return payload+'.'+createHmac('sha256',secret).update(payload).digest('base64url');
}
export function verifyPromotionRecoveryPermit(secret:string,permit:unknown,uid:string,restaurantId:string,orderId:string,operation:unknown,now=Date.now(),recoveryOnly=false):boolean{
 if(secret.length<32||typeof permit!=='string'||permit.length>12000)return false;
 try{
  const parts=permit.split('.');if(parts.length!==2)return false;
  const [payload,signature]=parts;
  const actual=Buffer.from(signature,'base64url'),expected=createHmac('sha256',secret).update(payload).digest();
  if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return false;
  const p=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
  return p.uid===uid&&p.restaurantId===restaurantId&&p.orderId===orderId&&JSON.stringify(p.operation)===JSON.stringify(operation)&&Number.isSafeInteger(p.issuedAt)&&p.issuedAt<=now&&(recoveryOnly||now-p.issuedAt<=30*86400000);
 }catch{return false;}
}


// Server-side checkout reservation policy. The caller must use a conditional
// Firestore commit over the reservation AND canonical order snapshot. No TTL:
// an expired timer cannot prove that physical money was never received.
export type PromotionalCheckoutClaim = {
 restaurantId:string; orderId:string; uid:string; attemptId:string;
 orderVersion:number; cashSessionId:string; createdAtMs:number;
 deviceId:string; generation:number; authTimeSec:number;
};
export function planPromotionalCheckoutClaim(
 current:PromotionalCheckoutClaim|null,
 input:Omit<PromotionalCheckoutClaim,'createdAtMs'>,
 order:Pick<OrderRecord,'id'|'restaurantId'|'version'|'status'|'appliedMenuOffer'|'paidAmount'|'total'>,
 nowMs:number
):{status:'acquire'|'same';claim:PromotionalCheckoutClaim}|{status:'conflict'|'invalid'}{
 if(![input.restaurantId,input.orderId,input.uid,input.attemptId,input.cashSessionId,input.deviceId].every(validId)||
    !Number.isSafeInteger(input.orderVersion)||input.orderVersion<1||
    !Number.isSafeInteger(input.generation)||input.generation<1||
    !Number.isSafeInteger(input.authTimeSec)||input.authTimeSec<1||
    !Number.isSafeInteger(nowMs)||nowMs<0)return {status:'invalid'};
 if(order.id!==input.orderId||order.restaurantId!==input.restaurantId||
    order.version!==input.orderVersion||!order.appliedMenuOffer||
    !['open','delivered'].includes(order.status)||
    !Number.isSafeInteger(order.paidAmount)||order.paidAmount<0||
    !Number.isSafeInteger(order.total)||order.total<=order.paidAmount)return {status:'invalid'};
 if(current){
  const same=current.restaurantId===input.restaurantId&&current.orderId===input.orderId&&
   current.uid===input.uid&&current.attemptId===input.attemptId&&
   current.orderVersion===input.orderVersion&&current.cashSessionId===input.cashSessionId&&
   current.deviceId===input.deviceId&&current.generation===input.generation&&current.authTimeSec===input.authTimeSec;
  return same?{status:'same',claim:current}:{status:'conflict'};
 }
 return {status:'acquire',claim:{...input,createdAtMs:nowMs}};
}
