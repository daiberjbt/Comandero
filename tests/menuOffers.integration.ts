import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createMenuOfferRepository} from '../server/menuOfferRepository.ts';
test('offer REST concurrency, retries, tenant isolation and Pro expiry',async()=>{
 const host=process.env.FIRESTORE_EMULATOR_HOST;
 assert.ok(host&&/^(localhost|127\.0\.0\.1):\d+$/.test(host));
 const base='http://'+host,project='demo-comandero-qa',database='(default)',root=base+'/v1/projects/'+project+'/databases/'+database+'/documents';
 const calls:string[]=[];
 const request:typeof fetch=(input,init)=>{calls.push(String(input));return fetch(String(input).replace('https://firestore.googleapis.com',base),init);};
 const a=createMenuOfferRepository(project,database,async()=> 'owner',request),b=createMenuOfferRepository(project,database,async()=> 'owner',request);
 const r='offer_'+randomUUID().replace(/-/g,''),other=r+'_other';
 async function billing(expires:number,revoked=false){
  const response=await fetch(root+'/_platformCommercialV2/config/restaurants/'+r,{method:'PATCH',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify({fields:{proExpiresAtMs:{integerValue:String(expires)},proRevoked:{booleanValue:revoked}}})});
  assert.ok(response.ok,await response.text());
 }
 await billing(Date.now()+3600000);
 const offer={id:'lunch',name:'Almuerzo',enabled:true,startDate:'2026-12-01',endDate:'2026-12-31',weekdays:[4],startMinute:720,endMinute:840,requirements:[{productId:'p1',quantity:1}],benefit:{kind:'fixed',amountCop:1000}};
 const initial={kind:'save',offer,expectedRevision:0};
 assert.ok((await Promise.all([a.mutate(r,initial),b.mutate(r,initial)])).every(x=>x.status==='ok'));
 const results=await Promise.all([a.mutate(r,{...initial,expectedRevision:1,offer:{...offer,name:'A'}}),b.mutate(r,{...initial,expectedRevision:1,offer:{...offer,name:'B'}})]);
 assert.equal(results.filter(x=>x.status==='ok').length,1);
 assert.equal((await a.list(r))[0].revision,2);
 assert.equal((await b.list(other)).length,0);assert.equal((await b.mutate(other,initial)).status,'expired');
 await billing(Date.now()-1000);assert.equal((await a.mutate(r,initial)).status,'expired');assert.equal((await a.list(r)).length,1);
 await billing(Date.now()+3600000,true);assert.equal((await a.mutate(r,initial)).status,'expired');
 await billing(Date.now()+3600000);
 calls.length=0;const records=await a.list(r);assert.equal(calls.length,1);
 calls.length=0;assert.equal((await a.mutate(r,{kind:'save',expectedRevision:2,offer:{...records[0].offer,enabled:false}})).status,'ok');assert.equal(calls.length,3);

 // Canonical quote reads only, with frozen order prices and live product availability.
 const now=new Date(),bogota=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const live={...offer,startDate:bogota,endDate:bogota,weekdays:[0,1,2,3,4,5,6],startMinute:0,endMinute:1440,enabled:true};
 assert.equal((await a.mutate(r,{kind:'save',expectedRevision:3,offer:live})).status,'ok');
 const encode=(v:unknown):any=>typeof v==='string'?{stringValue:v}:typeof v==='number'?{integerValue:String(v)}:typeof v==='boolean'?{booleanValue:v}:Array.isArray(v)?{arrayValue:{values:v.map(encode)}}:{mapValue:{fields:Object.fromEntries(Object.entries(v as object).map(([k,x])=>[k,encode(x)]))}};
 const put=async(p:string,data:Record<string,unknown>)=>{const response=await fetch(root+'/'+p,{method:'PATCH',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify({fields:Object.fromEntries(Object.entries(data).map(([k,v])=>[k,encode(v)]))})});assert.ok(response.ok,await response.text());};
 const order={id:'ord1',restaurantId:r,status:'open',version:1,discount:0,paidAmount:0,payments:[],items:[{itemId:'i1',productId:'p1',unitPrice:10000,quantity:2,kitchenStatus:'draft'}]};
 await put('restaurants/'+r+'/orders/ord1',order);
 await put('restaurants/'+r+'/products/p1',{id:'p1',restaurantId:r,available:true,deleted:false,price:99999});
 calls.length=0;const quote=await a.quote(r,'ord1','lunch');assert.equal(quote.status,'ok');if(quote.status==='ok'){assert.equal(quote.quote.discountCop,2000);assert.equal(quote.quote.matchedBaseCop,20000);}assert.equal(calls.length,4);
 await put('restaurants/'+r+'/products/p1',{id:'p1',restaurantId:r,available:false,deleted:false});
 assert.equal((await a.quote(r,'ord1','lunch')).status,'invalid');
 await put('restaurants/'+r+'/products/p1',{id:'p1',restaurantId:r,available:true,deleted:false});
 await put('restaurants/'+r+'/orders/ord1',{...order,paidAmount:1});
 assert.equal((await a.quote(r,'ord1','lunch')).status,'invalid');
 await billing(Date.now()-1000);assert.equal((await a.quote(r,'ord1','lunch')).status,'expired');

 // Atomic application/removal on a real emulator document; the original order items stay intact.
 await billing(Date.now()+3600000);
 await put('restaurants/'+r,{id:r,taxRate:0,incRate:8});
 const fullOrder={...order,status:'delivered',subtotal:20000,tax:1600,tip:0,total:21600,items:[{...order.items[0],kitchenStatus:'delivered',variantPrice:0,addons:[]}]};
 await put('restaurants/'+r+'/orders/ord1',fullOrder);
 const current=await a.quote(r,'ord1','lunch');assert.equal(current.status,'ok');if(current.status!=='ok')throw new Error('Missing quote');
 assert.equal((await a.changeOrderOffer(r,'ord1',{kind:'apply',quote:{...current.quote,discountCop:9999}})).status,'conflict');
 await put('restaurants/'+r+'/orders/ord1',{...fullOrder,status:'preparing'});
 assert.equal((await a.changeOrderOffer(r,'ord1',{kind:'apply',quote:current.quote})).status,'invalid');
 await put('restaurants/'+r+'/orders/ord1',{...fullOrder,items:[{...fullOrder.items[0],kitchenStatus:'draft'}]});
 assert.equal((await a.changeOrderOffer(r,'ord1',{kind:'apply',quote:current.quote})).status,'invalid');
 await put('restaurants/'+r+'/orders/ord1',fullOrder);
 const pair=await Promise.all([a.changeOrderOffer(r,'ord1',{kind:'apply',quote:current.quote}),b.changeOrderOffer(r,'ord1',{kind:'apply',quote:current.quote})]);
 assert.equal(pair.filter(x=>x.status==='ok').length,1);
 const applied=pair.find(x=>x.status==='ok');if(applied?.status!=='ok')throw new Error('Apply failed');
 assert.equal(applied.totals.discount,2000);assert.equal(applied.totals.total,19440);assert.equal(applied.version,2);
 const readOrder=async()=>{const res=await fetch(root+'/restaurants/'+r+'/orders/ord1',{headers:{Authorization:'Bearer owner'}});assert.ok(res.ok);return (await res.json()).fields;};
 const stored=await readOrder();assert.ok(stored.appliedMenuOffer);assert.equal(stored.items.arrayValue.values.length,1);assert.equal(stored.version.integerValue,'2');
 assert.equal((await a.changeOrderOffer(r,'ord1',{kind:'remove',expectedVersion:1})).status,'conflict');
 const removal=await a.changeOrderOffer(r,'ord1',{kind:'remove',expectedVersion:2});assert.equal(removal.status,'ok');if(removal.status==='ok')assert.equal(removal.totals.total,21600);
 assert.equal((await readOrder()).appliedMenuOffer,undefined);
 await billing(Date.now()-1000);assert.equal((await a.changeOrderOffer(r,'ord1',{kind:'apply',quote:current.quote})).status,'expired');

 // Recover after ambiguous timeout: fence original version and reject any delayed apply.
 await billing(Date.now()+3600000);
 await put('restaurants/'+r+'/orders/ord1',fullOrder);
 const delayed=await a.quote(r,'ord1','lunch');if(delayed.status!=='ok')throw new Error('Missing quote');
 const recovered=await b.recoverOrderOffer(r,'ord1',{kind:'apply',quote:delayed.quote});
 assert.equal(recovered.status,'ok');if(recovered.status==='ok'){assert.equal(recovered.outcome,'fenced');assert.equal(recovered.version,2);}
 assert.equal((await a.changeOrderOffer(r,'ord1',{kind:'apply',quote:delayed.quote})).status,'conflict');
 assert.equal((await readOrder()).discount.integerValue,'0');
 const fresh=await a.quote(r,'ord1','lunch');if(fresh.status!=='ok')throw new Error('Missing quote');
 assert.equal((await a.changeOrderOffer(r,'ord1',{kind:'apply',quote:fresh.quote})).status,'ok');
 const found=await b.recoverOrderOffer(r,'ord1',{kind:'apply',quote:fresh.quote});
 assert.equal(found.status,'ok');if(found.status==='ok')assert.equal(found.outcome,'applied');
 assert.equal((await b.recoverOrderOffer(other,'ord1',{kind:'apply',quote:fresh.quote})).status,'invalid');

 // Removal permits must be based on an actual unpaid promotional order.
 assert.equal(await a.canAuthorizeRemoval(r,'ord1',fresh.quote.orderVersion+1),true);
 assert.equal(await a.canAuthorizeRemoval(r,'ord1',fresh.quote.orderVersion),false);
 assert.equal(await a.canAuthorizeRemoval(other,'ord1',fresh.quote.orderVersion+1),false);
 const removedAgain=await a.changeOrderOffer(r,'ord1',{kind:'remove',expectedVersion:fresh.quote.orderVersion+1});
 assert.equal(removedAgain.status,'ok');
 assert.equal(await a.canAuthorizeRemoval(r,'ord1',fresh.quote.orderVersion+2),false);

 // Exclusive claim: two independent server instances, same order, distinct cashiers.
 const claimQuote=await a.quote(r,'ord1','lunch');if(claimQuote.status!=='ok')throw new Error('Missing quote');
 const claimApplied=await a.changeOrderOffer(r,'ord1',{kind:'apply',quote:claimQuote.quote});if(claimApplied.status!=='ok')throw new Error('Missing applied offer');
 const expiry=Date.now()+3600000;
 await put('_platformCommercialV2/config/restaurants/'+r,{proExpiresAtMs:expiry,proRevoked:false,authorizedDevices:{dev1:'cashier1',dev2:'cashier2'}});
 for(const [uid,deviceId] of [['cashier1','dev1'],['cashier2','dev2']]){
  await put('restaurants/'+r+'/members/'+uid,{status:'active',role:'cajero'});
  await put('_platformCommercialV2/config/restaurants/acct_'+uid,{payload:JSON.stringify({accountSession:{uid,deviceId,restaurantId:r,generation:1,authTimeSec:123,expiresAtMs:expiry}})});
 }
 await put('restaurants/'+r+'/cashSessions/cash1',{id:'cash1',restaurantId:r,status:'open',version:1,expectedCash:100000,totalSales:0,movements:[]});
 const input={restaurantId:r,orderId:'ord1',uid:'cashier1',attemptId:'attempt1',cashSessionId:'cash1',orderVersion:claimApplied.version};
 const otherInput={...input,uid:'cashier2',attemptId:'attempt2'};
 const session={deviceId:'dev1',generation:1,authTimeSec:123},otherSession={...session,deviceId:'dev2'};
 assert.equal((await a.acquireCheckoutClaim(input,{...session,generation:2})).status,'forbidden');
 assert.equal((await a.acquireCheckoutClaim(input,otherSession)).status,'forbidden');
 assert.equal((await a.acquireCheckoutClaim({...input,orderVersion:1},session)).status,'invalid');
 await put('restaurants/'+r+'/cashSessions/cash1',{id:'cash1',restaurantId:r,status:'closed'});
 assert.equal((await a.acquireCheckoutClaim(input,session)).status,'invalid');
 await put('restaurants/'+r+'/cashSessions/cash1',{id:'cash1',restaurantId:r,status:'open',version:1,expectedCash:100000,totalSales:0,movements:[]});
 const claims=await Promise.all([a.acquireCheckoutClaim(input,session),b.acquireCheckoutClaim(otherInput,otherSession)]);
 assert.equal(claims.filter(x=>x.status==='ok').length,1);
 assert.equal(claims.filter(x=>x.status==='conflict').length,1);
 const winner=claims[0].status==='ok'?input:otherInput, winnerSession=winner.uid===input.uid?session:otherSession;
 const retry=await b.acquireCheckoutClaim(winner,winnerSession);
 assert.equal(retry.status,'ok');
 if(retry.status==='ok')assert.deepEqual(retry.claim,claims.find(x=>x.status==='ok')?.claim);

 // A live claim must block other privileged server paths as well as clients.
 assert.equal(await a.canAuthorizeRemoval(r,'ord1',claimApplied.version),false);
 assert.equal((await a.changeOrderOffer(r,'ord1',{kind:'remove',expectedVersion:claimApplied.version})).status,'conflict');
 assert.equal((await b.recoverOrderOffer(r,'ord1',{kind:'remove',expectedVersion:claimApplied.version})).status,'conflict');
 assert.equal((await readOrder()).version.integerValue,String(claimApplied.version));
 assert.ok((await readOrder()).appliedMenuOffer);

 // A legitimately renewed session still cannot reuse a claim from the old epoch.
 const renewed={...winnerSession,generation:2,authTimeSec:124};
 await put('_platformCommercialV2/config/restaurants/acct_'+winner.uid,{payload:JSON.stringify({accountSession:{uid:winner.uid,deviceId:renewed.deviceId,restaurantId:r,generation:renewed.generation,authTimeSec:renewed.authTimeSec,expiresAtMs:expiry}})});
 assert.equal((await a.acquireCheckoutClaim(winner,winnerSession)).status,'forbidden');
 assert.equal((await a.acquireCheckoutClaim(winner,renewed)).status,'conflict');
 await put('_platformCommercialV2/config/restaurants/acct_'+winner.uid,{payload:JSON.stringify({accountSession:{uid:winner.uid,deviceId:winnerSession.deviceId,restaurantId:r,generation:winnerSession.generation,authTimeSec:winnerSession.authTimeSec,expiresAtMs:expiry}})});
 await put('restaurants/'+r+'/members/'+winner.uid,{status:'revoked',role:'cajero'});
 assert.equal((await a.acquireCheckoutClaim(winner,winnerSession)).status,'forbidden');
 await billing(Date.now()-1000);
 assert.equal((await a.acquireCheckoutClaim(winner,winnerSession)).status,'expired');

 // Restore valid commercial state; settle the original reservation exactly once.
 await put('_platformCommercialV2/config/restaurants/'+r,{proExpiresAtMs:Date.now()+3600000,proRevoked:false,authorizedDevices:{dev1:'cashier1',dev2:'cashier2'}});
 await put('restaurants/'+r+'/members/'+winner.uid,{status:'active',role:'cajero'});
 await put('restaurants/'+r,{id:r,taxRate:0,incRate:8,paymentMethods:[{id:'cash',name:'Efectivo',enabled:true,isCash:true}]});
 const payment={tip:0,payments:[{paymentId:'settlement1',methodId:'cash',amount:claimApplied.totals.total,receivedAmount:claimApplied.totals.total}]};
 const loser=winner.uid===input.uid?otherInput:input,loserSession=winner.uid===input.uid?otherSession:session;
 assert.equal((await a.settleCheckoutClaim(loser,loserSession,payment)).status,'conflict');
 assert.equal((await a.settleCheckoutClaim(winner,winnerSession,{...payment,payments:[{...payment.payments[0],amount:1}]})).status,'invalid');
 const settled=await Promise.all([a.settleCheckoutClaim(winner,winnerSession,payment),b.settleCheckoutClaim(winner,winnerSession,payment)]);
 assert.ok(settled.every(x=>x.status==='ok'));
 assert.equal(settled.filter(x=>x.status==='ok'&&!x.duplicate).length,1);
 assert.equal(settled.filter(x=>x.status==='ok'&&x.duplicate).length,1);
 const paid=await readOrder();assert.equal(paid.status.stringValue,'paid');assert.equal(paid.paidAmount.integerValue,String(claimApplied.totals.total));assert.equal(paid.payments.arrayValue.values.length,1);
 const get=async(p:string)=>fetch(root+'/'+p,{headers:{Authorization:'Bearer owner'}});
 const cashResponse=await get('restaurants/'+r+'/cashSessions/cash1');assert.ok(cashResponse.ok);const cashFields=(await cashResponse.json()).fields;
 assert.equal(cashFields.totalSales.integerValue,String(claimApplied.totals.total));assert.equal(cashFields.expectedCash.integerValue,String(100000+claimApplied.totals.total));
 assert.equal((await get('_proCheckoutClaims/'+r+'/orders/ord1')).status,404);
 assert.ok((await get('_proCheckoutReceipts/'+r+'/orders/ord1')).ok);
 assert.equal((await a.settleCheckoutClaim(winner,winnerSession,{...payment,tip:1})).status,'conflict');

 // A separate promotional table order exercises the complete atomic write set.
 const tableOrderId='ord_table',tableId='table1';
 await put('restaurants/'+r+'/orders/'+tableOrderId,{...fullOrder,id:tableOrderId,tableId,orderType:'dine_in'});
 await put('restaurants/'+r+'/tables/'+tableId,{id:tableId,restaurantId:r,currentOrderId:tableOrderId,status:'pending_payment',guestCount:2,occupiedAt:1,deleted:false,version:1});
 const tableQuote=await a.quote(r,tableOrderId,'lunch');if(tableQuote.status!=='ok')throw new Error('Missing table quote');
 const tableOffer=await a.changeOrderOffer(r,tableOrderId,{kind:'apply',quote:tableQuote.quote});if(tableOffer.status!=='ok')throw new Error('Missing table offer');
 const tableAttempt={...winner,orderId:tableOrderId,orderVersion:tableOffer.version,attemptId:'tableattempt'};
 assert.equal((await a.acquireCheckoutClaim(tableAttempt,winnerSession)).status,'ok');
 const lockPath='_proCheckoutClaims/'+r+'/cashLocks/cash1';
 const lockFields=(await (await get(lockPath)).json()).fields;
 assert.deepEqual(lockFields.orderIds.arrayValue.values.map((x:any)=>x.stringValue),[tableOrderId]);
 // A second active claim in the same shift must survive settlement of the first.
 const secondId='ord_second';
 await put('restaurants/'+r+'/orders/'+secondId,{...fullOrder,id:secondId,orderType:'direct'});
 const secondQuote=await a.quote(r,secondId,'lunch');if(secondQuote.status!=='ok')throw new Error('Missing second quote');
 const secondOffer=await a.changeOrderOffer(r,secondId,{kind:'apply',quote:secondQuote.quote});if(secondOffer.status!=='ok')throw new Error('Missing second offer');
 const secondAttempt={...winner,orderId:secondId,orderVersion:secondOffer.version,attemptId:'secondattempt'};
 assert.equal((await a.acquireCheckoutClaim(secondAttempt,winnerSession)).status,'ok');

 const tablePayment={tip:0,payments:[{paymentId:'tablepayment',methodId:'cash',amount:tableOffer.totals.total,receivedAmount:tableOffer.totals.total}]};
 await put('restaurants/'+r+'/tables/'+tableId,{id:tableId,restaurantId:r,currentOrderId:'different',status:'occupied',deleted:false,version:2});
 assert.equal((await a.settleCheckoutClaim(tableAttempt,winnerSession,tablePayment)).status,'invalid');
 assert.ok((await get('_proCheckoutClaims/'+r+'/orders/'+tableOrderId)).ok);
 assert.equal((await get('_proCheckoutReceipts/'+r+'/orders/'+tableOrderId)).status,404);
 assert.equal((await (await get('restaurants/'+r+'/cashSessions/cash1')).json()).fields.totalSales.integerValue,String(claimApplied.totals.total));
 await put('restaurants/'+r+'/tables/'+tableId,{id:tableId,restaurantId:r,currentOrderId:tableOrderId,status:'pending_payment',guestCount:2,occupiedAt:1,deleted:false,version:3});
 const tableSettled=await a.settleCheckoutClaim(tableAttempt,winnerSession,tablePayment);assert.equal(tableSettled.status,'ok');
 const tableFields=(await (await get('restaurants/'+r+'/tables/'+tableId)).json()).fields;
 assert.equal(tableFields.status.stringValue,'available');assert.equal(tableFields.currentOrderId,undefined);assert.equal(tableFields.guestCount,undefined);assert.equal(tableFields.occupiedAt,undefined);
 assert.equal((await (await get('restaurants/'+r+'/orders/'+tableOrderId)).json()).fields.status.stringValue,'paid');
 assert.equal((await (await get('restaurants/'+r+'/cashSessions/cash1')).json()).fields.totalSales.integerValue,String(claimApplied.totals.total+tableOffer.totals.total));
 assert.equal((await get('_proCheckoutClaims/'+r+'/orders/'+tableOrderId)).status,404);
 assert.ok((await get('_proCheckoutReceipts/'+r+'/orders/'+tableOrderId)).ok);

 const remainingLock=(await (await get(lockPath)).json()).fields;
 assert.deepEqual(remainingLock.orderIds.arrayValue.values.map((x:any)=>x.stringValue),[secondId]);
 // Owner can inspect settled and pending claims without renewing Pro.
 const owner='owner_recovery',ownerSession={deviceId:'ownerdev',generation:2,authTimeSec:456};
 await put('restaurants/'+r,{id:r,ownerId:owner,taxRate:0,incRate:8,paymentMethods:[{id:'cash',name:'Efectivo',enabled:true,isCash:true}]});
 await put('restaurants/'+r+'/members/'+owner,{status:'active',role:'admin'});
 await put('_platformCommercialV2/config/restaurants/acct_'+owner,{payload:JSON.stringify({accountSession:{uid:owner,deviceId:ownerSession.deviceId,restaurantId:r,generation:ownerSession.generation,authTimeSec:ownerSession.authTimeSec,expiresAtMs:expiry}})});
 await put('_platformCommercialV2/config/restaurants/'+r,{proExpiresAtMs:Date.now()-1000,proRevoked:false,authorizedDevices:{dev1:'cashier1',dev2:'cashier2'}});
 const inspected=await a.inspectCheckoutRecovery(r,tableOrderId,owner,ownerSession);
 assert.equal(inspected.status,'ok');if(inspected.status==='ok')assert.equal(inspected.outcome,'settled');
 const pendingReview=await b.inspectCheckoutRecovery(r,secondId,owner,ownerSession);
 assert.equal(pendingReview.status,'ok');if(pendingReview.status==='ok')assert.equal(pendingReview.outcome,'pending_review');
 assert.equal((await a.inspectCheckoutRecovery(r,secondId,winner.uid,winnerSession)).status,'forbidden');
 assert.equal((await a.inspectCheckoutRecovery(r,secondId,owner,{...ownerSession,generation:1})).status,'forbidden');
 assert.ok((await get(lockPath)).ok);assert.ok((await get('_proCheckoutClaims/'+r+'/orders/'+secondId)).ok);
 await put('_platformCommercialV2/config/restaurants/'+r,{proExpiresAtMs:Date.now()+3600000,proRevoked:false,authorizedDevices:{dev1:'cashier1',dev2:'cashier2'}});
 const secondPayment={tip:0,payments:[{paymentId:'secondpayment',methodId:'cash',amount:secondOffer.totals.total,receivedAmount:secondOffer.totals.total}]};
 assert.equal((await a.settleCheckoutClaim(secondAttempt,winnerSession,secondPayment)).status,'ok');
 assert.equal((await get(lockPath)).status,404);

 // Explicit owner-attested release, including expiry, concurrent retry and fencing.
 const releaseId='ord_release';
 await put('restaurants/'+r+'/orders/'+releaseId,{...fullOrder,id:releaseId,orderType:'direct'});
 const releaseQuote=await a.quote(r,releaseId,'lunch');if(releaseQuote.status!=='ok')throw new Error('Missing release quote');
 const releaseOffer=await a.changeOrderOffer(r,releaseId,{kind:'apply',quote:releaseQuote.quote});if(releaseOffer.status!=='ok')throw new Error('Missing release offer');
 const releaseAttempt={...winner,orderId:releaseId,orderVersion:releaseOffer.version,attemptId:'releaseattempt'};
 assert.equal((await a.acquireCheckoutClaim(releaseAttempt,winnerSession)).status,'ok');
 const releaseInput={attemptId:releaseAttempt.attemptId,expectedVersion:releaseOffer.version,noMoneyReceived:true as const,reason:'Verificado con cajero: no se recibió dinero.'};
 const cashBefore=(await (await get('restaurants/'+r+'/cashSessions/cash1')).json()).fields;
 assert.equal((await a.releaseCheckoutWithoutPayment(r,releaseId,winner.uid,winnerSession,releaseInput)).status,'forbidden');
 assert.equal((await a.releaseCheckoutWithoutPayment(r,releaseId,owner,ownerSession,{...releaseInput,reason:'no'})).status,'invalid');
 assert.equal((await a.releaseCheckoutWithoutPayment(r,releaseId,owner,ownerSession,{...releaseInput,expectedVersion:releaseOffer.version+1})).status,'conflict');
 await put('_platformCommercialV2/config/restaurants/'+r,{proExpiresAtMs:Date.now()-1000,proRevoked:false,authorizedDevices:{dev1:'cashier1',dev2:'cashier2'}});
 const released=await Promise.all([a.releaseCheckoutWithoutPayment(r,releaseId,owner,ownerSession,releaseInput),b.releaseCheckoutWithoutPayment(r,releaseId,owner,ownerSession,releaseInput)]);
 assert.ok(released.every(x=>x.status==='ok'));
 assert.equal(released.filter(x=>x.status==='ok'&&!x.duplicate).length,1);
 assert.equal(released.filter(x=>x.status==='ok'&&x.duplicate).length,1);
 const afterRelease=(await (await get('restaurants/'+r+'/orders/'+releaseId)).json()).fields;
 assert.equal(afterRelease.version.integerValue,String(releaseOffer.version+1));assert.equal(afterRelease.paidAmount.integerValue,'0');assert.equal(afterRelease.status.stringValue,'delivered');
 assert.deepEqual((await (await get('restaurants/'+r+'/cashSessions/cash1')).json()).fields,cashBefore);
 assert.equal((await get(lockPath)).status,404);
 assert.equal((await get('_proCheckoutClaims/'+r+'/orders/'+releaseId)).status,404);
 assert.ok((await get('_proCheckoutRecoveryAudit/'+r+'/orders/'+releaseId+'/attempts/releaseattempt')).ok);
 assert.equal((await a.releaseCheckoutWithoutPayment(r,releaseId,owner,ownerSession,{...releaseInput,reason:'Otro motivo de liberación.'})).status,'conflict');
 const releasedSnapshot=await b.checkoutRecoverySnapshots(r,releaseId,owner,ownerSession,{attemptId:releaseAttempt.attemptId,kind:'released'});
 assert.equal(releasedSnapshot.status,'ok');
 if(releasedSnapshot.status==='ok'&&releasedSnapshot.kind==='released'){assert.equal(releasedSnapshot.order.version,releaseOffer.version+1);assert.equal(releasedSnapshot.order.paidAmount,0);assert.equal(releasedSnapshot.audit.attemptId,releaseAttempt.attemptId);}
 else assert.fail('Expected release snapshot');
 assert.equal((await b.checkoutRecoverySnapshots(r,releaseId,winner.uid,winnerSession,{attemptId:releaseAttempt.attemptId,kind:'released'})).status,'forbidden');
 assert.equal((await b.checkoutRecoverySnapshots(r,releaseId,owner,ownerSession,{attemptId:'wrong',kind:'released'})).status,'conflict');

 await put('_platformCommercialV2/config/restaurants/'+r,{proExpiresAtMs:Date.now()+3600000,proRevoked:false,authorizedDevices:{dev1:'cashier1',dev2:'cashier2'}});
 const delayedPayment={tip:0,payments:[{paymentId:'latepayment',methodId:'cash',amount:releaseOffer.totals.total,receivedAmount:releaseOffer.totals.total}]};
 assert.equal((await a.settleCheckoutClaim(releaseAttempt,winnerSession,delayedPayment)).status,'conflict');
 assert.equal((await a.acquireCheckoutClaim(releaseAttempt,winnerSession)).status,'conflict');
 assert.equal((await a.acquireCheckoutClaim({...releaseAttempt,orderVersion:releaseOffer.version+1},winnerSession)).status,'conflict');
 assert.equal((await a.acquireCheckoutClaim({...releaseAttempt,attemptId:'freshattempt',orderVersion:releaseOffer.version+1},winnerSession)).status,'ok');

 // Recovery of money already received: original cashier unavailable, owner on another session.
 const freshAttempt={...releaseAttempt,attemptId:'freshattempt',orderVersion:releaseOffer.version+1};
 const ownerAttempt={...freshAttempt,uid:owner};
 const evidence={moneyReceived:true as const,reason:'Dinero recibido y verificado por el propietario.'};
 const recoveryPayment={tip:0,payments:[{paymentId:'recoveredpayment',methodId:'cash',amount:releaseOffer.totals.total,receivedAmount:releaseOffer.totals.total}]};
 assert.equal((await a.settleCheckoutClaim(freshAttempt,winnerSession,recoveryPayment,evidence)).status,'forbidden');
 assert.equal((await a.settleCheckoutClaim(ownerAttempt,{...ownerSession,generation:1},recoveryPayment,evidence)).status,'forbidden');
 assert.equal((await a.settleCheckoutClaim(ownerAttempt,ownerSession,recoveryPayment,{...evidence,reason:'no'})).status,'invalid');
 await put('restaurants/'+r+'/members/'+winner.uid,{status:'revoked',role:'cajero'});
 await put('_platformCommercialV2/config/restaurants/'+r,{proExpiresAtMs:Date.now()-1000,proRevoked:false,authorizedDevices:{}});
 const beforeRecovered=(await (await get('restaurants/'+r+'/cashSessions/cash1')).json()).fields;
 assert.equal((await a.settleCheckoutClaim(freshAttempt,winnerSession,recoveryPayment)).status,'expired');
 assert.equal((await a.settleCheckoutClaim({...ownerAttempt,attemptId:'wrong'},ownerSession,recoveryPayment,evidence)).status,'conflict');
 const recoveredPayments=await Promise.all([a.settleCheckoutClaim(ownerAttempt,ownerSession,recoveryPayment,evidence),b.settleCheckoutClaim(ownerAttempt,ownerSession,recoveryPayment,evidence)]);
 assert.ok(recoveredPayments.every(x=>x.status==='ok'));
 assert.equal(recoveredPayments.filter(x=>x.status==='ok'&&!x.duplicate).length,1);
 assert.equal(recoveredPayments.filter(x=>x.status==='ok'&&x.duplicate).length,1);
 const recoveredOrder=(await (await get('restaurants/'+r+'/orders/'+releaseId)).json()).fields;
 assert.equal(recoveredOrder.status.stringValue,'paid');assert.equal(recoveredOrder.payments.arrayValue.values.length,1);
 const recoveredCash=(await (await get('restaurants/'+r+'/cashSessions/cash1')).json()).fields;
 assert.equal(Number(recoveredCash.totalSales.integerValue),Number(beforeRecovered.totalSales.integerValue)+releaseOffer.totals.total);
 const recoveredReceipt=(await (await get('_proCheckoutReceipts/'+r+'/orders/'+releaseId)).json()).fields;
 assert.equal(recoveredReceipt.uid.stringValue,winner.uid);assert.equal(recoveredReceipt.recoveredBy.stringValue,owner);
 assert.equal(recoveredReceipt.recoveryReason.stringValue,evidence.reason);
 assert.equal((await get(lockPath)).status,404);
 assert.equal((await a.settleCheckoutClaim(ownerAttempt,ownerSession,recoveryPayment,{...evidence,reason:'Motivo distinto de recuperación.'})).status,'conflict');

 const recoverySnapshot=await b.checkoutRecoverySnapshots(r,releaseId,owner,ownerSession,{attemptId:freshAttempt.attemptId,kind:'settled'});
 assert.equal(recoverySnapshot.status,'ok');
 if(recoverySnapshot.status==='ok'&&recoverySnapshot.kind==='settled'){
  assert.equal(recoverySnapshot.order.status,'paid');assert.equal(recoverySnapshot.receipt.recoveredBy,owner);
  assert.equal(recoverySnapshot.receipt.uid,winner.uid);assert.ok(recoverySnapshot.cash.appliedPaymentIds?.includes('recoveredpayment'));assert.equal(recoverySnapshot.table,null);
 }else assert.fail('Expected settled snapshot');
 assert.equal((await b.checkoutRecoverySnapshots(r,releaseId,winner.uid,winnerSession,{attemptId:freshAttempt.attemptId,kind:'settled'})).status,'forbidden');
 assert.equal((await b.checkoutRecoverySnapshots(r,releaseId,owner,{...ownerSession,generation:1},{attemptId:freshAttempt.attemptId,kind:'settled'})).status,'forbidden');
 assert.equal((await b.checkoutRecoverySnapshots(r,releaseId,owner,ownerSession,{attemptId:'wrong',kind:'settled'})).status,'conflict');
 assert.equal((await b.checkoutRecoverySnapshots(r,releaseId,owner,ownerSession,{attemptId:releaseAttempt.attemptId,kind:'released'})).status,'conflict');
 // Origin recovery is read-only, requires active Pro, exact original device and active membership.
 assert.equal((await b.checkoutRecoverySnapshots(r,releaseId,winner.uid,winnerSession,{attemptId:freshAttempt.attemptId,kind:'resolved',origin:true})).status,'forbidden');
 await put('restaurants/'+r+'/members/'+winner.uid,{status:'active',role:'cajero'});
 await put('_platformCommercialV2/config/restaurants/'+r,{proExpiresAtMs:Date.now()+3600000,proRevoked:false,authorizedDevices:{dev1:'cashier1',dev2:'cashier2'}});
 const originSnapshot=await b.checkoutRecoverySnapshots(r,releaseId,winner.uid,winnerSession,{attemptId:freshAttempt.attemptId,kind:'resolved',origin:true});
 assert.equal(originSnapshot.status,'ok');
 if(originSnapshot.status==='ok'&&originSnapshot.kind==='settled'){assert.equal(originSnapshot.receipt.recoveredBy,owner);assert.equal(originSnapshot.order.status,'paid');}
 else assert.fail('Expected origin resolution');
 assert.equal((await b.checkoutRecoverySnapshots(r,releaseId,winner.uid,{...winnerSession,deviceId:'foreign'},{attemptId:freshAttempt.attemptId,kind:'resolved',origin:true})).status,'forbidden');
 assert.equal((await b.checkoutRecoverySnapshots(r,releaseId,winner.uid,winnerSession,{attemptId:'wrong',kind:'resolved',origin:true})).status,'conflict');
 assert.deepEqual((await (await get('restaurants/'+r+'/cashSessions/cash1')).json()).fields,recoveredCash);
 const recoveredInspection=await a.inspectCheckoutRecovery(r,releaseId,owner,ownerSession);
 assert.equal(recoveredInspection.status,'ok');if(recoveredInspection.status==='ok')assert.equal(recoveredInspection.outcome,'settled');






 // A missing server attempt is ambiguous: inspection must not authorize
 // either releasing the order or inventing a new settlement.
 const unconfirmedId='ord_unconfirmed';
 await put('restaurants/'+r+'/orders/'+unconfirmedId,{...fullOrder,id:unconfirmedId,orderType:'direct'});
 const unconfirmedQuote=await a.quote(r,unconfirmedId,'lunch');if(unconfirmedQuote.status!=='ok')throw new Error('Missing unconfirmed quote');
 const unconfirmedOffer=await a.changeOrderOffer(r,unconfirmedId,{kind:'apply',quote:unconfirmedQuote.quote});if(unconfirmedOffer.status!=='ok')throw new Error('Missing unconfirmed offer');
 const unconfirmed=await a.inspectCheckoutRecovery(r,unconfirmedId,owner,ownerSession);
 assert.equal(unconfirmed.status,'ok');
 if(unconfirmed.status==='ok')assert.equal(unconfirmed.outcome,'unconfirmed');
 const missingAttempt={...winner,uid:owner,orderId:unconfirmedId,orderVersion:unconfirmedOffer.version,attemptId:'missingattempt'};
 assert.equal((await a.releaseCheckoutWithoutPayment(r,unconfirmedId,owner,ownerSession,{attemptId:'missingattempt',expectedVersion:unconfirmedOffer.version,noMoneyReceived:true,reason:'No existe intento verificable.'})).status,'conflict');
 assert.equal((await a.settleCheckoutClaim(missingAttempt,ownerSession,{tip:0,payments:[{paymentId:'inventedpayment',methodId:'cash',amount:unconfirmedOffer.totals.total,receivedAmount:unconfirmedOffer.totals.total}]},{moneyReceived:true,reason:'No existe intento verificable.'})).status,'conflict');
});
