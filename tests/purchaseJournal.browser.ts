import {bindAccountScope} from '../src/db/accountScope';
import {getDb,commitLocalMutation,reserveOrderPromotion,completePromotionRecovery,promotionJournalKey,reserveCheckoutAttempt,readCheckoutAttempt} from '../src/db/indexedDb';
import type {OrderRecord} from '../src/types/models';
import {openDB} from 'idb';
import {reservePurchaseOperation,clearPurchaseOperation,recoverPurchaseOperation} from '../src/db/purchaseJournal';
const assert=(condition:unknown,message:string)=>{if(!condition)throw new Error(message);};
async function run(){
 const name='purchase-journal-qa-'+crypto.randomUUID(),key='purchasePending::alice::restaurant1',other='purchasePending::alice::restaurant2';
 const open=()=>openDB<{meta:{key:string;value:{key:string;value:unknown}}}>(name,1,{upgrade(db){db.createObjectStore('meta',{keyPath:'key'});}});
 const a={kind:'payment',payment:{id:'first',amountCop:1000}},b={kind:'payment',payment:{id:'second',amountCop:2000}};
 let db=await open();assert((await reservePurchaseOperation(db,key,a)).ok,'initial reserve failed');db.close();
 db=await open();assert(JSON.stringify(await recoverPurchaseOperation(db,key))===JSON.stringify(a),'recovery after reopening failed');
 assert(await recoverPurchaseOperation(db,other)===null,'tenant isolation failed');
 const second=await open();const blocked=await reservePurchaseOperation(second,key,b);assert(!blocked.ok,'second tab overwrote pending operation');
 assert((await reservePurchaseOperation(second,key,a)).ok,'same operation retry failed');
 await clearPurchaseOperation(db,key,a);
 assert((await reservePurchaseOperation(second,key,b)).ok,'second reservation failed');
 await clearPurchaseOperation(db,key,a);
 assert(JSON.stringify(await recoverPurchaseOperation(second,key))===JSON.stringify(b),'late confirmation erased new operation');
 await clearPurchaseOperation(second,key,b);assert(await recoverPurchaseOperation(db,key)===null,'confirmed operation was not cleared');
 db.close();second.close();
 // Exercise the actual production transaction helpers on an isolated account.
 const uid='promotion-qa-'+crypto.randomUUID(),restaurantId='r1',orderId='o1';
 bindAccountScope(uid);
 const local=await getDb();
 const order:OrderRecord={id:orderId,restaurantId,orderNumber:1,orderType:'direct',status:'open',items:[],subtotal:10000,discount:0,tax:0,tip:0,total:10000,paidAmount:0,payments:[],waiterId:uid,waiterName:'QA',openedAtMs:1,updatedAtMs:1,version:1};
 await local.put('orders',order);
 const pending={operation:'qa',version:1};
 const input={uid,restaurantId,orderId,expectedVersion:1,pending};
 const results=await Promise.all([reserveOrderPromotion(input),reserveOrderPromotion(input)]);
 assert(results.filter(Boolean).length===1,'concurrent journal reservation failed');
 let blockedMutation=false;
 try{await commitLocalMutation({orders:[{...order,version:2,total:1}]});}catch{blockedMutation=true;}
 assert(blockedMutation,'local mutation bypassed journal');
 const remote={...order,version:2,updatedAtMs:2};
 await commitLocalMutation({orders:[remote],remoteAcknowledgement:true});
 await commitLocalMutation({orders:[order],remoteAcknowledgement:true});
 assert((await local.get('orders',orderId))?.version===2,'stale remote acknowledgement regressed order');
 assert(!!(await local.get('meta',promotionJournalKey(restaurantId,orderId))), 'remote acknowledgement erased journal');
 assert(await completePromotionRecovery({uid,restaurantId,order,minimumVersion:2,pending})===null,'stale recovery accepted');
 assert(await completePromotionRecovery({uid,restaurantId,order:remote,minimumVersion:2,pending:{wrong:true}})===null,'wrong journal accepted');
 assert(await completePromotionRecovery({uid,restaurantId,order:{...remote,tableId:'different'},minimumVersion:2,pending})===null,'changed table relationship accepted');
 assert(await completePromotionRecovery({uid,restaurantId,order:{...remote,paidAmount:100},minimumVersion:2,pending})===null,'unreconciled payment accepted');
 assert(await completePromotionRecovery({uid,restaurantId,order:{...remote,status:'cancelled'},minimumVersion:2,pending})===null,'unreconciled closure accepted');
 assert(!!await completePromotionRecovery({uid,restaurantId,order:remote,minimumVersion:2,pending}),'recovery failed');
 assert(!(await local.get('meta',promotionJournalKey(restaurantId,orderId))),'confirmed journal not cleared');
 await commitLocalMutation({orders:[{...remote,version:3}]});
 assert((await local.get('orders',orderId))?.version===3,'normal editing did not resume');
 const promotional={...remote,version:4,appliedMenuOffer:{offerId:'offer1',offerRevision:1,name:'QA',discountCop:1000,appliedAtMs:1,basketKey:'[]'}};
 await local.put('orders',promotional);
 const competing=await Promise.allSettled([commitLocalMutation({orders:[{...promotional,version:5}],expectedPromotionPaymentVersion:4}),commitLocalMutation({orders:[{...promotional,version:5}],expectedPromotionPaymentVersion:4})]);
 assert(competing.filter(r=>r.status==='fulfilled').length===1,'two local payment versions accepted');
 const checkoutOrder={...promotional,version:6};
 await local.put('orders',checkoutOrder);
 await local.put('cashSessions',{id:'cash1',restaurantId,status:'open'} as import('../src/types/models').CashSession);
 const attempt={uid,restaurantId,orderId,orderVersion:6,cashSessionId:'cash1',deviceId:'dev1',generation:1,attemptId:'attempt1'};
 // Use a valid identifier for the isolated account (the UUID is permitted).
 const rival={...attempt,attemptId:'attempt2'};
 const claims=await Promise.all([reserveCheckoutAttempt(attempt),reserveCheckoutAttempt(rival)]);
 assert(claims.filter(Boolean).length===1,'two local checkout attempts acquired');
 const winner=claims[0]?attempt:rival;
 assert(JSON.stringify(await readCheckoutAttempt(uid,restaurantId,orderId))===JSON.stringify(winner),'checkout attempt not persisted');
 assert(await reserveCheckoutAttempt(winner),'exact retry rejected');
 assert(!await reserveCheckoutAttempt({...winner,generation:2}),'renewed session replaced pending attempt');
 assert(await readCheckoutAttempt(uid,'other',orderId)===null,'checkout journal crossed restaurant');
 assert(await readCheckoutAttempt('foreign',restaurantId,orderId)===null,'checkout journal crossed account');
 // Exercise the actual client with the persisted attempt and simulated HTTP outcomes.
 const {authorizeCheckoutAttempt}=await import('../src/services/checkoutClaimClient');
 const {attemptId:ignored,...requestInput}=winner;
 let transmitted=0;
 const mock:typeof fetch=async(_url,init)=>{
  transmitted++;
  const body=JSON.parse(String(init?.body));
  assert(body.attemptId===winner.attemptId,'network retry generated a different attempt');
  assert(!!await readCheckoutAttempt(uid,restaurantId,orderId),'request preceded durable journal');
  return new Response(JSON.stringify({ok:true,claim:{...winner,authTimeSec:123,createdAtMs:1}}),{status:200});
 };
 let ambiguous=false;
 try{await authorizeCheckoutAttempt(requestInput,'qa',()=>true,async()=>{throw new Error('offline');});}catch{ambiguous=true;}
 assert(ambiguous,'network failure accepted');
 assert((await readCheckoutAttempt(uid,restaurantId,orderId))?.attemptId===winner.attemptId,'network failure erased attempt');
 assert((await authorizeCheckoutAttempt(requestInput,'qa',()=>true,mock)).attemptId===winner.attemptId,'authorization failed');
 let rejected=false;
 try{await authorizeCheckoutAttempt(requestInput,'qa',()=>true,async()=>new Response(JSON.stringify({ok:true,claim:{...winner,deviceId:'wrong',authTimeSec:123,createdAtMs:1}}),{status:200}));}catch{rejected=true;}
 assert(rejected,'mismatched authorization accepted');
 assert(transmitted===1,'unexpected extra network requests');
 let wrongEpoch=false;
 try{await authorizeCheckoutAttempt(requestInput,'qa',()=>true,mock,124);}catch{wrongEpoch=true;}
 assert(wrongEpoch,'authorization from different authentication epoch accepted');
 assert((await authorizeCheckoutAttempt(requestInput,'qa',()=>true,mock,123)).authTimeSec===123,'matching authentication epoch rejected');


 const {reserveCheckoutSettlement,readCheckoutSettlement}=await import('../src/db/indexedDb');
 const {submitCheckoutSettlement}=await import('../src/services/checkoutClaimClient');
 const authorized={...winner,authTimeSec:123,createdAtMs:1};
 const settlement={tip:100,payments:[{paymentId:'pay1',methodId:'cash',amount:1100,receivedAmount:2000}]};
 const journal={attempt:winner,authTimeSec:123,...settlement};
 assert(!await reserveCheckoutSettlement({...journal,payments:[settlement.payments[0],settlement.payments[0]]}),'duplicate payment ID accepted');
 assert(!await reserveCheckoutSettlement({...journal,attempt:{...winner,attemptId:'wrong'}}),'unreserved settlement accepted');
 let lost=false;
 try{await submitCheckoutSettlement(authorized,settlement,'qa',()=>true,123,async()=>{throw new Error('lost response');});}catch{lost=true;}
 assert(lost,'lost settlement response accepted');
 const persisted=await readCheckoutSettlement(uid,restaurantId,orderId);
 assert(!!persisted&&persisted.tip===100&&persisted.payments[0].paymentId==='pay1','settlement not durable after network loss');
 assert(await readCheckoutSettlement('foreign',restaurantId,orderId)===null,'settlement crossed account');
 assert(await readCheckoutSettlement(uid,'other',orderId)===null,'settlement crossed restaurant');
 assert(!await reserveCheckoutSettlement({...journal,tip:200}),'settlement mutation accepted');
 assert(!await reserveCheckoutSettlement({...journal,authTimeSec:124}),'settlement epoch mutation accepted');
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(settlement)))),b=>b.toString(16).padStart(2,'0')).join('');
 const receipt={...winner,authTimeSec:123,digest,settledAtMs:1,paidAmount:1100,settledVersion:7,paymentIds:['pay1']};
 let settleRequests=0;
 const sendReceipt=(patch:Record<string,unknown>={}):typeof fetch=>async(url,init)=>{
  settleRequests++;
  assert(String(url).endsWith('/checkout-settle'),'wrong settlement endpoint');
  assert(JSON.stringify(JSON.parse(String(init?.body)).payment)===JSON.stringify(settlement),'settlement payload changed');
  assert(!!await readCheckoutSettlement(uid,restaurantId,orderId),'settlement not persisted before send');
  return new Response(JSON.stringify({ok:true,receipt:{...receipt,...patch}}),{status:200});
 };
 for(const patch of [{digest:'wrong'},{paymentIds:['wrong']},{authTimeSec:124},{settledVersion:8},{paidAmount:1}]){
  let failed=false;try{await submitCheckoutSettlement(authorized,settlement,'qa',()=>true,123,sendReceipt(patch));}catch{failed=true;}
  assert(failed,'inconsistent receipt accepted');
 }
 let changed=false;try{await submitCheckoutSettlement(authorized,{...settlement,tip:200},'qa',()=>true,123,sendReceipt());}catch{changed=true;}
 assert(changed&&settleRequests===5,'changed settlement transmitted');
 assert((await submitCheckoutSettlement(authorized,settlement,'qa',()=>true,123,sendReceipt())).digest===digest,'valid receipt rejected');
 assert(!!await readCheckoutSettlement(uid,restaurantId,orderId)&&!!await readCheckoutAttempt(uid,restaurantId,orderId),'receipt alone cleared journal');


 const {completeCheckoutSettlement}=await import('../src/db/indexedDb');
 const paidOrder={...checkoutOrder,status:'paid' as const,version:7,total:1100,paidAmount:1100,tip:100,payments:[{...settlement.payments[0],methodName:'Efectivo',changeAmount:900,tipAmount:100,paidAtMs:1,cashierId:uid,cashierName:'QA'}]};
 const cash={...await local.get('cashSessions','cash1'),id:'cash1',restaurantId,status:'open',version:2,totalSales:1100,expectedCash:1100,appliedPaymentIds:['pay1']} as import('../src/types/models').CashSession;
 const reconciliationInput={journal,receipt,order:paidOrder,cash,table:null};
 assert(!await completeCheckoutSettlement({...reconciliationInput,cash:{...cash,appliedPaymentIds:[]}}),'missing cash payment accepted');
 assert(!await completeCheckoutSettlement({...reconciliationInput,order:{...paidOrder,paidAmount:1000}}),'incorrect order balance accepted');
 assert(!await completeCheckoutSettlement({...reconciliationInput,order:{...paidOrder,payments:[{...paidOrder.payments[0],receivedAmount:1000}]}}),'incorrect received amount accepted');
 assert(!await completeCheckoutSettlement({...reconciliationInput,receipt:{...receipt,digest:'bad'}}),'incorrect digest accepted');
 await local.put('cashSessions',{...cash,version:3});
 assert(!await completeCheckoutSettlement(reconciliationInput),'newer local cash overwritten');
 await local.put('cashSessions',{...cash,version:1,totalSales:0,expectedCash:0,appliedPaymentIds:[]});
 assert(!!await readCheckoutSettlement(uid,restaurantId,orderId),'failed reconciliation erased journal');
 const reconciled=await Promise.all([completeCheckoutSettlement(reconciliationInput),completeCheckoutSettlement(reconciliationInput)]);
 assert(reconciled.filter(Boolean).length===1,'reconciliation did not commit exactly once');
 assert((await local.get('orders',orderId))?.status==='paid','paid order not persisted');
 assert((await local.get('cashSessions','cash1'))?.totalSales===1100,'cash not reconciled');
 assert(!await readCheckoutSettlement(uid,restaurantId,orderId)&&!await readCheckoutAttempt(uid,restaurantId,orderId),'journals not cleared atomically');


 // Release does not register revenue, clear a financial payload, or overwrite a newer order.
 const {completeCheckoutRelease}=await import('../src/db/indexedDb');
 const releaseOrder={...checkoutOrder,version:8},releasedOrder={...releaseOrder,version:9};
 await local.put('orders',releaseOrder);
 const releaseAttempt={...winner,orderVersion:8,attemptId:'releaseqa'};
 assert(await reserveCheckoutAttempt(releaseAttempt),'could not reserve release fixture');
 const releaseAudit={restaurantId,orderId,attemptId:releaseAttempt.attemptId,originalVersion:8,resolvedVersion:9,ownerUid:uid,cashSessionId:'cash1',claimedBy:uid,reason:'Cliente no entregó dinero',outcome:'released_without_payment' as const,resolvedAtMs:1,previousPaidAmount:releaseOrder.paidAmount};
 const releaseParams={uid,audit:releaseAudit,order:releasedOrder};
 assert(!await completeCheckoutRelease({...releaseParams,audit:{...releaseAudit,attemptId:'wrong'}}),'wrong release audit cleared reservation');
 assert(!await completeCheckoutRelease({...releaseParams,order:{...releasedOrder,paidAmount:1}}),'release changed paid amount');
 await local.put('orders',{...releaseOrder,version:10});
 assert(!await completeCheckoutRelease(releaseParams),'release overwrote newer local order');
 await local.put('orders',releaseOrder);
 const cashBefore=JSON.stringify(await local.get('cashSessions','cash1'));
 const {reserveCheckoutRelease,readCheckoutRelease}=await import('../src/db/indexedDb');
 const releaseJournal={uid,restaurantId,orderId,inspection:{outcome:'pending_review' as const,attemptId:releaseAttempt.attemptId,orderVersion:8,cashSessionId:'cash1',claimedBy:uid,createdAtMs:1,paidAmount:releaseOrder.paidAmount,total:releaseOrder.total},reason:releaseAudit.reason,noMoneyReceived:true as const};
 assert(await reserveCheckoutRelease(releaseJournal),'release attestation not persisted');
 assert(await reserveCheckoutRelease(releaseJournal),'exact release retry rejected');
 assert(!await reserveCheckoutRelease({...releaseJournal,reason:'Otro motivo de liberación'}),'changed release attestation accepted');
 assert(!await reserveCheckoutAttempt(releaseAttempt),'checkout retry bypassed release lock');
 assert(!await reserveCheckoutSettlement({attempt:releaseAttempt,authTimeSec:123,...settlement}),'settlement bypassed release lock');
 assert((await readCheckoutRelease(uid,restaurantId,orderId))?.reason===releaseAudit.reason,'release request not retained');
 assert(await readCheckoutRelease('foreign',restaurantId,orderId)===null,'release journal crossed accounts');
 assert(!await completeCheckoutRelease({...releaseParams,audit:{...releaseAudit,reason:'Motivo alterado'}}),'different audit cleared release journal');
 assert(await completeCheckoutRelease(releaseParams),'valid release not reconciled');
 assert(!await readCheckoutRelease(uid,restaurantId,orderId),'verified release journal not cleared');
 assert(!await readCheckoutAttempt(uid,restaurantId,orderId),'released reservation not cleared');
 assert((await local.get('orders',orderId))?.version===9,'released order version not applied');
 assert(JSON.stringify(await local.get('cashSessions','cash1'))===cashBefore,'release changed cash');
 const protectedAttempt={...releaseAttempt,orderVersion:9,attemptId:'financialqa'};
 assert(await reserveCheckoutAttempt(protectedAttempt),'could not reserve financial fixture');
 assert(await reserveCheckoutSettlement({attempt:protectedAttempt,authTimeSec:123,...settlement}),'financial fixture missing');
 assert(!await completeCheckoutRelease({uid,audit:{...releaseAudit,attemptId:'financialqa',originalVersion:9,resolvedVersion:10},order:{...releasedOrder,version:10}}),'release erased financial journal');
 assert(!!await readCheckoutSettlement(uid,restaurantId,orderId),'financial journal not retained');


 const {reserveCheckoutRecovery,readCheckoutRecovery,completeCheckoutRecovery}=await import('../src/db/indexedDb');
 const {submitCheckoutRecovery}=await import('../src/services/checkoutClaimClient');
 const recoverJournal={uid,restaurantId,orderId,inspection:{...releaseJournal.inspection,attemptId:protectedAttempt.attemptId,orderVersion:9},reason:'Dinero verificado por propietario',moneyReceived:true as const,...settlement};
 assert(!await reserveCheckoutRecovery({...recoverJournal,tip:200}),'recovery changed original payment');
 assert(await reserveCheckoutRecovery(recoverJournal),'owner recovery not persisted');
 assert(!await reserveCheckoutRelease({...releaseJournal,inspection:recoverJournal.inspection}),'release bypassed recovery lock');
 assert(!await reserveCheckoutAttempt(protectedAttempt),'new checkout bypassed recovery lock');
 assert(await readCheckoutRecovery('foreign',restaurantId,orderId)===null,'recovery crossed accounts');
 const recoveryReceipt={...protectedAttempt,authTimeSec:123,digest,settledAtMs:1,paidAmount:1100,settledVersion:10,paymentIds:['pay1'],recoveredBy:uid,recoveryDeviceId:'ownerdev',recoveryGeneration:2,recoveryAuthTimeSec:124,recoveryReason:recoverJournal.reason,recoveryOutcome:'received_payment_reconciled' as const};
 const ownerSession={deviceId:'ownerdev',generation:2,authTimeSec:124};
 let recoveryLost=false;try{await submitCheckoutRecovery(recoverJournal,ownerSession,'qa',()=>true,async()=>{throw new Error('lost');});}catch{recoveryLost=true;}
 assert(recoveryLost&&!!await readCheckoutRecovery(uid,restaurantId,orderId),'lost recovery erased journal');
 const recoveryResponse:typeof fetch=async(_url,init)=>{
  const body=JSON.parse(String(init?.body));
  assert(body.action==='reconcile'&&body.moneyReceived===true&&body.attemptId===protectedAttempt.attemptId&&JSON.stringify(body.payment)===JSON.stringify(settlement),'recovery request changed');
  return new Response(JSON.stringify({ok:true,status:'ok',receipt:recoveryReceipt}),{status:200});
 };
 assert((await submitCheckoutRecovery(recoverJournal,ownerSession,'qa',()=>true,recoveryResponse)).digest===digest,'valid recovery receipt rejected');
 const recoverySnapshots={journal:recoverJournal,receipt:recoveryReceipt,order:{...paidOrder,version:10},cash:{...cash,version:3},table:null};
 assert(!await completeCheckoutRecovery({...recoverySnapshots,receipt:{...recoveryReceipt,recoveredBy:'other'}}),'foreign owner receipt accepted');
 assert(!await completeCheckoutRecovery({...recoverySnapshots,cash:{...cash,appliedPaymentIds:[]}}),'missing recovery cash payment accepted');
 assert(!!await readCheckoutSettlement(uid,restaurantId,orderId),'failed recovery erased original payment');
 const recovered=await Promise.all([completeCheckoutRecovery(recoverySnapshots),completeCheckoutRecovery(recoverySnapshots)]);
 assert(recovered.filter(Boolean).length===1,'recovery did not commit exactly once');
 assert(!await readCheckoutRecovery(uid,restaurantId,orderId)&&!await readCheckoutSettlement(uid,restaurantId,orderId)&&!await readCheckoutAttempt(uid,restaurantId,orderId),'recovery journals not cleared atomically');


 // Original cashier applies an owner's remote resolution without another sale.
 const {completeOriginCheckout}=await import('../src/db/indexedDb');
 const originOrder={...checkoutOrder,version:11};
 await local.put('orders',originOrder);
 const originAttempt={...protectedAttempt,orderVersion:11,attemptId:'originqa'};
 assert(await reserveCheckoutAttempt(originAttempt),'origin fixture missing');
 const originAudit={...releaseAudit,attemptId:originAttempt.attemptId,originalVersion:11,resolvedVersion:12,claimDeviceId:originAttempt.deviceId};
 const originRelease={kind:'released' as const,audit:originAudit,order:{...originOrder,version:12}};
 assert(!await completeOriginCheckout({attempt:originAttempt,resolution:{...originRelease,audit:{...originAudit,claimDeviceId:'wrong'}}}),'foreign device release accepted');
 assert(await reserveCheckoutSettlement({attempt:originAttempt,authTimeSec:123,...settlement}),'origin payment journal missing');
 assert(!await completeOriginCheckout({attempt:originAttempt,resolution:originRelease}),'origin release erased received-money journal');
 const originReceipt={...recoveryReceipt,...originAttempt,settledVersion:12,recoveredBy:'ownerOther'};
 const originPaid={...paidOrder,version:12,payments:paidOrder.payments.map(p=>({...p,cashierId:'ownerOther'}))};
 const originResolved={kind:'settled' as const,receipt:originReceipt,order:originPaid,cash:{...cash,version:4},table:null};
 assert(!await completeOriginCheckout({attempt:originAttempt,resolution:{...originResolved,receipt:{...originReceipt,digest:'wrong'}}}),'bad origin digest accepted');
 assert(!await completeOriginCheckout({attempt:originAttempt,resolution:{...originResolved,order:{...originPaid,payments:originPaid.payments.map(p=>({...p,receivedAmount:3000}))}}}),'changed original payment accepted');
 assert(!!await readCheckoutSettlement(uid,restaurantId,orderId),'failed origin reconciliation erased financial journal');
 const originResults=await Promise.all([completeOriginCheckout({attempt:originAttempt,resolution:originResolved}),completeOriginCheckout({attempt:originAttempt,resolution:originResolved})]);
 assert(originResults.filter(Boolean).length===1,'origin reconciliation did not commit exactly once');
 assert(!await readCheckoutAttempt(uid,restaurantId,orderId)&&!await readCheckoutSettlement(uid,restaurantId,orderId),'origin journals not cleared atomically');

 local.close();document.body.textContent='PASS';
}
run().catch(e=>{document.body.textContent='FAIL: '+String(e);});
