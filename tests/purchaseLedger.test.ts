import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePurchase,validateSupplier,summarizePurchases,validPurchaseDate,applyLedgerAction,type LedgerState} from '../src/utils/purchaseLedger';
const supplier=validateSupplier({id:'s1',name:'Proveedor',contact:'',archived:false})!;
const raw={id:'p1',supplierId:'s1',description:'Verduras',category:'food',date:'2026-12-10',amountCop:100000,paidCop:40000,reference:'',notes:''};
test('purchase validation and outstanding balances',()=>{
 const p=validatePurchase(raw,supplier);assert.ok(p);
 assert.deepEqual(summarizePurchases([p],'2026-12-01','2026-12-31'),{count:1,totalCop:100000,paidCop:40000,pendingCop:60000,allPendingCop:60000});
 assert.equal(summarizePurchases([p],'2027-01-01','2027-01-31').allPendingCop,60000);
 assert.throws(()=>summarizePurchases([p,p],'2026-12-01','2026-12-31'));
 assert.throws(()=>summarizePurchases([p],'2026-12-31','2026-12-01'));
});
test('reject invalid dates, amounts, foreign or archived supplier and invalid category',()=>{
 for(const change of [{amountCop:-1},{amountCop:2.3},{paidCop:100001},{supplierId:'other'},{category:'__proto__'},{date:'2026-02-30'},{notes:'x'.repeat(201)}])assert.equal(validatePurchase({...raw,...change},supplier),null);
 assert.equal(validatePurchase(raw,{...supplier,archived:true}),null);
 assert.equal(validPurchaseDate('2024-02-29'),true);
 assert.equal(validPurchaseDate('2025-02-29'),false);
});

test('append-only purchase and payment actions, duplicate retry and overpayment rejection',()=>{
 const empty:LedgerState={suppliers:[],purchases:[],payments:[]};
 const a=applyLedgerAction(empty,{kind:'supplier',supplier})!;assert.ok(a);
 const purchase=applyLedgerAction(a.state,{kind:'purchase',purchase:raw})!;assert.ok(purchase);
 const payment={id:'pay1',purchaseId:'p1',amountCop:30000,date:'2026-12-11',reference:'Transferencia'};
 const paid=applyLedgerAction(purchase.state,{kind:'payment',payment})!;assert.equal(paid.state.purchases[0].paidCop,70000);
 assert.equal(applyLedgerAction(paid.state,{kind:'payment',payment})?.duplicate,true);
 assert.equal(applyLedgerAction(paid.state,{kind:'purchase',purchase:raw})?.duplicate,true);
 assert.equal(applyLedgerAction(paid.state,{kind:'payment',payment:{...payment,id:'pay2',amountCop:30001}}),null);
 assert.equal(applyLedgerAction(paid.state,{kind:'payment',payment:{...payment,id:'pay2',date:'2026-12-09'}}),null);
 assert.equal(applyLedgerAction(paid.state,{kind:'supplier',supplier:{...supplier,name:'Changed'}}),null);
 assert.equal(empty.purchases.length,0);
});

import {mergePurchaseBackup} from '../src/utils/purchaseLedger';

test('backup merge is tenant-bound, non-destructive and rejects inconsistent or duplicate records',()=>{
 const empty:LedgerState={suppliers:[],purchases:[],payments:[]};
 const s=applyLedgerAction(empty,{kind:'supplier',supplier})!.state;
 const p=applyLedgerAction(s,{kind:'purchase',purchase:raw})!.state;
 const payment={id:'pay1',purchaseId:'p1',amountCop:30000,date:'2026-12-11',reference:''};
 const live=applyLedgerAction(p,{kind:'payment',payment})!.state;
 const backup={schemaVersion:1,restaurantId:'r1',...p};
 assert.deepEqual(mergePurchaseBackup(live,backup,'r1'),live);
 assert.deepEqual(mergePurchaseBackup(empty,{...backup,...live},'r1'),live);
 assert.equal(mergePurchaseBackup(empty,backup,'r2'),null);
 assert.equal(mergePurchaseBackup(empty,{...backup,purchases:[...p.purchases,...p.purchases]},'r1'),null);
 assert.equal(mergePurchaseBackup(empty,{...backup,payments:[{...payment,amountCop:50000}]},'r1'),null);
 assert.equal(mergePurchaseBackup(empty,{...backup,payments:[{...payment,purchaseId:'missing'}]},'r1'),null);
 assert.equal(mergePurchaseBackup(live,{...backup,purchases:[{...p.purchases[0],amountCop:999999}]},'r1'),null);
 assert.equal(live.purchases[0].paidCop,70000);
});
