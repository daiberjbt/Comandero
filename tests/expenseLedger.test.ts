import test from 'node:test';
import assert from 'node:assert/strict';
import {applyExpenseAction,mergeExpenseBackup,summarizeOperatingResult} from '../src/utils/expenseLedger';
const month='2026-12',id='m2026-12_12345678-1234-1234-1234-123456789abc';
const expense={id,date:'2026-12-10',category:'rent' as const,description:'Arriendo',amountCop:100000,reference:'',notes:''};
test('expense append, retry, conflict and void retain audit history',()=>{
 const a=applyExpenseAction([],{kind:'expense',expense},month)!;
 assert.equal(a.entries.length,1);
 assert.equal(applyExpenseAction(a.entries,{kind:'expense',expense},month)?.duplicate,true);
 assert.equal(applyExpenseAction(a.entries,{kind:'expense',expense:{...expense,amountCop:1}},month),null);
 assert.equal(applyExpenseAction([],{kind:'expense',expense},'2027-01'),null);
 const b=applyExpenseAction(a.entries,{kind:'void',id},month)!;
 assert.equal(b.entries[0].voided,true);
 assert.equal(applyExpenseAction(b.entries,{kind:'expense',expense},month)?.entries[0].voided,true);
 assert.equal(applyExpenseAction(b.entries,{kind:'void',id},month)?.duplicate,true);
});
test('operating estimate excludes taxes, tips, foreign tenant and duplicate cash expense',()=>{
 const order={id:'o1',restaurantId:'r1',status:'paid' as const,closedAtMs:Date.parse('2026-12-11T02:00:00Z'),total:1100000,tax:80000,tip:20000};
 const input={restaurantId:'r1',month,orders:[order,{...order,id:'foreign',restaurantId:'r2'},{...order,id:'next',closedAtMs:Date.parse('2027-01-01T05:00:00Z')}],cashSessions:[{id:'c',restaurantId:'r1',movements:[{id:'m',type:'expense' as const,amount:100000,reason:'Arriendo',createdBy:'u',createdAtMs:order.closedAtMs}]}],expenses:[expense],costOfGoodsSoldCop:400000,historyConfirmed:true};
 const result=summarizeOperatingResult(input);
 assert.equal(result.netSalesCop,1000000);assert.equal(result.recordedExpensesCop,100000);assert.equal(result.cashOutflowsCop,100000);assert.equal(result.operatingResultCop,500000);assert.equal(result.marginPct,50);
 const adjusted=summarizeOperatingResult({...input,netSalesAdjustmentCop:-100000});assert.equal(adjusted.adjustedNetSalesCop,900000);assert.equal(adjusted.operatingResultCop,400000);assert.throws(()=>summarizeOperatingResult({...input,netSalesAdjustmentCop:NaN}),/Ajuste/);
 assert.equal(summarizeOperatingResult({...input,costOfGoodsSoldCop:null}).operatingResultCop,null);
 assert.equal(summarizeOperatingResult({...input,historyConfirmed:false}).operatingResultCop,null);
 assert.throws(()=>summarizeOperatingResult({...input,orders:[order,order]}),/duplicado/);
});

test('expense backup preserves existing cancellation and rejects conflicts or foreign month/tenant',()=>{
 const backup={schemaVersion:1,restaurantId:'r1',month,entries:[expense]};
 const restored=mergeExpenseBackup([],backup,'r1',month)!;
 assert.deepEqual(restored.entries,[expense]);assert.equal(restored.duplicate,false);
 assert.equal(mergeExpenseBackup(restored.entries,backup,'r1',month)?.duplicate,true);
 assert.equal(mergeExpenseBackup([],backup,'r2',month),null);
 assert.equal(mergeExpenseBackup([],backup,'r1','2027-01'),null);
 assert.equal(mergeExpenseBackup([], {...backup,entries:[expense,expense]},'r1',month),null);
 const cancelled={...expense,voided:true as const};
 assert.deepEqual(mergeExpenseBackup([cancelled],backup,'r1',month)?.entries,[cancelled]);
 assert.equal(mergeExpenseBackup([expense],{...backup,entries:[cancelled]},'r1',month),null);
 assert.equal(mergeExpenseBackup([expense],{...backup,entries:[{...expense,amountCop:1}]},'r1',month),null);
 assert.deepEqual(mergeExpenseBackup([],{...backup,entries:[cancelled]},'r1',month)?.entries,[cancelled]);
});
