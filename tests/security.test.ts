import {createSlidingWindowRateLimiter} from '../server/requestLimits.ts';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import {
  createServerApp,
  isValidActivationCode,
  REMOVE_ADS_AMOUNT_COP,
  signEntitlement,
  verifyEntitlementToken,
} from '../server.ts';
import { parseAndSanitizeBackup } from '../src/utils/backupSanitizer.ts';
import {
  calculateOrderTotals,
  generateLocalId,
  generateSecureCode,
  isSafeHttpUrl,
  isSafeLocalImageDataUrl,
  sanitizeCsvCell,
} from '../src/utils/currency.ts';
import {
  canRoleAdvanceKitchenOrder,
  canRoleApplyDiscountOrTip,
  canRoleCreateAdjustment,
  canRoleEditOrderItems,
  canRoleEditRestaurantConfig,
  canRoleImportBackup,
  canRoleManageCashRegister,
  canRoleManageFloorPlan,
  canRoleManageMenu,
  canRoleManageTeamOrDevices,
  canRoleRecordPayment,
  canRoleUpdateTableStatus,
  isValidOrderTransition,
} from '../src/utils/rbac.ts';
import type { RestaurantConfig } from '../src/types/models.ts';

const TEST_ENTITLEMENT_SECRET = 'test_persistent_entitlement_secret_at_least_32_bytes_long';
const TEST_ACTIVATION_SECRET = 'test_nequi_activation_secret_key_for_hmac';

function computeTestHmacCode(restaurantId: string, secret: string): string {
  const mac = crypto
    .createHmac('sha256', secret)
    .update(`CMD-ADS:${restaurantId}`)
    .digest('hex')
    .slice(0, 12)
    .toUpperCase();
  return `CMD-${mac}`;
}

async function startTestServer(overrides?: Parameters<typeof createServerApp>[0]) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comandero-sec-'));
  const storePath = path.join(tmpDir, 'entitlements.json');
  const app = createServerApp({
    entitlementSecret: TEST_ENTITLEMENT_SECRET,
    activationSecret: TEST_ACTIVATION_SECRET,
    unlockCodes: ['STATIC-UNLOCK-99'],
    entitlementStorePath: storePath,
    rateLimitVerifyMax: 4,
    rateLimitCheckMax: 20,
    rateLimitWindowMs: 60_000,
    verifyIdTokenFn: async (token) => {
      if (token === 'token_admin') return { uid: 'u_admin', emailVerified: true };
      if (token === 'token_waiter') return { uid: 'u_waiter', emailVerified: true };
      if (token === 'token_unverified') return { uid: 'u_unv', emailVerified: false };
      return null;
    },
    fetchMembershipFn: async (restaurantId, uid) => {
      if (restaurantId !== 'rest_cloud_1') return null;
      if (uid === 'u_admin') return { status: 'active', role: 'admin' };
      if (uid === 'u_waiter') return { status: 'active', role: 'mesero' };
      return { status: 'revoked', role: 'admin' };
    },
    fetchRestaurantOwnerFn:async restaurantId=>restaurantId==='rest_cloud_1'?'u_admin':'',
    ...overrides,
  });

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Invalid server address');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    storePath,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

let srv: Awaited<ReturnType<typeof startTestServer>>;

before(async () => {
  srv = await startTestServer();
});

after(async () => {
  await srv.close();
});

test('Server Auth & Activation: bloquea peticiones sin token, token inválido y correo sin verificar', async () => {
  const noAuth = await fetch(`${srv.baseUrl}/api/payments/remove-ads/verify-code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ restaurantId: 'rest_cloud_1', code: 'X' }),
  });
  assert.equal(noAuth.status, 401);

  const badAuth = await fetch(`${srv.baseUrl}/api/payments/remove-ads/verify-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer forged_token',
    },
    body: JSON.stringify({ restaurantId: 'rest_cloud_1', code: 'X' }),
  });
  assert.equal(badAuth.status, 401);

  const unverified = await fetch(`${srv.baseUrl}/api/payments/remove-ads/verify-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_unverified',
    },
    body: JSON.stringify({ restaurantId: 'rest_cloud_1', code: 'X' }),
  });
  assert.equal(unverified.status, 401);
});

test('Server AuthZ: mesero activo NO puede activar licencia sin anuncios (403)', async () => {
  const code = computeTestHmacCode('rest_cloud_1', TEST_ACTIVATION_SECRET);
  const res = await fetch(`${srv.baseUrl}/api/payments/remove-ads/verify-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_waiter',
    },
    body: JSON.stringify({ restaurantId: 'rest_cloud_1', code, nequiReference: 'NQ12345' }),
  });
  assert.equal(res.status, 403);
});

test('Server Input Validation: rechaza local_ restaurantId y referencias con caracteres prohibidos (400)', async () => {
  const resLocal = await fetch(`${srv.baseUrl}/api/payments/remove-ads/verify-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_admin',
    },
    body: JSON.stringify({ restaurantId: 'local_123', code: 'STATIC-UNLOCK-99' }),
  });
  assert.equal(resLocal.status, 400);

  const resBadRef = await fetch(`${srv.baseUrl}/api/payments/remove-ads/verify-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_admin',
    },
    body: JSON.stringify({
      restaurantId: 'rest_cloud_1',
      code: 'STATIC-UNLOCK-99',
      nequiReference: '<script>alert(1)</script>',
    }),
  });
  assert.equal(resBadRef.status, 400);
});

test('Server Secret Fail-Closed: falla cerrado (503) si PAYMENT_ENTITLEMENT_SECRET falta o es corto', async () => {
  const misconfigured = await startTestServer({ entitlementSecret: 'short_secret' });
  try {
    const cfgRes = await fetch(`${misconfigured.baseUrl}/api/payments/nequi-config`);
    const cfgJson = (await cfgRes.json()) as { activationConfigured: boolean };
    assert.equal(cfgJson.activationConfigured, false);

    const code = computeTestHmacCode('rest_cloud_1', TEST_ACTIVATION_SECRET);
    const actRes = await fetch(`${misconfigured.baseUrl}/api/payments/remove-ads/verify-code`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_admin',
      },
      body: JSON.stringify({ restaurantId: 'rest_cloud_1', code }),
    });
    assert.equal(actRes.status, 503);
  } finally {
    await misconfigured.close();
  }
});

test('Server Activation & Entitlement Persistence + Tamper Check + Rate Limiting', async () => {
  const validCode = computeTestHmacCode('rest_cloud_1', TEST_ACTIVATION_SECRET);

  // Wrong code -> 403
  const wrongRes = await fetch(`${srv.baseUrl}/api/payments/remove-ads/verify-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_admin',
    },
    body: JSON.stringify({ restaurantId: 'rest_cloud_1', code: 'CMD-WRONG000000' }),
  });
  assert.equal(wrongRes.status, 403);

  // Valid admin HMAC activation -> 200 & persisted
  const okRes = await fetch(`${srv.baseUrl}/api/payments/remove-ads/verify-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_admin',
    },
    body: JSON.stringify({
      restaurantId: 'rest_cloud_1',
      code: validCode,
      nequiReference: 'M123456',
    }),
  });
  assert.equal(okRes.status, 200);
  const okBody = (await okRes.json()) as {
    verified: boolean;
    amountCop: number;
    entitlementToken: string;
  };
  assert.equal(okBody.verified, true);
  assert.equal(okBody.amountCop, REMOVE_ADS_AMOUNT_COP);
  assert.equal(
    verifyEntitlementToken(okBody.entitlementToken, 'rest_cloud_1', TEST_ENTITLEMENT_SECRET),
    true
  );
  assert.equal(
    verifyEntitlementToken(okBody.entitlementToken, 'rest_other', TEST_ENTITLEMENT_SECRET),
    false
  );

  // Tampered token fails verification
  const tamperedToken = `${okBody.entitlementToken}tamper`;
  const checkTamper = await fetch(`${srv.baseUrl}/api/payments/remove-ads/check-entitlement`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_waiter',
    },
    body: JSON.stringify({ restaurantId: 'rest_cloud_1', token: tamperedToken }),
  });
  assert.equal(checkTamper.status, 200);
  assert.deepEqual(await checkTamper.json(), { valid: false });

  // Staff member without local token checks persistent server entitlement -> valid: true
  const checkServerStore = await fetch(`${srv.baseUrl}/api/payments/remove-ads/check-entitlement`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_waiter',
    },
    body: JSON.stringify({ restaurantId: 'rest_cloud_1' }),
  });
  assert.equal(checkServerStore.status, 200);
  assert.deepEqual(await checkServerStore.json(), { valid: true });

  // Rate limiting on verify-code triggers 429 after max requests
  const rateSrv = await startTestServer({ rateLimitVerifyMax: 2 });
  try {
    for (let i = 0; i < 2; i++) {
      await fetch(`${rateSrv.baseUrl}/api/payments/remove-ads/verify-code`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token_admin',
        },
        body: JSON.stringify({ restaurantId: 'rest_cloud_1', code: 'WRONG' }),
      });
    }
    const throttled = await fetch(`${rateSrv.baseUrl}/api/payments/remove-ads/verify-code`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_admin',
      },
      body: JSON.stringify({ restaurantId: 'rest_cloud_1', code: 'WRONG' }),
    });
    assert.equal(throttled.status, 429);
    assert.ok(throttled.headers.get('retry-after'));
  } finally {
    await rateSrv.close();
  }
});

test('Crypto helpers: códigos seguros CSPRNG, URLs seguras, data URLs sin SVG y anti-inyección CSV', () => {
  const id1 = generateLocalId('ord');
  const id2 = generateLocalId('ord');
  assert.match(id1, /^ord_[a-f0-9]{16}$/);
  assert.notEqual(id1, id2);

  const inv1 = generateSecureCode('INV', 12);
  const inv2 = generateSecureCode('INV', 12);
  assert.match(inv1, /^INV_[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/);
  assert.notEqual(inv1, inv2);

  assert.equal(isSafeHttpUrl('https://cdn.ejemplo.com/plato.jpg'), true);
  assert.equal(isSafeHttpUrl('http://insecure.com/a.jpg'), false);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('https://user:pass@evil.com/x.png'), false);

  assert.equal(isSafeLocalImageDataUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isSafeLocalImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isSafeLocalImageDataUrl('data:text/html;base64,PGI+'), false);

  assert.equal(sanitizeCsvCell('=cmd|"/C calc"!A0'), `"'=cmd|""/C calc""!A0"`);
  assert.equal(sanitizeCsvCell('  +1+2'), `"'  +1+2"`);
  assert.equal(sanitizeCsvCell('\t@SUM(A1:A2)'), `"'\t@SUM(A1:A2)"`);
  assert.equal(sanitizeCsvCell('Bandeja Paisa'), `"Bandeja Paisa"`);

  // activation helper
  const h = computeTestHmacCode('rest_a', TEST_ACTIVATION_SECRET);
  assert.equal(isValidActivationCode(h, 'rest_a', TEST_ACTIVATION_SECRET, []), true);
  assert.equal(isValidActivationCode(h, 'rest_b', TEST_ACTIVATION_SECRET, []), false);

  // HMAC entitlement helper round-trip
  const tok = signEntitlement('rest_a', 'REF1', TEST_ENTITLEMENT_SECRET);
  assert.equal(verifyEntitlementToken(tok, 'rest_a', TEST_ENTITLEMENT_SECRET), true);
});

test('RBAC: matriz de permisos para admin, mesero, cocina, cajero y transiciones válidas', () => {
  assert.equal(canRoleEditRestaurantConfig('admin'), true);
  assert.equal(canRoleEditRestaurantConfig('mesero'), false);
  assert.equal(canRoleManageFloorPlan('admin'), true);
  assert.equal(canRoleManageFloorPlan('cajero'), false);
  assert.equal(canRoleManageMenu('admin'), true);
  assert.equal(canRoleManageMenu('cocina'), false);
  assert.equal(canRoleManageTeamOrDevices('admin'), true);
  assert.equal(canRoleManageTeamOrDevices('mesero'), false);
  assert.equal(canRoleImportBackup('admin'), true);
  assert.equal(canRoleImportBackup('cajero'), false);
  assert.equal(canRoleCreateAdjustment('admin'), true);
  assert.equal(canRoleCreateAdjustment('cajero'), false);

  // Cocina restricciones
  assert.equal(canRoleEditOrderItems('cocina'), false);
  assert.equal(canRoleApplyDiscountOrTip('cocina'), false);
  assert.equal(canRoleRecordPayment('cocina'), false);
  assert.equal(canRoleManageCashRegister('cocina'), false);
  assert.equal(canRoleAdvanceKitchenOrder('cocina', 'pending', 'preparing'), true);
  assert.equal(canRoleAdvanceKitchenOrder('cocina', 'preparing', 'ready'), true);
  assert.equal(canRoleAdvanceKitchenOrder('cocina', 'ready', 'delivered'), true);
  assert.equal(canRoleAdvanceKitchenOrder('cocina', 'pending', 'paid'), false);
  assert.equal(canRoleAdvanceKitchenOrder('cocina', 'paid', 'ready'), false);
  assert.equal(canRoleUpdateTableStatus('cocina', 'ready'), true);
  assert.equal(canRoleUpdateTableStatus('cocina', 'out_of_service'), false);

  // Mesero vs Cajero
  assert.equal(canRoleEditOrderItems('mesero'), true);
  assert.equal(canRoleRecordPayment('mesero'), false);
  assert.equal(canRoleApplyDiscountOrTip('mesero'), false);
  assert.equal(canRoleManageCashRegister('mesero'), false);
  assert.equal(canRoleRecordPayment('cajero'), true);
  assert.equal(canRoleManageCashRegister('cajero'), true);

  // Terminal order statuses cannot transition
  assert.equal(isValidOrderTransition('paid', 'open'), false);
  assert.equal(isValidOrderTransition('cancelled', 'pending'), false);
});

test('Backup Sanitizer: previene prototype pollution, escalamiento de plan y URLs peligrosas', () => {
  const currentRest: RestaurantConfig = {
    id: 'rest_live_1',
    ownerId: 'u_owner_1',
    name: 'Mi Restaurante',
    currency: 'COP',
    taxRate: 0,
    incRate: 8,
    suggestedTipRate: 10,
    printFormat: '80mm',
    plan: 'free',
    zones: [{ id: 'z1', name: 'Salón' }],
    paymentMethods: [{ id: 'pm_1', name: 'Efectivo', enabled: true, isCash: true }],
    categories: [{ id: 'cat_1', name: 'General' }],
    version: 3,
    updatedAtMs: 1000,
  };

  const maliciousBackup = JSON.stringify({
    schemaVersion: 1,
    __proto__: { polluted: true },
    restaurant: {
      id: 'evil_rest_id',
      ownerId: 'evil_owner',
      name: '<script>Restaurante XSS</script>',
      plan: 'premium',
      logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Lz48L3N2Zz4=',
    },
    products: [
      {
        id: 'p1',
        restaurantId: 'evil_rest_id',
        name: 'Hamburguesa',
        price: 25000,
        imageUrl: 'http://evil.example/img.png',
        localImageDataUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
      },
    ],
    orders: [
      {
        id: 'o1',
        orderNumber: 1,
        orderType: 'dine_in',
        status: 'pending',
        items: [{ productName: 'Hamburguesa', unitPrice: 25000, quantity: 1 }],
        discount: 999999999,
      },
    ],
  });

  const sanitized = parseAndSanitizeBackup(maliciousBackup, currentRest);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(sanitized.restaurant.id, 'rest_live_1');
  assert.equal(sanitized.restaurant.ownerId, 'u_owner_1');
  assert.equal(sanitized.restaurant.plan, 'free');
  assert.equal(sanitized.restaurant.logoDataUrl, undefined);
  assert.equal(sanitized.products[0].restaurantId, 'rest_live_1');
  assert.equal(sanitized.products[0].imageUrl, undefined);
  assert.equal(sanitized.products[0].localImageDataUrl, undefined);
  // Discount must be clamped <= subtotal
  assert.equal(sanitized.orders[0].subtotal, 25000);
  assert.equal(sanitized.orders[0].discount, 25000);
  assert.equal(sanitized.orders[0].total, 0);

  // Oversized backup rejected
  assert.throws(
    () => parseAndSanitizeBackup('x'.repeat(25 * 1024 * 1024 + 1), currentRest),
    /25 MB/
  );

  // Currency order totals clamp negative discount & huge discount
  const totals = calculateOrderTotals({
    items: [
      {
        itemId: 'i1',
        productId: 'p1',
        productName: 'Café',
        unitPrice: 5000,
        variantPrice: 0,
        quantity: 2,
        addons: [],
        batchNumber: 1,
        kitchenStatus: 'pending',
      },
    ],
    discount: 99999,
    taxRate: 0,
    incRate: 8,
    tipAmount: -500,
  });
  assert.equal(totals.subtotal, 10000);
  assert.equal(totals.discount, 10000);
  assert.equal(totals.tip, 0);
  assert.equal(totals.total, 0);
});


test('historical backup preserves original tax totals and does not truncate catalog',()=>{
 const restaurant={id:'rest_1',ownerId:'owner',name:'Test',currency:'COP',taxRate:19,incRate:0,suggestedTipRate:0,printFormat:'80mm',plan:'free',zones:[{id:'z',name:'Salón'}],categories:[{id:'c',name:'Carta'}],paymentMethods:[{id:'m',name:'Efectivo',enabled:true,isCash:true}],version:1,updatedAtMs:1} as RestaurantConfig;
 const order={id:'o',status:'paid',subtotal:10000,discount:0,ivaTax:0,incTax:800,tax:800,tip:0,total:10800,items:[{unitPrice:10000,quantity:1,productName:'Plato'}],payments:[{amount:10800}]};
 const products=Array.from({length:501},(_,i)=>({id:'p'+i,name:'Plato',price:10000,categoryId:'c'}));
 const result=parseAndSanitizeBackup(JSON.stringify({schemaVersion:1,restaurant,orders:[order],products}),restaurant);
 assert.equal(result.products.length,501);assert.equal(result.orders[0].total,10800);assert.equal(result.orders[0].incTax,800);
 assert.throws(()=>parseAndSanitizeBackup(JSON.stringify({schemaVersion:1,restaurant,orders:[{...order,total:1}]}),restaurant),/inconsistentes/);
});


test('request limiter is bounded and does not evict active quotas',()=>{
 let now=0;
 const limit=createSlidingWindowRateLimiter(2,1000,2,()=>now);
 assert.equal(limit('a').allowed,true);assert.equal(limit('a').allowed,true);
 assert.equal(limit('a').allowed,false);assert.equal(limit('b').allowed,true);
 assert.equal(limit('c').allowed,false);assert.equal(limit('a').allowed,false);
 now=1001;assert.equal(limit('c').allowed,true);
});
test('security headers protect valid responses and 404 pages; malformed bodies are client errors',async()=>{
 const response=await fetch(srv.baseUrl+'/api/legal/profile');
 assert.equal(response.status,200);
 const profile=await response.json();assert.equal(profile.name,'Comandero');assert.equal(profile.id,'');assert.equal(profile.address,'');assert.equal(profile.email,'');
 assert.equal(response.headers.get('x-frame-options'),'DENY');
 assert.match(response.headers.get('content-security-policy')||'',/frame-ancestors/);
 const missing=await fetch(srv.baseUrl+'/missing');
 assert.equal(missing.status,404);
 assert.equal(missing.headers.get('x-frame-options'),'DENY');
 assert.match(missing.headers.get('content-security-policy')||'',/default-src 'none'|frame-ancestors 'none'/);
 const bad=await fetch(srv.baseUrl+'/api/session/authorize',{method:'POST',headers:{'Content-Type':'application/json'},body:'{'});
 assert.equal(bad.status,400);assert.equal(bad.headers.get('cache-control'),'no-store');
});

test('purchase endpoints reject unauthenticated, malformed and unenrolled sessions before storage access',async()=>{
 const body={restaurantId:'rest_cloud_1',deviceId:'device1',generation:1,month:'2026-12'};
 for(const route of ['/api/pro/purchases','/api/pro/purchases/restore']){
  const post=(token:string|undefined,data:unknown)=>fetch(srv.baseUrl+route,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(data)});
  assert.equal((await post(undefined,body)).status,401);
  assert.equal((await post('token_unverified',body)).status,401);
  assert.equal((await post('token_admin',{...body,restaurantId:'../other'})).status,400);
  assert.equal((await post('token_admin',body)).status,403);
  assert.equal((await post('token_waiter',body)).status,403);
 }
});

test('purchase routes enforce active owner/delegate sessions and preserve expired owner read access',async()=>{
 const {readLicensingStore,writeLicensingStore,getOrCreateRestaurantBilling}=await import('../server/licensingStore.ts');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'comandero-purchases-'));
 const licensingStorePath=path.join(dir,'licenses.json');
 const r='rest_purchases',authTimeSec=Math.floor(Date.now()/1000)-30;
 const store=readLicensingStore(licensingStorePath);
 const billing=getOrCreateRestaurantBilling(store,r,{ownerUid:'owner'});
 billing.proExpiresAtMs=Date.now()+3600000;billing.proRevoked=false;
 for(const uid of ['owner','delegate','waiter','ordinary','foreign']){
  const account=getOrCreateRestaurantBilling(store,'acct_'+uid,{ownerUid:uid});
  account.accountSession={uid,deviceId:'device_'+uid,generation:1,authTimeSec,restaurantId:uid==='foreign'?'other':r,issuedAtMs:Date.now()-30000,expiresAtMs:Date.now()+3600000,transfers:[]};
 }
 writeLicensingStore(licensingStorePath,store);
 const empty={suppliers:[],purchases:[],payments:[]};
 let reads=0,writes=0,delegateActive=true;
 const server=await startTestServer({
  licensingStorePath,
  verifyIdTokenFn:async token=>['owner','delegate','waiter','ordinary','foreign'].includes(token)?{uid:token,emailVerified:true,authTimeSec}:null,
  fetchMembershipFn:async (restaurant,uid)=>restaurant!==r?null:{status:uid==='delegate'&&!delegateActive?'revoked':'active',role:uid==='waiter'?'mesero':'admin'},
  fetchRestaurantOwnerFn:async restaurant=>restaurant===r?'owner':'',
  fetchDelegateUidFn:async()=> 'delegate',
  purchaseRepository:{list:async()=>{reads++;return empty;},listMonth:async()=>{reads++;return {state:empty,allPendingCop:0};},mutate:async()=>{writes++;return {status:'ok' as const,state:empty};}}
 });
 try{
  const post=(uid:string,extra:Record<string,unknown>={},route='/api/pro/purchases')=>fetch(server.baseUrl+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+uid},body:JSON.stringify({restaurantId:r,deviceId:'device_'+uid,generation:1,month:'2026-12',...extra})});
  const action={kind:'supplier',supplier:{id:'s',name:'Proveedor',contact:'',archived:false}};
  const restore={kind:'restore',backup:{schemaVersion:1,restaurantId:r,...empty}};
  assert.equal((await post('owner')).status,200);
  assert.equal((await post('delegate',{action})).status,200);
  assert.equal((await post('owner',{action:restore},'/api/pro/purchases/restore')).status,200);
  assert.equal((await post('delegate',{action:restore},'/api/pro/purchases/restore')).status,403);
  assert.equal((await post('owner',{action:restore})).status,400);
  assert.equal((await post('owner',{},'/api/pro/purchases/restore')).status,400);
  assert.equal((await post('waiter',{action})).status,403);
  assert.equal((await post('ordinary',{action})).status,403);
  assert.equal((await post('foreign')).status,403);
  assert.equal((await post('owner',{generation:2})).status,403);
  assert.equal((await post('owner',{deviceId:'wrong'})).status,403);
  delegateActive=false;assert.equal((await post('delegate')).status,403);delegateActive=true;
  const updated=readLicensingStore(licensingStorePath);updated.restaurants[r].proExpiresAtMs=Date.now()-1000;writeLicensingStore(licensingStorePath,updated);
  const expired=await post('owner');assert.equal(expired.status,200);assert.equal((await expired.json()).readOnly,true);
  assert.equal((await post('owner',{action})).status,403);
  assert.equal((await post('delegate')).status,403);
  assert.equal(reads,2);assert.equal(writes,2);
 }finally{await server.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('expense routes enforce active roles and owner-only restore/void',async()=>{
 const {readLicensingStore,writeLicensingStore,getOrCreateRestaurantBilling}=await import('../server/licensingStore.ts');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'comandero-expenses-'));
 const licensingStorePath=path.join(dir,'licenses.json');
 const r='rest_expenses',authTimeSec=Math.floor(Date.now()/1000)-30;
 const store=readLicensingStore(licensingStorePath);
 const billing=getOrCreateRestaurantBilling(store,r,{ownerUid:'owner'});
 billing.proExpiresAtMs=Date.now()+3600000;billing.proRevoked=false;
 for(const uid of ['owner','delegate','waiter','ordinary','foreign']){
  const account=getOrCreateRestaurantBilling(store,'acct_'+uid,{ownerUid:uid});
  account.accountSession={uid,deviceId:'device_'+uid,generation:1,authTimeSec,restaurantId:uid==='foreign'?'other':r,issuedAtMs:Date.now()-30000,expiresAtMs:Date.now()+3600000,transfers:[]};
 }
 writeLicensingStore(licensingStorePath,store);
 const empty=[] as import('../src/utils/expenseLedger').ExpenseEntry[];
 let reads=0,writes=0,delegateActive=true;
 const server=await startTestServer({
  licensingStorePath,
  verifyIdTokenFn:async token=>['owner','delegate','waiter','ordinary','foreign'].includes(token)?{uid:token,emailVerified:true,authTimeSec}:null,
  fetchMembershipFn:async (restaurant,uid)=>restaurant!==r?null:{status:uid==='delegate'&&!delegateActive?'revoked':'active',role:uid==='waiter'?'mesero':'admin'},
  fetchRestaurantOwnerFn:async restaurant=>restaurant===r?'owner':'',
  fetchDelegateUidFn:async()=> 'delegate',
  expenseRepository:{list:async()=>{reads++;return empty;},mutate:async()=>{writes++;return {status:'ok' as const,entries:empty};}}
 });
 try{
  const post=(uid:string,extra:Record<string,unknown>={},route='/api/pro/expenses')=>fetch(server.baseUrl+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+uid},body:JSON.stringify({restaurantId:r,deviceId:'device_'+uid,generation:1,month:'2026-12',...extra})});
  const action={kind:'expense',expense:{id:'m2026-12_12345678-1234-1234-1234-123456789abc',date:'2026-12-10',category:'rent',description:'Arriendo',amountCop:100000,reference:'',notes:''}};
  const restore={kind:'restore',backup:{schemaVersion:1,restaurantId:r,month:'2026-12',entries:empty}};
  assert.equal((await post('owner')).status,200);
  assert.equal((await post('delegate',{action})).status,200);
  assert.equal((await post('owner',{action:restore},'/api/pro/expenses/restore')).status,200);
  assert.equal((await post('delegate',{action:restore},'/api/pro/expenses/restore')).status,403);
  assert.equal((await post('owner',{action:restore})).status,400);
  assert.equal((await post('owner',{},'/api/pro/expenses/restore')).status,400);
  assert.equal((await post('delegate',{action:{kind:'void',id:action.expense.id}})).status,403);
  assert.equal((await post('owner',{action:{kind:'void',id:action.expense.id}})).status,200);
  assert.equal((await post('waiter',{action})).status,403);
  assert.equal((await post('ordinary',{action})).status,403);
  assert.equal((await post('foreign')).status,403);
  assert.equal((await post('owner',{generation:2})).status,403);
  assert.equal((await post('owner',{deviceId:'wrong'})).status,403);
  delegateActive=false;assert.equal((await post('delegate')).status,403);delegateActive=true;
  const updated=readLicensingStore(licensingStorePath);updated.restaurants[r].proExpiresAtMs=Date.now()-1000;writeLicensingStore(licensingStorePath,updated);
  const expired=await post('owner');assert.equal(expired.status,200);assert.equal((await expired.json()).readOnly,true);
  assert.equal((await post('owner',{action})).status,403);
  assert.equal((await post('delegate')).status,403);
  assert.equal(reads,2);assert.equal(writes,3);
 }finally{await server.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('promotion recovery requires original signed permission and active session; expiry restricts recovery to owner',async()=>{
 const {readLicensingStore,writeLicensingStore,getOrCreateRestaurantBilling}=await import('../server/licensingStore.ts');
 const {issuePromotionRecoveryPermit}=await import('../server/menuOfferRepository.ts');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'comandero-offers-'));
 const licensingStorePath=path.join(dir,'licenses.json'),r='rest_offers',authTimeSec=Math.floor(Date.now()/1000)-30;
 const store=readLicensingStore(licensingStorePath),billing=getOrCreateRestaurantBilling(store,r,{ownerUid:'owner'});
 billing.proExpiresAtMs=Date.now()+3600000;billing.proRevoked=false;
 const users=['owner','cashier','waiter','foreign'];
 for(const uid of users){const a=getOrCreateRestaurantBilling(store,'acct_'+uid,{ownerUid:uid});a.accountSession={uid,deviceId:'device_'+uid,generation:1,authTimeSec,restaurantId:uid==='foreign'?'other':r,issuedAtMs:Date.now()-30000,expiresAtMs:Date.now()+3600000,transfers:[]};}
 writeLicensingStore(licensingStorePath,store);
 const secret='qa-only-promotion-recovery-secret-123456789',oldSecret=process.env.PRO_MENU_OFFER_RECOVERY_SECRET,oldGate=process.env.PRO_MENU_OFFER_MUTATIONS;
 process.env.PRO_MENU_OFFER_RECOVERY_SECRET=secret;process.env.PRO_MENU_OFFER_MUTATIONS='true';
 let recoveries=0,removalChecks=0,changes=0,claimCalls=0,settleCalls=0,inspectCalls=0,releaseCalls=0,reconcileCalls=0;
 const order={id:'ord1',restaurantId:r,version:2,updatedAtMs:Date.now()} as import('../src/types/models').OrderRecord;
 const server=await startTestServer({licensingStorePath,verifyIdTokenFn:async token=>users.includes(token)?{uid:token,emailVerified:true,authTimeSec}:null,
 fetchMembershipFn:async(rest,uid)=>rest!==r?null:{status:'active',role:uid==='cashier'?'cajero':uid==='waiter'?'mesero':'admin'},
 fetchRestaurantOwnerFn:async rest=>rest===r?'owner':'',
 menuOfferRepository:{checkoutRecoverySnapshots:async(rest,orderId,uid,session,input)=>{assert.equal(rest,r);assert.equal(orderId,'ord1');assert.equal(uid,'owner');assert.equal(session.authTimeSec,authTimeSec);assert.deepEqual(input,{attemptId:'attempt1',kind:'settled'});return {status:'forbidden' as const};},releaseCheckoutWithoutPayment:async(rest,orderId,uid,session,input)=>{releaseCalls++;assert.equal(uid,'owner');assert.equal(rest,r);assert.equal(orderId,'ord1');assert.equal(session.authTimeSec,authTimeSec);assert.deepEqual(input,{attemptId:'attempt1',expectedVersion:2,noMoneyReceived:true,reason:'Verificado sin dinero recibido.'});return {status:'forbidden' as const};},inspectCheckoutRecovery:async(rest,orderId,uid,session)=>{inspectCalls++;assert.equal(rest,r);assert.equal(orderId,'ord1');assert.equal(uid,'owner');assert.equal(session.authTimeSec,authTimeSec);return {status:'forbidden' as const};},settleCheckoutClaim:async(input,session,payment,recovery)=>{if(recovery){reconcileCalls++;assert.deepEqual(recovery,{moneyReceived:true,reason:'Dinero recibido y verificado.'});}else settleCalls++;assert.equal(input.uid,'owner');assert.equal(session.authTimeSec,authTimeSec);assert.deepEqual(payment,{tip:0,payments:[{paymentId:'pay1',methodId:'cash',amount:1000,receivedAmount:1000}]});return {status:'forbidden' as const};},acquireCheckoutClaim:async(input,session)=>{claimCalls++;assert.equal(input.uid,'owner');assert.equal(input.attemptId,'attempt1');assert.equal(session.authTimeSec,authTimeSec);return {status:'forbidden' as const};},list:async()=>[],quote:async()=>({status:'invalid' as const}),mutate:async()=>({status:'invalid' as const}),canAuthorizeRemoval:async()=>{removalChecks++;return true;},changeOrderOffer:async()=>{changes++;return {status:'expired' as const};},recoverOrderOffer:async()=>{recoveries++;return {status:'ok' as const,outcome:'fenced' as const,version:2,order};}}});
 try{
  const operation={kind:'remove',expectedVersion:1};
  const permit=(uid:string)=>issuePromotionRecoveryPermit(secret,uid,r,'ord1',operation);
  const post=(uid:string,route:string,extra:Record<string,unknown>={})=>fetch(server.baseUrl+'/api/pro/menu-offers/'+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+uid},body:JSON.stringify({restaurantId:r,deviceId:'device_'+uid,generation:1,orderId:'ord1',operation,permit:permit(uid),...extra})});
  const oldClaimGate=process.env.PRO_MENU_OFFER_CHECKOUT_CLAIMS;
  try{
   const payload={attemptId:'attempt1',cashSessionId:'cash1',orderVersion:2,uid:'forged'};
   process.env.PRO_MENU_OFFER_CHECKOUT_CLAIMS='false';
   const prematureApply={operation:{kind:'apply',quote:{offerId:'offer1'}}};
   assert.equal((await post('owner','permit',prematureApply)).status,503);
   assert.equal((await post('owner','change',prematureApply)).status,503);
   const previewOnly=await post('owner','available');
   assert.equal(previewOnly.status,200);assert.equal((await previewOnly.json()).checkoutReady,false);
   assert.equal((await post('owner','checkout-claim',payload)).status,503);
   process.env.PRO_MENU_OFFER_CHECKOUT_CLAIMS='true';
   assert.equal((await post('owner','checkout-claim',{...payload,orderVersion:0})).status,400);
   assert.equal((await post('owner','checkout-claim',payload)).status,403);
   assert.equal(claimCalls,1);
   const settlement={...payload,payment:{tip:0,payments:[{paymentId:'pay1',methodId:'cash',amount:1000,receivedAmount:1000,cashierId:'forged'}]}};
   process.env.PRO_MENU_OFFER_CHECKOUT_CLAIMS='false';
   assert.equal((await post('owner','checkout-settle',settlement)).status,503);
   process.env.PRO_MENU_OFFER_CHECKOUT_CLAIMS='true';
   assert.equal((await post('owner','checkout-settle',{...settlement,payment:{tip:0,payments:[]}})).status,400);
   assert.equal((await post('owner','checkout-settle',settlement)).status,403);
   assert.equal(settleCalls,1);

   const previousRecoveryGate=process.env.PRO_MENU_OFFER_CHECKOUT_RECOVERY;
   try{
    const release={...payload,action:'release',noMoneyReceived:true,reason:'Verificado sin dinero recibido.'};
    const reconcile={...settlement,action:'reconcile',moneyReceived:true,reason:'Dinero recibido y verificado.'};
    process.env.PRO_MENU_OFFER_CHECKOUT_RECOVERY='false';
    assert.equal((await post('owner','checkout-recovery',{action:'inspect'})).status,503);
    assert.equal((await post('owner','checkout-recovery-snapshots',{attemptId:'attempt1',kind:'settled'})).status,503);
    process.env.PRO_MENU_OFFER_CHECKOUT_RECOVERY='true';
    process.env.PRO_MENU_OFFER_CHECKOUT_CLAIMS='false';
    process.env.PRO_MENU_OFFER_MUTATIONS='false';
    assert.equal((await post('owner','checkout-recovery',{action:'inspect'})).status,403);
    assert.equal((await post('owner','checkout-recovery-snapshots',{attemptId:'attempt1',kind:'all'})).status,400);
    assert.equal((await post('owner','checkout-recovery-snapshots',{attemptId:'attempt1',kind:'settled',uid:'forged'})).status,403);
    assert.equal((await post('owner','checkout-recovery',{...release,noMoneyReceived:false})).status,400);
    assert.equal((await post('owner','checkout-recovery',{...release,moneyReceived:true})).status,400);
    assert.equal((await post('owner','checkout-recovery',release)).status,403);
    assert.equal((await post('owner','checkout-recovery',{...reconcile,payment:{tip:0,payments:[]}})).status,400);
    assert.equal((await post('owner','checkout-recovery',reconcile)).status,403);
    assert.equal(inspectCalls,1);assert.equal(releaseCalls,1);assert.equal(reconcileCalls,1);assert.equal(settleCalls,1);
   }finally{
    process.env.PRO_MENU_OFFER_MUTATIONS='true';
    if(previousRecoveryGate===undefined)delete process.env.PRO_MENU_OFFER_CHECKOUT_RECOVERY;else process.env.PRO_MENU_OFFER_CHECKOUT_RECOVERY=previousRecoveryGate;
   }


  }finally{if(oldClaimGate===undefined)delete process.env.PRO_MENU_OFFER_CHECKOUT_CLAIMS;else process.env.PRO_MENU_OFFER_CHECKOUT_CLAIMS=oldClaimGate;}
  assert.equal((await post('owner','permit')).status,200);
  assert.equal((await post('cashier','recover')).status,200);
  assert.equal((await post('owner','recover',{permit:permit('cashier')})).status,403);
  assert.equal((await post('owner','recover',{operation:{...operation,expectedVersion:9}})).status,403);
  assert.equal((await post('foreign','recover')).status,403);
  assert.equal((await post('waiter','recover')).status,403);
  assert.equal((await post('owner','recover',{generation:2})).status,403);
  const expired=readLicensingStore(licensingStorePath);expired.restaurants[r].proExpiresAtMs=Date.now()-1000;writeLicensingStore(licensingStorePath,expired);
  assert.equal((await post('owner','permit')).status,403);
  assert.equal((await post('cashier','recover')).status,403);
  const response=await post('owner','recover');assert.equal(response.status,200);assert.equal((await response.json()).order.id,'ord1');
  process.env.PRO_MENU_OFFER_MUTATIONS='false';
  assert.equal((await post('owner','change')).status,503);
  assert.equal((await post('owner','recover')).status,200);
  assert.equal(recoveries,3);assert.equal(removalChecks,1);assert.equal(changes,0);
 }finally{await server.close();fs.rmSync(dir,{recursive:true,force:true});if(oldSecret===undefined)delete process.env.PRO_MENU_OFFER_RECOVERY_SECRET;else process.env.PRO_MENU_OFFER_RECOVERY_SECRET=oldSecret;if(oldGate===undefined)delete process.env.PRO_MENU_OFFER_MUTATIONS;else process.env.PRO_MENU_OFFER_MUTATIONS=oldGate;}
});
