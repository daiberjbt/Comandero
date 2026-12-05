import test from 'node:test';
import assert from 'node:assert/strict';
import { SplitCommercialRepository, type SplitTransport } from '../server/splitCommercialRepository.ts';
import { DEFAULT_COMMERCIAL_CONFIG } from '../src/config/pricingConfig.ts';
import { generateBatchLicenseCodes, redeemLicenseCodeInStore, loadOrGenerateSigningKeys, getOrCreateRestaurantBilling } from '../server/licensingStore.ts';
import type { CommercialState } from '../server/commercialRepository.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const initial = (): CommercialState => ({ store: { version: 1, commercialConfig: DEFAULT_COMMERCIAL_CONFIG, restaurants: {}, licenseCodes: {}, deviceLinkCodes: {}, payments: [], auditLog: [] }, legacy: {} });
function fake() {
  const records = new Map<string,string>(), transactions = new Map<string,{snapshot: Map<string,string>; reads: Set<string>}>();
  let count = 0;
  const reads: string[] = [];
  const transport: SplitTransport = {
    async begin() { const id = String(++count); transactions.set(id,{snapshot:new Map(records),reads:new Set()}); return id; },
    async get(p, tx) { reads.push(p); const t=transactions.get(tx)!; t.reads.add(p); return t.snapshot.get(p) ?? null; },
    async list(kind,tx) { return new Map([...transactions.get(tx)!.snapshot].filter(([p])=>p.includes('/'+kind+'/'))); },
    async commit(tx, changes) {
      const t = tx ? transactions.get(tx)! : null;
      if (t && [...t.reads].some(p=>t.snapshot.get(p)!==records.get(p))) return false;
      if (changes.some(c=>c.create&&records.has(c.path))) return false;
      for(const c of changes) { if(c.payload===null) records.delete(c.path); else records.set(c.path,c.payload); }
      return true;
    },
    async rollback(tx) { transactions.delete(tx); },
  };
  return { transport, records, reads };
}
test('split: reads only one restaurant and configuration, no unrelated payments or codes', async () => {
  const f=fake(), repo=new SplitCommercialRepository(f.transport), state=initial();
  getOrCreateRestaurantBilling(state.store,'one'); getOrCreateRestaurantBilling(state.store,'two');
  await repo.initialize(state);
  await repo.read({restaurantId:'one'});
  assert.equal(f.reads.length,3);
  assert.ok(f.reads.every(p=>!p.includes('/two')&&!p.includes('/payments/')));
  assert.equal(Object.keys((await repo.read({restaurantId:'one'})).store.restaurants).length,1);
  await assert.rejects(repo.initialize(state));
});
test('split: two instances cannot redeem same actual license; payment recorded once', async () => {
  const f=fake(), a=new SplitCommercialRepository(f.transport), b=new SplitCommercialRepository(f.transport), state=initial();
  const [{rawCode}]=generateBatchLicenseCodes({store:state.store,actorUid:'admin',planTier:'pro',cycle:'monthly'});
  await a.initialize(state);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cmd-split-'));
  try {
    const signingKeys=loadOrGenerateSigningKeys(path.join(dir,'keys.json'));
    const redeem=(repo:SplitCommercialRepository,restaurantId:string)=>repo.mutate(({store},save)=>{
      const result=redeemLicenseCodeInStore({store,signingKeys,rawCode,restaurantId,actorUid:'admin'});
      save(); return result;
    },{restaurantId,code:rawCode});
    const result=await Promise.allSettled([redeem(a,'one'),redeem(b,'two')]);
    assert.equal(result.filter(x=>x.status==='fulfilled').length,1);
    const overview=await a.read({overview:true});
    assert.equal(overview.store.payments.length,1);
    assert.equal(Object.values(overview.store.licenseCodes)[0].status,'redeemed');
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
test('split: updates different restaurants without global config writes',async()=>{
  const f=fake(),repo=new SplitCommercialRepository(f.transport);
  await repo.initialize(initial());
  await Promise.all(['one','two'].map(id=>repo.mutate(({store},save)=>{getOrCreateRestaurantBilling(store,id).adFreePermanent=true;save();},{restaurantId:id})));
  assert.equal(Object.keys((await repo.read({overview:true})).store.restaurants).length,2);
});

test('split: admin pagination does not list entire collections and cleanup checks expiry', async () => {
  const f=fake(), repo=new SplitCommercialRepository(f.transport), state=initial();
  getOrCreateRestaurantBilling(state.store,'one'); getOrCreateRestaurantBilling(state.store,'two');
  const now=Date.now();
  for(const [code,expiresAtMs] of [['LNK-OLD',now-90000000],['LNK-NEW',now+1000]] as const) state.store.deviceLinkCodes[code]={linkCode:code,restaurantId:'one',restaurantName:'one',role:'mesero',createdByUid:'admin',createdAtMs:1,expiresAtMs};
  await repo.initialize(state);
  f.transport.page=async(kind,limit,cursor,tx)=>{const all=[...await f.transport.list(kind,tx)].sort(); const rows=all.filter(([p])=>!cursor||p.split('/').at(-1)!>cursor);return {records:new Map(rows.slice(0,limit)),next:rows.length>limit?rows[limit-1][0].split('/').at(-1)!:null};};
  f.transport.expiredLinks=async(_before,_limit,tx)=>f.transport.list('links',tx);
  const page=await repo.adminPage('restaurants',1,null);
  assert.equal(Object.keys(page.state.store.restaurants).length,1);assert.ok(page.next);
  assert.equal(await repo.pruneExpiredLinks(now),1);
  assert.equal(Object.keys((await repo.read({link:'LNK-NEW'})).store.deviceLinkCodes).length,1);
  assert.equal(Object.keys((await repo.read({link:'LNK-OLD'})).store.deviceLinkCodes).length,0);
});
