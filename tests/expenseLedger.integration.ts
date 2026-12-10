import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createExpenseRepository} from '../server/expenseRepository.ts';
test('Expense REST atomic writes, isolated months, retries, void and subscription',async()=>{
 const host=process.env.FIRESTORE_EMULATOR_HOST;
 assert.ok(host&&/^(localhost|127\.0\.0\.1):\d+$/.test(host));
 const base='http://'+host,project='demo-comandero-qa',database='(default)',root=base+'/v1/projects/'+project+'/databases/'+database+'/documents';
 const calls:string[]=[];
 const request:typeof fetch=(input,init)=>{calls.push(String(input));return fetch(String(input).replace('https://firestore.googleapis.com',base),init);};
 const a=createExpenseRepository(project,database,async()=> 'owner',request),b=createExpenseRepository(project,database,async()=> 'owner',request);
 const r='expense_'+randomUUID().replace(/-/g,''),other=r+'_other',month='2026-12';
 async function billing(expires:number,revoked=false){
  const response=await fetch(root+'/_platformCommercialV2/config/restaurants/'+r,{method:'PATCH',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify({fields:{proExpiresAtMs:{integerValue:String(expires)},proRevoked:{booleanValue:revoked}}})});
  assert.ok(response.ok,await response.text());
 }
 await billing(Date.now()+3600000);
 const action=()=>({kind:'expense',expense:{id:'m'+month+'_'+randomUUID(),date:'2026-12-10',category:'rent',description:'Arriendo',amountCop:100000,reference:'',notes:''}});
 const first=action(),second=action();
 assert.ok((await Promise.all([a.mutate(r,month,first),b.mutate(r,month,second)])).every(x=>x.status==='ok'));
 assert.ok((await Promise.all([a.mutate(r,month,first),b.mutate(r,month,first)])).every(x=>x.status==='ok'));
 assert.equal((await a.list(r,month)).length,2);
 assert.equal((await a.mutate(r,month,{...first,expense:{...first.expense,amountCop:1}})).status,'invalid');
 assert.equal((await a.mutate(r,'2027-01',first)).status,'invalid');
 assert.equal((await a.list(other,month)).length,0);
 assert.equal((await a.mutate(other,month,first)).status,'expired');
 assert.equal((await a.mutate(r,month,{kind:'void',id:first.expense.id})).status,'ok');
 assert.equal((await a.mutate(r,month,first)).status,'ok');
 assert.equal((await a.list(r,month)).find(e=>e.id===first.expense.id)?.voided,true);
 await billing(Date.now()-1000);assert.equal((await a.mutate(r,month,action())).status,'expired');assert.equal((await a.list(r,month)).length,2);
 await billing(Date.now()+3600000,true);assert.equal((await a.mutate(r,month,action())).status,'expired');
 await billing(Date.now()+3600000);
 calls.length=0;assert.equal((await a.list(r,month)).length,2);assert.equal(calls.length,1);
 calls.length=0;assert.equal((await a.mutate(r,month,action())).status,'ok');assert.equal(calls.length,3);

 const snapshot=await a.list(r,month);
 const backup={schemaVersion:1,restaurantId:r,month,entries:snapshot};
 assert.equal((await a.mutate(r,month,{kind:'restore',backup})).status,'ok');
 assert.equal((await a.mutate(r,month,{kind:'restore',backup:{...backup,restaurantId:other}})).status,'invalid');
 assert.deepEqual(await a.list(r,month),snapshot);
 const extra=action().expense;
 assert.equal((await a.mutate(r,month,{kind:'restore',backup:{...backup,entries:[extra]}})).status,'ok');
 assert.equal((await a.list(r,month)).length,snapshot.length+1);
});
