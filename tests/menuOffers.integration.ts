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
});
