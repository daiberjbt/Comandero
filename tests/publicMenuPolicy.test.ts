import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateMenuToken, hashMenuToken, hasPublicMenuPro, projectPublicMenu } from '../server/publicMenuPolicy';
import type { RestaurantConfig, TableNode, MenuProduct } from '../src/types/models';
test('QR requires strictly active non-revoked Pro', () => {
  assert.equal(hasPublicMenuPro(undefined,100),false);
  assert.equal(hasPublicMenuPro({proRevoked:false,proExpiresAtMs:100},100),false);
  assert.equal(hasPublicMenuPro({proRevoked:true,proExpiresAtMs:101},100),false);
  assert.equal(hasPublicMenuPro({proRevoked:false,proExpiresAtMs:101},100),true);
});
test('QR tokens are opaque and hashable', () => {
  const a=generateMenuToken(), b=generateMenuToken();
  assert.match(a,/^[a-f0-9]{64}$/); assert.notEqual(a,b);
  assert.notEqual(hashMenuToken(a),a); assert.throws(()=>hashMenuToken('invalid'));
});
test('public projection excludes foreign, unavailable and private records', () => {
  const r={id:'r1',name:'Cafe',currency:'COP',categories:[],ownerId:'secret'} as unknown as RestaurantConfig;
  const t={restaurantId:'r1',name:'Mesa 1',kind:'table',status:'available',deleted:false,currentOrderId:'secret'} as TableNode;
  const p={id:'p1',restaurantId:'r1',name:'Cafe',price:5000,available:true,deleted:false,variants:[],addons:[],localImageDataUrl:'private',imageUrl:'javascript:alert(1)'} as unknown as MenuProduct;
  const result=projectPublicMenu(r,t,[p,{...p,id:'p2',restaurantId:'r2'},{...p,id:'p3',available:false}],false);
  assert.equal(result.products.length,1); assert.equal(result.orderingEnabled,false);
  assert.equal(result.products[0].imageUrl,undefined);
  assert.doesNotMatch(JSON.stringify(result),/secret|private|ownerId|currentOrderId/);
  assert.throws(()=>projectPublicMenu(r,{...t,restaurantId:'r2'},[p],true));
});
