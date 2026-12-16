import {test} from 'node:test';
import assert from 'node:assert/strict';
import {friendlyError,purchaseOptions} from '../src/utils/userFeedback';
test('no raw technical error leaks to the customer',()=>{
 assert.equal(friendlyError(new Error('Function WriteBatch.set() called with invalid data. Unsupported field value: undefined (found in document restaurants/acct_secret/orders/ord_secret)'),'No pudimos subir tus datos.'),'No pudimos subir tus datos.');
 assert.match(friendlyError(new Error('Missing or insufficient permissions.')), /permiso/);
 assert.match(friendlyError(new Error('Failed to fetch')), /internet/);
});
test('purchase controls prohibit active duplicates, staff and offline purchases',()=>{
 const base={role:'admin',isOnline:true,adFreePermanent:false,proSyncActive:false,inGracePeriod:false,nowMs:100};
 assert.equal(purchaseOptions(base).canBuyPro,true);
 assert.equal(purchaseOptions(base).canBuyBasic,true);
 assert.equal(purchaseOptions({...base,basicActive:true}).canBuyBasic,false);
 assert.equal(purchaseOptions({...base,adFreePermanent:true}).canBuyLocal,false);
 assert.equal(purchaseOptions({...base,adFreePermanent:true}).canBuyPro,true);
 assert.equal(purchaseOptions({...base,proSyncActive:true}).canBuyPro,false);
 assert.equal(purchaseOptions({...base,proExpiresAtMs:101}).canBuyLocal,false);
 assert.equal(purchaseOptions({...base,proExpiresAtMs:99}).canBuyPro,true);
 for(const role of ['mesero','cocina','cajero']) assert.equal(purchaseOptions({...base,role}).canManage,false);
 assert.equal(purchaseOptions({...base,isOnline:false}).canBuyPro,false);
});
