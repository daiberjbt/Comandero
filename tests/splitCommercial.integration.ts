import test from 'node:test';
import assert from 'node:assert/strict';
import { splitFirestoreTransport, SplitCommercialRepository } from '../server/splitCommercialRepository.ts';
import { DEFAULT_COMMERCIAL_CONFIG } from '../src/config/pricingConfig.ts';
import { generateBatchLicenseCodes, redeemLicenseCodeInStore, loadOrGenerateSigningKeys, createDeviceLinkInStore } from '../server/licensingStore.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('V2 REST integration: actual Firestore emulator, transactions, paging and cleanup', async () => {
  const host=process.env.FIRESTORE_EMULATOR_HOST;
  assert.ok(host && /^(localhost|127\.0\.0\.1):\d+$/.test(host), 'Local emulator required');
  const project='demo-comandero-qa';
  const database='(default)';
  const base='http://'+host;
  // The only URL rewriting is in this test; production transport remains fixed to Google HTTPS.
  const request:typeof fetch=(input,init)=>fetch(String(input).replace('https://firestore.googleapis.com',base),init);
  const transport=splitFirestoreTransport(project,database,async()=> 'owner',request);
  const repo=new SplitCommercialRepository(transport);
  const second=new SplitCommercialRepository(transport);
  const state:import('../server/commercialRepository.ts').CommercialState={store:{version:1,commercialConfig:DEFAULT_COMMERCIAL_CONFIG,restaurants:{},licenseCodes:{},deviceLinkCodes:{},payments:[],auditLog:[]},legacy:{}};
  const [{rawCode}]=generateBatchLicenseCodes({store:state.store,actorUid:'test-admin',planTier:'pro',cycle:'monthly'});
  const old=createDeviceLinkInStore({store:state.store,restaurantId:'rest_one',restaurantName:'Test',role:'mesero',createdByUid:'test-admin'});
  state.store.deviceLinkCodes[old.linkCode].expiresAtMs=Date.now()-90000000;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cmd-rest-'));
  try {
    // Dedicated demo project only. Never clears a production database.
    const reset=await fetch(base+'/emulator/v1/projects/'+project+'/databases/(default)/documents',{method:'DELETE'});
    assert.ok(reset.ok);
    await repo.initialize(state);
    await assert.rejects(repo.initialize(state));
    const signingKeys=loadOrGenerateSigningKeys(path.join(dir,'keys.json'));
    const redeem=(r:SplitCommercialRepository,id:string)=>r.mutate(({store},save)=>{const result=redeemLicenseCodeInStore({store,signingKeys,rawCode,restaurantId:id,actorUid:'test-admin'});save();return result;},{restaurantId:id,code:rawCode});
    const results=await Promise.allSettled([redeem(repo,'rest_one'),redeem(second,'rest_two')]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    const payments=await repo.adminPage('payments',15,null);
    assert.equal(payments.state.store.payments.length,1);
    const codes=await repo.adminPage('codes',1,null);
    assert.equal(Object.values(codes.state.store.licenseCodes)[0].status,'redeemed');
    assert.equal(await repo.pruneExpiredLinks(Date.now()),1);
    assert.equal(Object.keys((await repo.read({link:old.linkCode})).store.deviceLinkCodes).length,0);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
