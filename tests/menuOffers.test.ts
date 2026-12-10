import {canApplyPromotionAtCheckout,promotionalPaymentTotals} from '../src/utils/menuOffers';
import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileOrderOfferResponse,canRequestOrderOfferChange,validateMenuOffer,isMenuOfferActive,quoteMenuOffer,applyMenuOfferAction,quoteOrderMenuOffer,sameOrderOfferQuote,freezeMenuOffer,canKeepAppliedMenuOffer,offerBasketKey,type MenuOffer} from '../src/utils/menuOffers';
import {calculateOrderTotals} from '../src/utils/currency';
import type {OrderItem} from '../src/types/models';
const nowMs=Date.parse('2026-12-10T17:00:00Z');
const offer:MenuOffer={id:'lunch',name:'Combo almuerzo',enabled:true,startDate:'2026-12-01',endDate:'2026-12-31',weekdays:[4],startMinute:720,endMinute:840,requirements:[{productId:'burger',quantity:1},{productId:'drink',quantity:1}],benefit:{kind:'combo',priceCop:18000}};
const item=(itemId:string,productId:string,unitPrice:number,quantity:number):OrderItem=>({itemId,productId,productName:productId,unitPrice,quantity,variantPrice:0,addons:[],batchNumber:1,kitchenStatus:'draft'});
const items=[item('a','burger',15000,2),item('b','drink',5000,2)];
const input={offer,items,nowMs,proExpiresAtMs:nowMs+3600000,proVerified:true,existingDiscountCop:0,paidAmountCop:0};
test('validates schedule and distinct combo requirements',()=>{
 assert.ok(validateMenuOffer(offer));assert.equal(validateMenuOffer({...offer,requirements:[offer.requirements[0],offer.requirements[0]]}),null);
 assert.equal(validateMenuOffer({...offer,endMinute:720}),null);
 assert.equal(validateMenuOffer({...offer,benefit:{kind:'percent',basisPoints:10001}}),null);
 assert.ok(isMenuOfferActive(offer,nowMs,nowMs+1,true));
 assert.equal(isMenuOfferActive(offer,nowMs+7200000,nowMs+9000000,true),false);
 assert.equal(isMenuOfferActive(offer,nowMs,nowMs,false),false);
});
test('combo quote repeats complete groups, excludes extras, and reuses tax calculation',()=>{
 const q=quoteMenuOffer(input)!;assert.equal(q.groups,2);assert.equal(q.discountCop,4000);
 const extra=[{...items[0],variantPrice:2000,addons:[{id:'x',name:'Extra',extraPrice:1000}]},items[1]];
 assert.equal(quoteMenuOffer({...input,items:extra})?.discountCop,4000);
 const total=calculateOrderTotals({items:extra,discount:q.discountCop,taxRate:0,incRate:8,tipAmount:0});
 assert.equal(total.subtotal,46000);assert.equal(total.total,45360);
 assert.equal(quoteMenuOffer({...input,items:[items[0]]}),null);
 assert.equal(quoteMenuOffer({...input,existingDiscountCop:1}),null);
 assert.equal(quoteMenuOffer({...input,paidAmountCop:1}),null);
 assert.equal(quoteMenuOffer({...input,proVerified:false}),null);
 assert.equal(quoteMenuOffer({...input,items:[items[0],{...items[1],kitchenStatus:'cancelled'}]}),null);
 assert.equal(quoteMenuOffer({...input,items:[...items,items[0]]}),null);
});
test('percent and fixed discounts bounded by eligible base',()=>{
 assert.equal(quoteMenuOffer({...input,offer:{...offer,benefit:{kind:'percent',basisPoints:1250}}})?.discountCop,5000);
 assert.equal(quoteMenuOffer({...input,offer:{...offer,benefit:{kind:'fixed',amountCop:99999}}})?.discountCop,40000);
 assert.equal(quoteMenuOffer({...input,offer:{...offer,benefit:{kind:'combo',priceCop:25000}}}),null);
});

test('offer revision prevents concurrent overwrite and handles identical retries',()=>{
 const first={kind:'save',offer,expectedRevision:0},a=applyMenuOfferAction([],first)!;
 assert.equal(a.records[0].revision,1);
 assert.equal(applyMenuOfferAction(a.records,first)?.duplicate,true);
 assert.equal(applyMenuOfferAction(a.records,{...first,offer:{...offer,name:'Different'}}),null);
 const next={kind:'save',offer:{...offer,enabled:false},expectedRevision:1};
 const b=applyMenuOfferAction(a.records,next)!;assert.equal(b.records[0].revision,2);assert.equal(b.records[0].offer.enabled,false);
 assert.equal(applyMenuOfferAction(b.records,first),null);
 assert.equal(applyMenuOfferAction(b.records,next)?.duplicate,true);
});

test('order quote binds tenant, version, offer revision, product availability and payment state',()=>{
 const order:import('../src/types/models').OrderRecord={id:'ord1',restaurantId:'r1',orderNumber:1,orderType:'dine_in',status:'open',items,subtotal:40000,discount:0,tax:0,tip:0,total:40000,paidAmount:0,payments:[],waiterId:'w',waiterName:'Mesero',openedAtMs:nowMs,updatedAtMs:nowMs,version:3};
 const context={record:{offer,revision:1},order,restaurantId:'r1',nowMs,proExpiresAtMs:nowMs+3600000,proVerified:true,availableProductIds:new Set(['burger','drink'])};
 const quote=quoteOrderMenuOffer(context)!;assert.equal(quote.discountCop,4000);assert.equal(quote.orderVersion,3);
 assert.ok(sameOrderOfferQuote(quote,quoteOrderMenuOffer(context)));
 assert.equal(sameOrderOfferQuote(quote,quoteOrderMenuOffer({...context,order:{...order,version:4}})),false);
 assert.equal(sameOrderOfferQuote(quote,quoteOrderMenuOffer({...context,record:{offer,revision:2}})),false);
 assert.equal(quoteOrderMenuOffer({...context,restaurantId:'other'}),null);
 assert.equal(quoteOrderMenuOffer({...context,availableProductIds:new Set(['burger'])}),null);
 assert.equal(quoteOrderMenuOffer({...context,order:{...order,status:'paid'}}),null);
 assert.equal(quoteOrderMenuOffer({...context,order:{...order,paidAmount:1}}),null);
 assert.equal(quoteOrderMenuOffer({...context,order:{...order,items:[items[0]],version:4}}),null);
 assert.equal(quoteOrderMenuOffer({...context,nowMs:nowMs+3600000}),null);
});

test('accepted offer freezes financial basket but allows kitchen progress and notes',()=>{
 const quote={...quoteMenuOffer(input)!,orderId:'ord1',orderVersion:3,offerRevision:1};
 const applied=freezeMenuOffer(quote,items,nowMs)!;
 assert.ok(canKeepAppliedMenuOffer(applied,items,4000));
 assert.ok(canKeepAppliedMenuOffer(applied,[...items].reverse().map(i=>({...i,kitchenStatus:'ready',notes:'Sin cebolla'})),4000));
 assert.equal(canKeepAppliedMenuOffer(applied,[items[0]],4000),false);
 assert.equal(canKeepAppliedMenuOffer(applied,[{...items[0],quantity:1},items[1]],4000),false);
 assert.equal(canKeepAppliedMenuOffer(applied,[{...items[0],kitchenStatus:'cancelled'},items[1]],4000),false);
 assert.equal(canKeepAppliedMenuOffer(applied,[{...items[0],unitPrice:1},items[1]],4000),false);
 assert.equal(canKeepAppliedMenuOffer(applied,[{...items[0],addons:[{id:'extra',name:'Extra',extraPrice:1000}]},items[1]],4000),false);
 assert.equal(canKeepAppliedMenuOffer(applied,items,3999),false);
 assert.equal(offerBasketKey([...items,items[0]]),null);
 assert.equal(canKeepAppliedMenuOffer(undefined,[items[0]],0),true);
});

test('promotion mutation preflight blocks pending order/table operations and conflicts',()=>{
 const order:import('../src/types/models').OrderRecord={id:'ord1',restaurantId:'r1',tableId:'t1',orderNumber:1,orderType:'dine_in',status:'open',items,subtotal:40000,discount:0,tax:0,tip:0,total:40000,paidAmount:0,payments:[],waiterId:'w',waiterName:'Mesero',openedAtMs:nowMs,updatedAtMs:nowMs,version:3};
 const state={order,restaurantId:'r1',online:true,syncEnabled:true,syncing:false,sessionActive:true,eligible:true,role:'admin',pendingEntityIds:new Set<string>(),conflicts:[]};
 assert.equal(canRequestOrderOfferChange(state),true);
 assert.equal(canRequestOrderOfferChange({...state,role:'mesero'}),false);
 assert.equal(canRequestOrderOfferChange({...state,syncing:true}),false);
 assert.equal(canRequestOrderOfferChange({...state,online:false}),false);
 assert.equal(canRequestOrderOfferChange({...state,restaurantId:'r2'}),false);
 assert.equal(canRequestOrderOfferChange({...state,pendingEntityIds:new Set(['ord1'])}),false);
 assert.equal(canRequestOrderOfferChange({...state,pendingEntityIds:new Set(['t1'])}),false);
 assert.equal(canRequestOrderOfferChange({...state,conflicts:[{entityId:'ord1',entityType:'order'}]}),false);
 assert.equal(canRequestOrderOfferChange({...state,order:{...order,paidAmount:1}}),false);
});

test('server promotion response reconciles only an unchanged order and valid totals',()=>{
 const order:import('../src/types/models').OrderRecord={id:'ord1',restaurantId:'r1',orderNumber:1,orderType:'dine_in',status:'open',items,subtotal:40000,discount:0,tax:0,tip:0,total:40000,paidAmount:0,payments:[],waiterId:'w',waiterName:'Mesero',openedAtMs:nowMs,updatedAtMs:nowMs,version:3};
 const quote={...quoteMenuOffer(input)!,orderId:order.id,orderVersion:3,offerRevision:1};
 const applied=freezeMenuOffer(quote,items,nowMs)!;
 const response={ok:true,version:4,totals:{subtotal:40000,discount:4000,ivaTax:0,incTax:0,tax:0,tip:0,total:36000},appliedMenuOffer:applied};
 const updated=reconcileOrderOfferResponse(order,3,response)!;
 assert.equal(updated.version,4);assert.equal(updated.total,36000);assert.deepEqual(updated.items,items);
 assert.equal(reconcileOrderOfferResponse({...order,version:4},3,response),null);
 assert.equal(reconcileOrderOfferResponse(updated,3,response),updated);
 assert.equal(reconcileOrderOfferResponse({...updated,version:5},3,response),null);
 assert.equal(reconcileOrderOfferResponse({...updated,appliedMenuOffer:{...applied,offerRevision:2}},3,response),null);
 assert.equal(reconcileOrderOfferResponse({...updated,total:35000},3,response),null);
 assert.equal(reconcileOrderOfferResponse({...order,paidAmount:1},3,response),null);
 assert.equal(reconcileOrderOfferResponse(order,3,{...response,totals:{...response.totals,total:1}}),null);
 assert.equal(reconcileOrderOfferResponse(order,3,{...response,appliedMenuOffer:null}),null);
 const remove={ok:true,version:5,totals:{...response.totals,discount:0,total:40000},appliedMenuOffer:null};
 const removed=reconcileOrderOfferResponse(updated,4,remove)!;assert.equal(removed.appliedMenuOffer,undefined);assert.equal(removed.total,40000);assert.equal(reconcileOrderOfferResponse(removed,4,remove),removed);
});

test('recovery permit binds user, tenant, order, operation and expiry',async()=>{
 const {issuePromotionRecoveryPermit,verifyPromotionRecoveryPermit}=await import('../server/menuOfferRepository');
 const secret='test-secret-not-for-production-1234567890',op={kind:'remove',expectedVersion:4};
 const permit=issuePromotionRecoveryPermit(secret,'u1','r1','o1',op,nowMs);
 const verify=(p:unknown=permit,u='u1',r='r1',o='o1',action:unknown=op,time=nowMs)=>verifyPromotionRecoveryPermit(secret,p,u,r,o,action,time);
 assert.equal(verify(),true);assert.equal(verify(permit,'u2'),false);assert.equal(verify(permit,'u1','r2'),false);assert.equal(verify(permit,'u1','r1','o2'),false);assert.equal(verify(permit,'u1','r1','o1',{...op,expectedVersion:5}),false);
 assert.equal(verify(permit+'x'),false);assert.equal(verify(permit,'u1','r1','o1',op,nowMs+31*86400000),false);
 assert.equal(verifyPromotionRecoveryPermit('',permit,'u1','r1','o1',op,nowMs),false);
 assert.equal(verifyPromotionRecoveryPermit(secret,permit,'u1','r1','o1',op,nowMs+31*86400000,true),true);
 assert.equal(verifyPromotionRecoveryPermit(secret,permit,'u2','r1','o1',op,nowMs+31*86400000,true),false);
 assert.equal(verifyPromotionRecoveryPermit(secret,permit,'u1','r1','o1',{...op,expectedVersion:5},nowMs+31*86400000,true),false);
 assert.equal(verifyPromotionRecoveryPermit(secret,permit,'u1','r1','o1',op,nowMs-1,true),false);
});

test('direct sales can apply promotion without kitchen; active kitchen orders cannot',()=>{
 assert.equal(canApplyPromotionAtCheckout({orderType:'direct',status:'open',items}),true);
 assert.equal(canApplyPromotionAtCheckout({orderType:'dine_in',status:'open',items}),false);
 assert.equal(canApplyPromotionAtCheckout({orderType:'direct',status:'preparing',items}),false);
 assert.equal(canApplyPromotionAtCheckout({orderType:'direct',status:'open',items:[{...items[0],kitchenStatus:'pending'}]}),false);
 assert.equal(canApplyPromotionAtCheckout({orderType:'takeaway',status:'delivered',items:items.map(i=>({...i,kitchenStatus:'delivered'}))}),true);
});
test('promotional checkout retains confirmed taxes even when configuration changes',()=>{
 const appliedMenuOffer=freezeMenuOffer({...quoteMenuOffer(input)!,orderId:'o1',orderVersion:1,offerRevision:1},items,nowMs)!;
 const order:import('../src/types/models').OrderRecord={id:'o1',restaurantId:'r1',orderNumber:1,orderType:'direct',status:'open',items,subtotal:40000,discount:4000,ivaTax:0,incTax:2880,tax:2880,tip:0,total:38880,paidAmount:0,payments:[],waiterId:'w',waiterName:'QA',openedAtMs:nowMs,updatedAtMs:nowMs,version:2,appliedMenuOffer};
 assert.deepEqual(promotionalPaymentTotals(order,1000),{subtotal:40000,discount:4000,ivaTax:0,incTax:2880,tax:2880,tip:1000,total:39880});
 assert.throws(()=>promotionalPaymentTotals({...order,tax:1},0));
});

test('stale promotional payment is a conflict before any remote cash update',async()=>{
 const {mergeOrderRecords}=await import('../src/utils/syncMerge');
 const appliedMenuOffer=freezeMenuOffer({...quoteMenuOffer(input)!,orderId:'o1',orderVersion:1,offerRevision:1},items,nowMs)!;
 const order:import('../src/types/models').OrderRecord={id:'o1',restaurantId:'r1',orderNumber:1,orderType:'direct',status:'open',items,subtotal:40000,discount:4000,ivaTax:0,incTax:0,tax:0,tip:0,total:36000,paidAmount:0,payments:[],waiterId:'w',waiterName:'QA',openedAtMs:nowMs,updatedAtMs:nowMs,version:2,appliedMenuOffer};
 const payment={paymentId:'p1',methodId:'cash',methodName:'Efectivo',amount:18000,receivedAmount:18000,changeAmount:0,tipAmount:0,paidAtMs:nowMs,cashierId:'w',cashierName:'QA'};
 const local={...order,version:3,payments:[payment],paidAmount:18000};
 assert.equal(mergeOrderRecords(local,order,0,0,2,'admin').conflictReason,null);
 const remote={...order,version:3,payments:[{...payment,paymentId:'p2'}],paidAmount:18000};
 const conflict=mergeOrderRecords(local,remote,0,0,2,'admin');
 assert.ok(conflict.conflictReason);assert.deepEqual(conflict.resolved,remote);
 assert.equal(mergeOrderRecords(local,{...local,version:4},0,0,2,'admin').conflictReason,null);
});

test('promotional checkout rejects missing/closed cash, moved or freed tables before financial writes',async()=>{
 const {promotionalCheckoutConflict}=await import('../src/utils/menuOffers');
 const valid={orderId:'o1',localTableId:'t1',remoteTableId:'t1',cashSessionId:'c1',cashExists:true,cashOpen:true,releaseTableId:'t1',tableExists:true,tableOrderId:'o1'};
 assert.equal(promotionalCheckoutConflict(valid),'');
 for(const patch of [{cashExists:false},{cashOpen:false},{remoteTableId:'t2'},{tableExists:false},{tableOrderId:'o2'},{tableOrderId:undefined},{releaseTableId:'t2'}])assert.ok(promotionalCheckoutConflict({...valid,...patch}));
 assert.equal(promotionalCheckoutConflict({...valid,releaseTableId:undefined,tableExists:false,tableOrderId:undefined}),'');
 assert.equal(promotionalCheckoutConflict({orderId:'o1',cashExists:false,cashOpen:false,tableExists:false}),'');
});


test('checkout reservation is scoped, idempotent and never expires automatically',async()=>{
 const {planPromotionalCheckoutClaim:plan}=await import('../server/menuOfferRepository');
 const input={restaurantId:'rest1',orderId:'order1',uid:'cashier1',attemptId:'attempt1',cashSessionId:'cash1',orderVersion:3,deviceId:'device1',generation:1,authTimeSec:123};
 const order={id:'order1',restaurantId:'rest1',version:3,status:'delivered' as const,appliedMenuOffer:{offerId:'lunch',offerRevision:1,name:'Combo',discountCop:4000,appliedAtMs:nowMs,basketKey:'qa'},paidAmount:0,total:36000};
 const first=plan(null,input,order,nowMs);assert.equal(first.status,'acquire');
 if(first.status!=='acquire')throw new Error('Expected claim');
 const claim=first.claim;
 assert.deepEqual(plan(claim,input,order,nowMs+86400000),{status:'same',claim});
 for(const patch of [{uid:'cashier2'},{attemptId:'other'},{cashSessionId:'cash2'},{deviceId:'device2'},{generation:2},{authTimeSec:124}]){
  assert.equal(plan(claim,{...input,...patch},order,nowMs+86400000).status,'conflict');
 }
 assert.equal(plan(claim,{...input,restaurantId:'rest2'},order,nowMs).status,'invalid');
 assert.equal(plan(claim,{...input,orderVersion:4},order,nowMs).status,'invalid');
 assert.equal(plan(claim,{...input,orderVersion:4},{...order,version:4},nowMs).status,'conflict');
 assert.equal(plan(null,input,{...order,status:'paid'},nowMs).status,'invalid');
 assert.equal(plan(null,input,{...order,appliedMenuOffer:undefined},nowMs).status,'invalid');
 assert.equal(plan(null,input,{...order,paidAmount:36000},nowMs).status,'invalid');
 assert.equal(plan(null,{...input,attemptId:'../bad'},order,nowMs).status,'invalid');
});


test('canonical settlement validates full balance, stamps actor and releases only its own table',async()=>{
 const {planPromotionalSettlement:plan}=await import('../server/promotionalSettlement');
 const appliedMenuOffer=freezeMenuOffer({...quoteMenuOffer(input)!,orderId:'o1',orderVersion:1,offerRevision:1},items,nowMs)!;
 const order:import('../src/types/models').OrderRecord={id:'o1',restaurantId:'r1',orderNumber:1,orderType:'dine_in',tableId:'t1',status:'delivered',items,subtotal:40000,discount:4000,ivaTax:0,incTax:2880,tax:2880,tip:0,total:38880,paidAmount:0,payments:[],waiterId:'w',waiterName:'QA',openedAtMs:nowMs,updatedAtMs:nowMs,version:2,appliedMenuOffer};
 const claim={restaurantId:'r1',orderId:'o1',uid:'cashier1',attemptId:'a1',cashSessionId:'c1',orderVersion:2,deviceId:'d1',generation:1,authTimeSec:123,createdAtMs:nowMs};
 const cash:import('../src/types/models').CashSession={id:'c1',restaurantId:'r1',status:'open',openedBy:'cashier1',openedByName:'QA',openedAtMs:nowMs,initialBase:100000,movements:[],expectedCash:100000,totalSales:0,version:1,updatedAtMs:nowMs};
 const table={id:'t1',restaurantId:'r1',currentOrderId:'o1',status:'pending_payment',deleted:false,version:1} as import('../src/types/models').TableNode;
 const methods=[{id:'cash',name:'Efectivo',enabled:true,isCash:true},{id:'card',name:'Tarjeta',enabled:true,isCash:false}];
 const payment={tip:1000,payments:[{paymentId:'p1',methodId:'cash',amount:20000,receivedAmount:25000},{paymentId:'p2',methodId:'card',amount:19880,receivedAmount:19880}]};
 const result=plan(claim,order,cash,table,methods,payment,nowMs);
 assert.ok(result);assert.equal(result.order.status,'paid');assert.equal(result.order.paidAmount,39880);assert.equal(result.order.payments[0].changeAmount,5000);assert.equal(result.order.payments[0].cashierId,claim.uid);
 assert.equal(result.cash.totalSales,39880);assert.equal(result.cash.expectedCash,120000);assert.equal(result.table?.status,'available');assert.equal(result.table?.currentOrderId,undefined);
 assert.equal(plan(claim,order,{...cash,status:'closed'},table,methods,payment,nowMs),null);
 assert.equal(plan(claim,order,cash,{...table,currentOrderId:'other'},methods,payment,nowMs),null);
 assert.equal(plan(claim,{...order,version:3},cash,table,methods,payment,nowMs),null);
 assert.equal(plan(claim,order,cash,table,methods,{...payment,payments:[payment.payments[0]]},nowMs),null);
 assert.equal(plan(claim,order,cash,table,methods,{...payment,payments:[payment.payments[0],{...payment.payments[1],paymentId:'p1'}]},nowMs),null);
 assert.equal(plan(claim,order,{...cash,appliedPaymentIds:['p1']},table,methods,payment,nowMs),null);
 assert.equal(plan(claim,order,cash,table,methods,{...payment,payments:[{...payment.payments[0],receivedAmount:19000},payment.payments[1]]},nowMs),null);
 assert.equal(plan(claim,order,cash,table,[methods[0],{...methods[1],enabled:false}],payment,nowMs),null);
 const historical={...result.order.payments[0],paymentId:'old',amount:10000,receivedAmount:10000,changeAmount:0};
 const partial={...order,paidAmount:10000,payments:[historical]};
 const remaining={tip:0,payments:[{paymentId:'fresh',methodId:'cash',amount:28880,receivedAmount:28880}]};
 const settled=plan(claim,partial,{...cash,totalSales:10000,expectedCash:110000,appliedPaymentIds:['old']},table,methods,remaining,nowMs);
 assert.ok(settled);assert.equal(settled.cash.totalSales,38880);assert.equal(settled.order.payments.length,2);
});
