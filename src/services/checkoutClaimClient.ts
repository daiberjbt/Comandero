import {reserveCheckoutRecovery,readCheckoutRecovery,type CheckoutRecoveryJournal,reserveCheckoutAttempt,readCheckoutAttempt,type CheckoutAttempt,reserveCheckoutSettlement,readCheckoutSettlement,type CheckoutSettlementJournal,type CheckoutSettlementPayment} from '../db/indexedDb';
export type CheckoutClaim = CheckoutAttempt & {authTimeSec:number;createdAtMs:number};
export function matchesCheckoutClaim(attempt:CheckoutAttempt,raw:unknown):raw is CheckoutClaim{
 if(!raw||typeof raw!=='object')return false;
 const c=raw as CheckoutClaim;
 return c.uid===attempt.uid&&c.restaurantId===attempt.restaurantId&&c.orderId===attempt.orderId&&c.orderVersion===attempt.orderVersion&&c.cashSessionId===attempt.cashSessionId&&c.deviceId===attempt.deviceId&&c.generation===attempt.generation&&c.attemptId===attempt.attemptId&&Number.isSafeInteger(c.authTimeSec)&&c.authTimeSec>0&&Number.isSafeInteger(c.createdAtMs)&&c.createdAtMs>=0;
}
// The UI must not treat this authorization alone as proof that money was
// received. Settlement and audited recovery must enforce the same claim.
export async function authorizeCheckoutAttempt(input:Omit<CheckoutAttempt,'attemptId'>,token:string,isCurrent:()=>boolean,request:typeof fetch=fetch,expectedAuthTimeSec?:number):Promise<CheckoutClaim>{
 const fail=()=>new Error('No se confirmó la autorización. Conserva el intento pendiente y no recibas ni repitas el cobro.');
 if(!token||!isCurrent()||(expectedAuthTimeSec!==undefined&&(!Number.isSafeInteger(expectedAuthTimeSec)||expectedAuthTimeSec<1)))throw fail();
 const existing=await readCheckoutAttempt(input.uid,input.restaurantId,input.orderId);
 if(!isCurrent())throw fail();
 const attempt:CheckoutAttempt={...input,attemptId:existing?.attemptId??crypto.randomUUID()};
 if(!await reserveCheckoutAttempt(attempt)||!isCurrent())throw fail();
 let response:Response,data:unknown;
 try{
  response=await request('/api/pro/menu-offers/checkout-claim',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:attempt.restaurantId,orderId:attempt.orderId,orderVersion:attempt.orderVersion,cashSessionId:attempt.cashSessionId,deviceId:attempt.deviceId,generation:attempt.generation,attemptId:attempt.attemptId}),signal:AbortSignal.timeout(20000)});
  data=await response.json();
 }catch{throw fail();}
 if(!isCurrent()||!response.ok||!data||typeof data!=='object')throw fail();
 const result=data as {ok?:unknown;claim?:unknown};
 if(result.ok!==true||!matchesCheckoutClaim(attempt,result.claim)||(expectedAuthTimeSec!==undefined&&result.claim.authTimeSec!==expectedAuthTimeSec))throw fail();
 const saved=await readCheckoutAttempt(input.uid,input.restaurantId,input.orderId);
 if(!isCurrent()||!saved||!matchesCheckoutClaim(saved,result.claim))throw fail();
 return result.claim;
}


export interface CheckoutSettlementReceipt extends CheckoutAttempt {
 authTimeSec:number;digest:string;settledAtMs:number;paidAmount:number;settledVersion:number;paymentIds:string[];
}
async function settlementDigest(journal:Pick<CheckoutSettlementJournal,'tip'|'payments'>):Promise<string>{
 const bytes=new TextEncoder().encode(JSON.stringify({tip:journal.tip,payments:journal.payments.map(p=>({paymentId:p.paymentId,methodId:p.methodId,amount:p.amount,receivedAmount:p.receivedAmount}))}));
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function matchesCheckoutSettlement(journal:CheckoutSettlementJournal,raw:unknown):Promise<boolean>{
 if(!raw||typeof raw!=='object')return false;
 const r=raw as CheckoutSettlementReceipt,a=journal.attempt;
 return r.uid===a.uid&&r.restaurantId===a.restaurantId&&r.orderId===a.orderId&&r.orderVersion===a.orderVersion&&r.cashSessionId===a.cashSessionId&&r.deviceId===a.deviceId&&r.generation===a.generation&&r.attemptId===a.attemptId&&r.authTimeSec===journal.authTimeSec&&r.settledVersion===a.orderVersion+1&&Number.isSafeInteger(r.settledAtMs)&&r.settledAtMs>=0&&Number.isSafeInteger(r.paidAmount)&&r.paidAmount>=journal.payments.reduce((sum,p)=>sum+p.amount,0)&&r.paidAmount<=600000000&&Array.isArray(r.paymentIds)&&JSON.stringify(r.paymentIds)===JSON.stringify(journal.payments.map(p=>p.paymentId))&&r.digest===await settlementDigest(journal);
}


// Persist before transmission, and keep both journals even on a valid receipt.
// Reconciliation of authoritative order/cash/table snapshots is a separate step.
export async function submitCheckoutSettlement(claim:CheckoutClaim,payment:{tip:number;payments:CheckoutSettlementPayment[]},token:string,isCurrent:()=>boolean,expectedAuthTimeSec:number,request:typeof fetch=fetch):Promise<CheckoutSettlementReceipt>{
 const fail=()=>new Error('Liquidación sin conciliación confirmada. Conserva el intento; no vuelvas a recibir dinero.');
 if(!token||!isCurrent()||!Number.isSafeInteger(expectedAuthTimeSec)||expectedAuthTimeSec<1||!claim||claim.authTimeSec!==expectedAuthTimeSec)throw fail();
 const attempt=await readCheckoutAttempt(claim.uid,claim.restaurantId,claim.orderId);
 if(!attempt||!matchesCheckoutClaim(attempt,claim)||!isCurrent())throw fail();
 if(!await reserveCheckoutSettlement({attempt,authTimeSec:expectedAuthTimeSec,tip:payment.tip,payments:payment.payments})||!isCurrent())throw fail();
 const journal=await readCheckoutSettlement(attempt.uid,attempt.restaurantId,attempt.orderId);
 if(!journal||journal.authTimeSec!==expectedAuthTimeSec||!matchesCheckoutClaim(journal.attempt,claim)||!isCurrent())throw fail();
 let response:Response,data:unknown;
 try{
  response=await request('/api/pro/menu-offers/checkout-settle',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:attempt.restaurantId,orderId:attempt.orderId,orderVersion:attempt.orderVersion,cashSessionId:attempt.cashSessionId,deviceId:attempt.deviceId,generation:attempt.generation,attemptId:attempt.attemptId,payment:{tip:journal.tip,payments:journal.payments}}),signal:AbortSignal.timeout(20000)});
  data=await response.json();
 }catch{throw fail();}
 if(!isCurrent()||!response.ok||!data||typeof data!=='object')throw fail();
 const result=data as {ok?:unknown;receipt?:unknown};
 if(result.ok!==true||!await matchesCheckoutSettlement(journal,result.receipt)||!isCurrent())throw fail();
 const saved=await readCheckoutSettlement(attempt.uid,attempt.restaurantId,attempt.orderId);
 if(!saved||JSON.stringify(saved)!==JSON.stringify(journal)||!isCurrent())throw fail();
 return result.receipt as CheckoutSettlementReceipt;
}


export type CheckoutRecoveryInspection=
 |{outcome:'pending_review';attemptId:string;orderVersion:number;cashSessionId:string;claimedBy:string;createdAtMs:number;paidAmount:number;total:number}
 |{outcome:'settled';attemptId:string;orderVersion:number;paidAmount:number;paymentIds:string[]}
 |{outcome:'unconfirmed';orderVersion:number;paidAmount:number};
export async function inspectCheckoutRecovery(input:{restaurantId:string;orderId:string;deviceId:string;generation:number},token:string,isCurrent:()=>boolean,request:typeof fetch=fetch):Promise<CheckoutRecoveryInspection>{
 const fail=()=>new Error('No se pudo verificar el cobro. No recibas ni repitas el pago.');
 if(!token||!isCurrent())throw fail();
 let response:Response,data:any;
 try{response=await request('/api/pro/menu-offers/checkout-recovery',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({...input,action:'inspect'}),signal:AbortSignal.timeout(20000)});data=await response.json();}catch{throw fail();}
 const id=(v:unknown)=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
 const nonnegative=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
 if(!isCurrent()||!response.ok||data?.ok!==true||data.status!=='ok'||!Number.isSafeInteger(data.orderVersion)||data.orderVersion<1||!nonnegative(data.paidAmount))throw fail();
 if(data.outcome==='pending_review'&&[data.attemptId,data.cashSessionId,data.claimedBy].every(id)&&nonnegative(data.createdAtMs)&&nonnegative(data.total)&&data.total>data.paidAmount)return {outcome:data.outcome,attemptId:data.attemptId,orderVersion:data.orderVersion,cashSessionId:data.cashSessionId,claimedBy:data.claimedBy,createdAtMs:data.createdAtMs,paidAmount:data.paidAmount,total:data.total};
 if(data.outcome==='settled'&&id(data.attemptId)&&Array.isArray(data.paymentIds)&&data.paymentIds.length>0&&data.paymentIds.every(id))return {outcome:data.outcome,attemptId:data.attemptId,orderVersion:data.orderVersion,paidAmount:data.paidAmount,paymentIds:data.paymentIds};
 if(data.outcome==='unconfirmed')return {outcome:data.outcome,orderVersion:data.orderVersion,paidAmount:data.paidAmount};
 throw fail();
}


export interface CheckoutReleaseAudit {
 restaurantId:string;orderId:string;attemptId:string;originalVersion:number;resolvedVersion:number;
 ownerUid:string;cashSessionId:string;claimedBy:string;reason:string;outcome:'released_without_payment';resolvedAtMs:number;previousPaidAmount:number;
}
export async function releaseCheckoutRecovery(input:{restaurantId:string;orderId:string;deviceId:string;generation:number;ownerUid:string;inspection:Extract<CheckoutRecoveryInspection,{outcome:'pending_review'}>;noMoneyReceived:true;reason:string},token:string,isCurrent:()=>boolean,request:typeof fetch=fetch):Promise<CheckoutReleaseAudit>{
 const fail=()=>new Error('No se confirmó la liberación. Conserva la reserva y verifica el estado antes de cobrar.');
 const p=input.inspection,reason=input.reason.trim();
 if(!token||!isCurrent()||input.noMoneyReceived!==true||p.outcome!=='pending_review'||reason.length<10||reason.length>500)throw fail();
 let response:Response,data:any;
 try{response=await request('/api/pro/menu-offers/checkout-recovery',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:input.restaurantId,orderId:input.orderId,deviceId:input.deviceId,generation:input.generation,action:'release',attemptId:p.attemptId,orderVersion:p.orderVersion,noMoneyReceived:true,reason}),signal:AbortSignal.timeout(20000)});data=await response.json();}catch{throw fail();}
 const a=data?.audit;
 if(!isCurrent()||!response.ok||data?.ok!==true||data.status!=='ok'||!a||a.outcome!=='released_without_payment'||a.restaurantId!==input.restaurantId||a.orderId!==input.orderId||a.ownerUid!==input.ownerUid||a.attemptId!==p.attemptId||a.originalVersion!==p.orderVersion||a.resolvedVersion!==p.orderVersion+1||a.cashSessionId!==p.cashSessionId||a.claimedBy!==p.claimedBy||a.previousPaidAmount!==p.paidAmount||a.reason!==reason||!Number.isSafeInteger(a.resolvedAtMs)||a.resolvedAtMs<1)throw fail();
 return a as CheckoutReleaseAudit;
}


export interface CheckoutRecoveryReceipt extends CheckoutSettlementReceipt {
 recoveredBy:string;recoveryDeviceId:string;recoveryGeneration:number;recoveryAuthTimeSec:number;
 recoveryReason:string;recoveryOutcome:'received_payment_reconciled';
}
export async function matchesCheckoutRecovery(j:CheckoutRecoveryJournal,raw:unknown):Promise<boolean>{
 if(!raw||typeof raw!=='object')return false;
 const r=raw as CheckoutRecoveryReceipt,p=j.inspection;
 const validId=(v:unknown)=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
 const positive=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
 return r.restaurantId===j.restaurantId&&r.orderId===j.orderId&&r.attemptId===p.attemptId&&r.orderVersion===p.orderVersion&&r.cashSessionId===p.cashSessionId&&r.uid===p.claimedBy&&validId(r.deviceId)&&positive(r.generation)&&positive(r.authTimeSec)&&r.recoveredBy===j.uid&&validId(r.recoveryDeviceId)&&positive(r.recoveryGeneration)&&positive(r.recoveryAuthTimeSec)&&r.recoveryReason===j.reason&&r.recoveryOutcome==='received_payment_reconciled'&&r.settledVersion===p.orderVersion+1&&positive(r.settledAtMs)&&Number.isSafeInteger(r.paidAmount)&&r.paidAmount===p.paidAmount+j.payments.reduce((sum,p)=>sum+p.amount,0)&&r.paidAmount<=600000000&&Array.isArray(r.paymentIds)&&JSON.stringify(r.paymentIds)===JSON.stringify(j.payments.map(p=>p.paymentId))&&r.digest===await settlementDigest(j);
}
export async function submitCheckoutRecovery(input:CheckoutRecoveryJournal,session:{deviceId:string;generation:number;authTimeSec:number},token:string,isCurrent:()=>boolean,request:typeof fetch=fetch):Promise<CheckoutRecoveryReceipt>{
 const fail=()=>new Error('Recuperación sin conciliación confirmada. Conserva los datos; no recibas dinero nuevamente.');
 if(!token||!isCurrent()||input.moneyReceived!==true||!Number.isSafeInteger(session.authTimeSec)||session.authTimeSec<1)throw fail();
 if(!await reserveCheckoutRecovery(input)||!isCurrent())throw fail();
 const j=await readCheckoutRecovery(input.uid,input.restaurantId,input.orderId);
 if(!j||!isCurrent())throw fail();
 const p=j.inspection;
 let response:Response,data:any;
 try{response=await request('/api/pro/menu-offers/checkout-recovery',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:j.restaurantId,orderId:j.orderId,deviceId:session.deviceId,generation:session.generation,action:'reconcile',attemptId:p.attemptId,orderVersion:p.orderVersion,cashSessionId:p.cashSessionId,moneyReceived:true,reason:j.reason,payment:{tip:j.tip,payments:j.payments}}),signal:AbortSignal.timeout(20000)});data=await response.json();}catch{throw fail();}
 if(!isCurrent()||!response.ok||data?.ok!==true||data.status!=='ok'||!await matchesCheckoutRecovery(j,data.receipt))throw fail();
 // A duplicate receipt can legitimately carry the original recovery session.
 const saved=await readCheckoutRecovery(j.uid,j.restaurantId,j.orderId);
 if(!saved||JSON.stringify(saved)!==JSON.stringify(j)||!isCurrent())throw fail();
 return data.receipt as CheckoutRecoveryReceipt;
}


// Request only records tied to the exact immutable recovery proof. This path
// works for the owner even when ordinary Firestore reads are no longer licensed.
export type RecoverySnapshotResponse=
 |{kind:'released';audit:CheckoutReleaseAudit;order:Record<string,unknown>}
 |{kind:'settled';receipt:CheckoutSettlementReceipt;order:Record<string,unknown>;cash:Record<string,unknown>;table:Record<string,unknown>|null};
export async function fetchOwnerRecoverySnapshots(input:{restaurantId:string;orderId:string;deviceId:string;generation:number;attemptId:string}&({kind:'settled'|'released';origin?:never}|{kind:'resolved';origin:true}),token:string,isCurrent:()=>boolean,request:typeof fetch=fetch):Promise<RecoverySnapshotResponse>{
 const fail=()=>new Error('No se pudieron verificar los registros auditados. No repitas el cobro.');
 if(!token||!isCurrent())throw fail();
 let response:Response,data:any;
 try{response=await request('/api/pro/menu-offers/checkout-recovery-snapshots',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(input),signal:AbortSignal.timeout(20000)});data=await response.json();}catch{throw fail();}
 const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
 const version=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
 if(!isCurrent()||!response.ok||data?.ok!==true||data.status!=='ok'||(input.kind==='resolved'?!['settled','released'].includes(data.kind):data.kind!==input.kind)||!obj(data.order))throw fail();
 const order=data.order;
 if(order.restaurantId!==input.restaurantId||order.id!==input.orderId||!version(order.version)||!Array.isArray(order.items)||!Array.isArray(order.payments)||!obj(order.appliedMenuOffer)||!version(order.updatedAt))throw fail();
 const proof=data.kind==='released'?data.audit:data.receipt;
 if(!obj(proof)||proof.restaurantId!==input.restaurantId||proof.orderId!==input.orderId||proof.attemptId!==input.attemptId)throw fail();
 if(data.kind==='released'){
  if(proof.outcome!=='released_without_payment'||proof.resolvedVersion!==order.version||proof.previousPaidAmount!==order.paidAmount||!['open','delivered'].includes(String(order.status)))throw fail();
  return {kind:'released',audit:data.audit,order};
 }
 if(proof.settledVersion!==order.version||proof.paidAmount!==order.paidAmount||order.paidAmount!==order.total||order.status!=='paid'||!obj(data.cash)||data.cash.id!==proof.cashSessionId||data.cash.restaurantId!==input.restaurantId||!version(data.cash.version)||!version(data.cash.updatedAt)||!Array.isArray(data.cash.appliedPaymentIds)||!Array.isArray(proof.paymentIds)||!proof.paymentIds.length||!proof.paymentIds.every(id=>data.cash.appliedPaymentIds.includes(id)))throw fail();
 if(order.tableId?(!obj(data.table)||data.table.id!==order.tableId||data.table.restaurantId!==input.restaurantId||data.table.currentOrderId===input.orderId||!version(data.table.version)||!version(data.table.updatedAt)):data.table!==null)throw fail();
 return {kind:'settled',receipt:data.receipt,order,cash:data.cash,table:data.table};
}
