import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { createServerApp } from '../server.ts';
import {
  DEFAULT_COMMERCIAL_CONFIG,
  normalizeCommercialConfig,
  resolveCycleAmountCop,
  resolveCycleDurationDays,
} from '../src/config/pricingConfig.ts';
import {
  evaluateVerifiedEntitlement,
  parseSignedEntitlementToken,
  verifyEntitlementSignature,
} from '../src/utils/licenseCrypto.ts';
import {
  generateBatchLicenseCodes,
  getOrCreateRestaurantBilling,
  loadOrGenerateSigningKeys,
  readLicensingStore,
  writeLicensingStore,
  redeemLicenseCodeInStore,
  signEntitlementPayload,
} from '../server/licensingStore.ts';
import type { SignedEntitlementPayload } from '../src/types/models.ts';
import { isBillingOwnerAccount } from '../src/utils/commercialAccess.ts';

const TEST_ENTITLEMENT_SECRET = 'phase5_entitlement_secret_at_least_32_bytes_long_ok';
const TEST_ACTIVATION_SECRET = 'phase5_activation_secret_key_for_hmac';

async function startPhase5Server() {
  const sessionEpoch=Math.floor(Date.now()/1000)-100;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comandero-p5-'));
  const storePath = path.join(tmpDir, 'entitlements.json');
  const licensingStorePath = path.join(tmpDir, 'licensing-store.json');
  const signingKeyStorePath = path.join(tmpDir, 'signing-keys.json');

  // Seed legacy verified record for rest_legacy
  fs.writeFileSync(
    storePath,
    JSON.stringify(
      {
        rest_legacy: {
          restaurantId: 'rest_legacy',
          verifiedByUid: 'u_legacy_admin',
          nequiReference: 'NEQ-OLD-777',
          amountCop: 30000,
          currency: 'COP',
          issuedAtMs: Date.now() - 86400_000,
          tokenDigest: 'abc',
        },
      },
      null,
      2
    )
  );

  const app = createServerApp({
    entitlementSecret: TEST_ENTITLEMENT_SECRET,
    activationSecret: TEST_ACTIVATION_SECRET,
    entitlementStorePath: storePath,
    licensingStorePath,
    signingKeyStorePath,
    rateLimitVerifyMax: 30,
    rateLimitCheckMax: 100,
    rateLimitWindowMs: 60_000,
    verifyIdTokenFn: async (token) => {
      if (/^session_alice_[1234]$/.test(token)) return {uid:'session_alice',emailVerified:true,authTimeSec:sessionEpoch+Number(token.slice(-1))};
      if (token === 'session_free') return {uid:'session_free',emailVerified:true,authTimeSec:sessionEpoch};
      if (token === 'session_bob') return {uid:'session_bob',emailVerified:true,authTimeSec:sessionEpoch};
      if (token === 'token_platform') return { uid: 'u_platform', emailVerified: true };
      if (token === 'token_admin_1') return { uid: 'u_admin_1', emailVerified: true };
      if (token === 'token_admin_2') return { uid: 'u_admin_2', emailVerified: true };
      if (token === 'token_waiter_1') return { uid: 'u_waiter_1', emailVerified: true };
      if (token === 'token_legacy_admin') return { uid: 'u_legacy_admin', emailVerified: true };
      if (token === 'token_other_admin') return { uid: 'u_other_admin', emailVerified: true };
      return null;
    },
    fetchMembershipFn: async (restaurantId, uid) => {
      if (restaurantId === 'rest_1') {
        if (uid === 'u_admin_1' || uid === 'u_admin_2') return { status: 'active', role: 'admin' };
        if (uid === 'u_waiter_1') return { status: 'active', role: 'mesero' };
      }
      if (restaurantId === 'rest_legacy' && uid === 'u_legacy_admin') {
        return { status: 'active', role: 'admin' };
      }
      if (restaurantId === 'rest_other' && uid === 'u_other_admin') {
        return { status: 'active', role: 'admin' };
      }
      return null;
    },
    fetchDelegateUidFn:async restaurantId=>restaurantId==='rest_1'?'u_admin_2':'',
    fetchRestaurantOwnerFn: async restaurantId=>({rest_1:'u_admin_1',rest_other:'u_other_admin',rest_legacy:'u_legacy_admin'} as Record<string,string>)[restaurantId]||'',
    fetchPlatformAdminFn: async (uid) => uid === 'u_platform',
  });

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Invalid test server address');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    tmpDir,
    licensingStorePath,
    signingKeyStorePath,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

let srv: Awaited<ReturnType<typeof startPhase5Server>>;

before(async () => {
  srv = await startPhase5Server();
});

after(async () => {
  await srv.close();
});

test('Configuración comercial dinámica: resuelve precios y ciclos sin constantes rígidas', () => {
  const custom = normalizeCommercialConfig({
    ...DEFAULT_COMMERCIAL_CONFIG,
    localAdFreePlan: { ...DEFAULT_COMMERCIAL_CONFIG.localAdFreePlan, priceCop: 35000 },
    basicPlan: { ...DEFAULT_COMMERCIAL_CONFIG.basicPlan, monthlyPriceCop: 22900 },
    proPlan: {
      ...DEFAULT_COMMERCIAL_CONFIG.proPlan,
      monthlyPriceCop: 12900,
      quarterlyPriceCop: 34900,
      maxDevices: 7,
    },
  });
  assert.equal(resolveCycleAmountCop('local_ad_free', 'permanent', custom), 35000);
  assert.equal(resolveCycleAmountCop('basic', 'monthly', custom), 22900);
  assert.equal(resolveCycleAmountCop('pro', 'monthly', custom), 12900);
  assert.equal(resolveCycleAmountCop('pro', 'quarterly', custom), 34900);
  assert.equal(resolveCycleDurationDays('annual', custom), 365);
  assert.equal(custom.proPlan.maxDevices, 7);
  assert.equal(custom.basicPlan.monthlyPriceCop, 22900);
  assert.equal(custom.basicPlan.maxDevices, 1);
});


test('Plan Básico mensual: código fija precio de compra, activa 1 dispositivo y vence tras su período', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'comandero-basic-'));
  try {
    const store = readLicensingStore(path.join(tmp, 'licensing.json'));
    const signingKeys = loadOrGenerateSigningKeys(path.join(tmp, 'signing-keys.json'));
    store.commercialConfig.basicPlan.monthlyPriceCop = 19900;

    const [issued] = generateBatchLicenseCodes({
      store,
      actorUid: 'u_platform',
      planTier: 'basic',
      cycle: 'monthly',
      targetRestaurantId: 'rest_basic',
      quantity: 1,
    });
    assert.equal(issued.summary.amountCop, 19900);
    assert.equal(issued.summary.cycle, 'monthly');
    assert.equal(issued.summary.durationDays, 30);
    assert.equal(issued.summary.maxDevices, 1);

    // A later price change must not rewrite an already issued purchase.
    store.commercialConfig.basicPlan.monthlyPriceCop = 25900;
    assert.equal(store.licenseCodes[issued.summary.id].amountCop, 19900);

    const redeemed = redeemLicenseCodeInStore({
      store,
      signingKeys,
      rawCode: issued.rawCode,
      restaurantId: 'rest_basic',
      actorUid: 'u_basic_owner',
      nequiReference: 'NEQ-BASIC-01',
      nowMs: Date.now(),
    });
    assert.equal(redeemed.payload.planTier, 'basic');
    assert.equal(redeemed.payload.maxDevices, 1);
    assert.ok(typeof redeemed.payload.basicExpiresAtMs === 'number');

    const active = evaluateVerifiedEntitlement({
      payload: redeemed.payload,
      expectedRestaurantId: 'rest_basic',
      nowMs: Date.now() + 15 * 24 * 60 * 60 * 1000,
    });
    assert.equal(active.planTier, 'basic');
    assert.equal(active.basicActive, true);
    assert.equal(active.maxDevices, 1);

    const expired = evaluateVerifiedEntitlement({
      payload: redeemed.payload,
      expectedRestaurantId: 'rest_basic',
      nowMs: redeemed.payload.basicExpiresAtMs! + 96 * 60 * 60 * 1000,
    });
    assert.equal(expired.basicActive, false);
    assert.equal(expired.planTier, 'free');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Criptografía ECDSA P-256: verifica firma válida offline, rechaza alteraciones y separa adFreePermanent de Pro', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'comandero-ecdsa-'));
  try {
    const keys = loadOrGenerateSigningKeys(path.join(tmp, 'keys.json'));
    const nowMs = Date.now();
    const payload: SignedEntitlementPayload = {
      version: 1,
      jti: 'jti_crypto_test_1',
      keyId: keys.keyId,
      restaurantId: 'rest_crypto_test',
      planTier: 'pro',
      adFreePermanent: true,
      proActive: true,
      proExpiresAtMs: nowMs + 10 * 24 * 60 * 60 * 1000,
      maxDevices: 5,
      gracePeriodMs: 72 * 60 * 60 * 1000,
      offlineCheckMaxMs: 336 * 60 * 60 * 1000,
      issuedAtMs: nowMs,
      lastValidatedAtMs: nowMs,
      revocationEpoch: 1,
    };

    const token = signEntitlementPayload(payload, keys);
    const verified = await verifyEntitlementSignature(token, keys.publicJwk);
    assert.ok(verified);
    assert.equal(verified.restaurantId, 'rest_crypto_test');

    // Tamper payload
    const [b64, sig] = token.split('.');
    const decoded = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8')) as SignedEntitlementPayload;
    decoded.maxDevices = 99;
    const tamperedB64 = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64url');
    const tamperedResult = await verifyEntitlementSignature(`${tamperedB64}.${sig}`, keys.publicJwk);
    assert.equal(tamperedResult, null);

    // Grace period & expiration evaluation while preserving adFreePermanent
    const insideGrace = evaluateVerifiedEntitlement({
      payload: verified,
      expectedRestaurantId: 'rest_crypto_test',
      nowMs: payload.proExpiresAtMs! + 24 * 60 * 60 * 1000, // +1 day (inside 72h grace)
      lastVerifiedMonotonicMs: nowMs,
    });
    assert.equal(insideGrace.inGracePeriod, true);
    assert.equal(insideGrace.proSyncActive, true);
    assert.equal(insideGrace.adFreePermanent, true);

    const afterGrace = evaluateVerifiedEntitlement({
      payload: verified,
      expectedRestaurantId: 'rest_crypto_test',
      nowMs: payload.proExpiresAtMs! + 96 * 60 * 60 * 1000, // +96h (past 72h grace)
      lastVerifiedMonotonicMs: nowMs,
    });
    assert.equal(afterGrace.proExpired, true);
    assert.equal(afterGrace.proSyncActive, false);
    assert.equal(afterGrace.planTier, 'local_ad_free'); // Keeps permanent ad-free!
    assert.equal(afterGrace.adFreePermanent, true);
    assert.equal(afterGrace.adFreeActive, true);
    assert.equal(afterGrace.maxDevices, 1);

    // Anti-clock-tampering: rolling system clock backward > 10 min suspends Pro sync cleanly
    const rolledBack = evaluateVerifiedEntitlement({
      payload: verified,
      expectedRestaurantId: 'rest_crypto_test',
      nowMs: nowMs - 2 * 60 * 60 * 1000,
      lastVerifiedMonotonicMs: nowMs,
    });
    assert.equal(rolledBack.clockTampered, true);
    assert.equal(rolledBack.proSyncActive, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Aislamiento estricto de Platform Admin vs Administrador de Restaurante', async () => {
  // Restaurant admin CANNOT access platform-admin endpoints
  const restAdminOverview = await fetch(`${srv.baseUrl}/api/platform-admin/overview`, {
    headers: { Authorization: 'Bearer token_admin_1' },
  });
  assert.equal(restAdminOverview.status, 403);

  const restAdminGen = await fetch(`${srv.baseUrl}/api/platform-admin/codes/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_admin_1',
    },
    body: JSON.stringify({ planTier: 'pro', cycle: 'monthly', quantity: 1 }),
  });
  assert.equal(restAdminGen.status, 403);

  // Platform admin succeeds
  const platOverview = await fetch(`${srv.baseUrl}/api/platform-admin/overview`, {
    headers: { Authorization: 'Bearer token_platform' },
  });
  assert.equal(platOverview.status, 200);
  const overviewJson = (await platOverview.json()) as { ok: boolean };
  assert.equal(overviewJson.ok, true);
});

test('Códigos CSPRNG de un solo uso y atomicidad ante canje concurrente', async () => {
  // Platform admin generates 1 Pro monthly code targeted to rest_1
  const genRes = await fetch(`${srv.baseUrl}/api/platform-admin/codes/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_platform',
    },
    body: JSON.stringify({
      planTier: 'pro',
      cycle: 'monthly',
      targetRestaurantId: 'rest_1',
      quantity: 1,
      notes: 'Prueba concurrencia',
    }),
  });
  assert.equal(genRes.status, 200);
  const genData = (await genRes.json()) as {
    ok: boolean;
    created: Array<{ rawCode: string; summary: { id: string } }>;
  };
  const rawCode = genData.created[0].rawCode;
  assert.match(rawCode, /^CMD-(PRO|LOC|BAS)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  // Ensure server store saved hash ONLY, not plaintext code
  const persistedRaw = fs.readFileSync(srv.licensingStorePath, 'utf8');
  assert.equal(persistedRaw.includes(rawCode), false);

  // Another restaurant admin CANNOT redeem a code bound to rest_1
  const wrongRestRes = await fetch(`${srv.baseUrl}/api/licensing/redeem-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_other_admin',
    },
    body: JSON.stringify({
      restaurantId: 'rest_other',
      code: rawCode,
      nequiReference: 'NEQ-X',
    }),
  });
  assert.equal(wrongRestRes.status, 403);

  // Waiter CANNOT redeem commercial license codes
  const waiterRes = await fetch(`${srv.baseUrl}/api/licensing/redeem-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_waiter_1',
    },
    body: JSON.stringify({ restaurantId: 'rest_1', code: rawCode }),
  });
  assert.equal(waiterRes.status, 403);

  // Two requests by the owner of rest_1 try to redeem the exact same code concurrently: ONLY 1 succeeds!
  const [r1, r2] = await Promise.all([
    fetch(`${srv.baseUrl}/api/licensing/redeem-code`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_admin_1',
      },
      body: JSON.stringify({
        restaurantId: 'rest_1',
        restaurantName: 'Restaurante Uno',
        code: rawCode,
        nequiReference: 'NEQ-CONC-1',
      }),
    }),
    fetch(`${srv.baseUrl}/api/licensing/redeem-code`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_admin_1',
      },
      body: JSON.stringify({
        restaurantId: 'rest_1',
        restaurantName: 'Restaurante Uno',
        code: rawCode,
        nequiReference: 'NEQ-CONC-2',
      }),
    }),
  ]);

  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [200, 409]);

  // Verify signed token of winner
  const winnerBody = (await (r1.status === 200 ? r1 : r2).json()) as {
    token: string;
    signingPublicKey: { publicJwk: JsonWebKey };
  };
  const verifiedPayload = await verifyEntitlementSignature(
    winnerBody.token,
    winnerBody.signingPublicKey.publicJwk
  );
  assert.ok(verifiedPayload);
  assert.equal(verifiedPayload.proActive, true);
  assert.equal(verifiedPayload.maxDevices, 5);
});

test('Código revocado no puede ser canjeado', async () => {
  const genRes = await fetch(`${srv.baseUrl}/api/platform-admin/codes/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_platform',
    },
    body: JSON.stringify({
      planTier: 'local_ad_free',
      cycle: 'permanent',
      targetRestaurantId: '*',
      quantity: 1,
    }),
  });
  const { created } = (await genRes.json()) as {
    created: Array<{ rawCode: string; summary: { id: string } }>;
  };
  const codeId = created[0].summary.id;
  const rawCode = created[0].rawCode;

  const revokeRes = await fetch(`${srv.baseUrl}/api/platform-admin/codes/revoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_platform',
    },
    body: JSON.stringify({ codeId, reason: 'Error de emisión' }),
  });
  assert.equal(revokeRes.status, 200);

  const redeemRevoked = await fetch(`${srv.baseUrl}/api/licensing/redeem-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_other_admin',
    },
    body: JSON.stringify({ restaurantId: 'rest_other', code: rawCode }),
  });
  assert.equal(redeemRevoked.status, 409);
});

test('Límite atómico de dispositivos (1 en Gratis, 5 en Pro) y reemplazo tras revocación', async () => {
  // rest_other starts on Free plan (maxDevices = 1)
  const dev1 = await fetch(`${srv.baseUrl}/api/licensing/devices/authorize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_other_admin',
    },
    body: JSON.stringify({
      restaurantId: 'rest_other',
      restaurantName: 'Otro Bar',
      deviceId: 'dev_free_1',
      deviceLabel: 'Caja 1',
      userName: 'Admin',
    }),
  });
  assert.equal(dev1.status, 200);

  // 2nd device on Free MUST be blocked with 409 device_limit_reached
  const dev2 = await fetch(`${srv.baseUrl}/api/licensing/devices/authorize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_other_admin',
    },
    body: JSON.stringify({
      restaurantId: 'rest_other',
      deviceId: 'dev_free_2',
      deviceLabel: 'Mesero 1',
      userName: 'Mesero',
    }),
  });
  assert.equal(dev2.status, 409);

  // On rest_1 (Pro active -> maxDevices = 5), dev_p1..dev_p5 succeed, and concurrent dev_p5/dev_p6 only allows 1!
  for (let i = 1; i <= 4; i += 1) {
    const res = await fetch(`${srv.baseUrl}/api/licensing/devices/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_admin_1',
      },
      body: JSON.stringify({
        restaurantId: 'rest_1',
        deviceId: `dev_pro_${i}`,
        deviceLabel: `Equipo ${i}`,
        userName: `User ${i}`,
      }),
    });
    assert.equal(res.status, 200);
  }

  // Concurrent race for the 5th and final device slot!
  const [slot5a, slot5b] = await Promise.all([
    fetch(`${srv.baseUrl}/api/licensing/devices/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_admin_1',
      },
      body: JSON.stringify({
        restaurantId: 'rest_1',
        deviceId: 'dev_pro_5a',
        deviceLabel: 'Equipo 5A',
        userName: 'User 5A',
      }),
    }),
    fetch(`${srv.baseUrl}/api/licensing/devices/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_admin_2',
      },
      body: JSON.stringify({
        restaurantId: 'rest_1',
        deviceId: 'dev_pro_5b',
        deviceLabel: 'Equipo 5B',
        userName: 'User 5B',
      }),
    }),
  ]);
  assert.deepEqual([slot5a.status, slot5b.status].sort(), [200, 409]);

  // Revoke dev_pro_1 and replace with dev_pro_replacement
  const revRes = await fetch(`${srv.baseUrl}/api/licensing/devices/revoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_admin_1',
    },
    body: JSON.stringify({
      restaurantId: 'rest_1',
      deviceId: 'dev_pro_1',
      status: 'revoked',
    }),
  });
  assert.equal(revRes.status, 200);

  const replRes = await fetch(`${srv.baseUrl}/api/licensing/devices/authorize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_admin_1',
    },
    body: JSON.stringify({
      restaurantId: 'rest_1',
      deviceId: 'dev_pro_replacement',
      deviceLabel: 'Reemplazo',
      userName: 'Reemplazo',
    }),
  });
  assert.equal(replRes.status, 200);
});

test('Vinculación temporal QR/LNK: separada de licencias comerciales, 1 solo uso y respeta límite', async () => {
  // Revoke dev_pro_2 so rest_1 has 4 active devices and room for 1 link
  await fetch(`${srv.baseUrl}/api/licensing/devices/revoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_admin_1',
    },
    body: JSON.stringify({ restaurantId: 'rest_1', deviceId: 'dev_pro_2', status: 'revoked' }),
  });

  const createLink = await fetch(`${srv.baseUrl}/api/licensing/device-links/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_admin_1',
    },
    body: JSON.stringify({
      restaurantId: 'rest_1',
      restaurantName: 'Restaurante Uno',
      role: 'mesero',
      inviteCode: 'INV_TEST_SINGLE',
    }),
  });
  assert.equal(createLink.status, 200);
  const { deviceLink } = (await createLink.json()) as {
    deviceLink: { linkCode: string; qrPayload: string; role: string };
  };
  assert.match(deviceLink.linkCode, /^LNK-/);
  const parsedQr = JSON.parse(deviceLink.qrPayload) as { linkCode: string; type: string };
  assert.equal(parsedQr.type, 'comandero_device_link');

  // Redeem once -> 200
  const redeem1 = await fetch(`${srv.baseUrl}/api/licensing/device-links/redeem`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_waiter_1',
    },
    body: JSON.stringify({
      linkCode: deviceLink.linkCode,
      deviceId: 'dev_linked_qr_1',
      deviceLabel: 'Tablet Mesero',
      userName: 'Mesero QR',
    }),
  });
  assert.equal(redeem1.status, 200);

  // Second attempt with same LNK code MUST fail with 409
  const redeem2 = await fetch(`${srv.baseUrl}/api/licensing/device-links/redeem`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_waiter_1',
    },
    body: JSON.stringify({
      linkCode: deviceLink.linkCode,
      deviceId: 'dev_linked_qr_2',
    }),
  });
  assert.equal(redeem2.status, 409);

  // Commercial license code check-in MUST reject LNK code cleanly
  const mixAttempt = await fetch(`${srv.baseUrl}/api/licensing/redeem-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_admin_1',
    },
    body: JSON.stringify({ restaurantId: 'rest_1', code: deviceLink.linkCode }),
  });
  assert.equal(mixAttempt.status, 403);
});

test('Migración verificable de beneficios previos sin aceptar declaraciones falsas del cliente', async () => {
  // rest_legacy has verified server record in entitlements.json -> auto-migrates to adFreePermanent
  const legacyRes = await fetch(`${srv.baseUrl}/api/licensing/check-status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_legacy_admin',
    },
    body: JSON.stringify({ restaurantId: 'rest_legacy', deviceId: 'dev_leg_1' }),
  });
  assert.equal(legacyRes.status, 200);
  const legacyJson = (await legacyRes.json()) as {
    payload: SignedEntitlementPayload;
  };
  assert.equal(legacyJson.payload.adFreePermanent, true);
  assert.equal(legacyJson.payload.planTier, 'local_ad_free');

  // Forged migration without server record or valid HMAC token MUST return 403
  const forgedMigrate = await fetch(`${srv.baseUrl}/api/licensing/migrate-legacy`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_other_admin',
    },
    body: JSON.stringify({
      restaurantId: 'rest_other',
      legacyToken: 'forged.token',
    }),
  });
  assert.equal(forgedMigrate.status, 403);
});

test('Modificación dinámica de tarifas desde Consola General actualiza public-config al instante', async () => {
  const updRes = await fetch(`${srv.baseUrl}/api/platform-admin/config`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token_platform',
    },
    body: JSON.stringify({
      localAdFreePlan: { priceCop: 32000 },
      proPlan: { monthlyPriceCop: 11900, maxDevices: 6 },
    }),
  });
  assert.equal(updRes.status, 200);

  const pubRes = await fetch(`${srv.baseUrl}/api/licensing/public-config`);
  assert.equal(pubRes.status, 200);
  const pubJson = (await pubRes.json()) as {
    commercialConfig: {
      localAdFreePlan: { priceCop: number };
      proPlan: { monthlyPriceCop: number; maxDevices: number };
    };
  };
  assert.equal(pubJson.commercialConfig.localAdFreePlan.priceCop, 32000);
  assert.equal(pubJson.commercialConfig.proPlan.monthlyPriceCop, 11900);
  assert.equal(pubJson.commercialConfig.proPlan.maxDevices, 6);
});

test('Lectura aislada del store: parseSignedEntitlementToken valida estructura v1', () => {
  const keys = loadOrGenerateSigningKeys(srv.signingKeyStorePath);
  const store = readLicensingStore(srv.licensingStorePath);
  const batch = generateBatchLicenseCodes({
    store,
    actorUid: 'u_platform',
    planTier: 'pro',
    cycle: 'promo',
    durationDays: 14,
    notes: 'Prueba unitaria',
    quantity: 2,
  });
  assert.equal(batch.length, 2);
  assert.notEqual(batch[0].rawCode, batch[1].rawCode);

  const tok = signEntitlementPayload(
    {
      version: 1,
      jti: 'jti_crypto_test_2',
      keyId: keys.keyId,
      restaurantId: 'rest_u',
      planTier: 'free',
      adFreePermanent: false,
      proActive: false,
      proExpiresAtMs: null,
      maxDevices: 1,
      gracePeriodMs: 1000,
      offlineCheckMaxMs: 1000,
      issuedAtMs: Date.now(),
      lastValidatedAtMs: Date.now(),
      revocationEpoch: 0,
    },
    keys
  );
  const parsed = parseSignedEntitlementToken(tok);
  assert.ok(parsed);
  assert.equal(parsed.payload.restaurantId, 'rest_u');
});


test('Gratis no puede emitir códigos QR de vinculación directamente por API', async () => {
  const res = await fetch(`${srv.baseUrl}/api/licensing/device-links/create`, {
    method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer token_other_admin'},
    body:JSON.stringify({restaurantId:'rest_other',role:'mesero',inviteCode:'INV_BYPASS'})
  });
  assert.equal(res.status,403);
  assert.equal((await res.json()).code,'pro_required');
});

test('Session API: confirmed transfers, signed leases, independent accounts and rolling limit',async()=>{
 const store=readLicensingStore(srv.licensingStorePath);
 for(const uid of ['session_alice','session_bob']){
   const billing=getOrCreateRestaurantBilling(store,'acct_'+uid,{ownerUid:uid});
   billing.basicExpiresAtMs=Date.now()+30*86400000;
 }
 writeLicensingStore(srv.licensingStorePath,store);
 const request=async(token:string,route:string,body:Record<string,unknown>)=>{
   const response=await fetch(srv.baseUrl+'/api/session/'+route,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
   return {status:response.status,data:await response.json()};
 };
 const first=await request('session_alice_1','authorize',{deviceId:'dev_a'});
 assert.equal(first.status,200);
 const [payload,sig]=first.data.token.split('.');
 const lease=JSON.parse(Buffer.from(payload,'base64url').toString());
 assert.equal(lease.uid,'session_alice');assert.equal(lease.deviceId,'dev_a');assert.equal(lease.generation,1);
 assert.equal(lease.expiresAtMs-lease.issuedAtMs,72*3600000);
 assert.equal(crypto.verify('sha256',Buffer.from(payload),{key:crypto.createPublicKey({key:first.data.signingPublicKey.publicJwk,format:'jwk'}),dsaEncoding:'ieee-p1363'},Buffer.from(sig,'base64url')),true);
 const bob=await request('session_bob','authorize',{deviceId:'dev_bob'});assert.equal(bob.status,200);
 const conflict=await request('session_alice_2','authorize',{deviceId:'dev_b'});assert.equal(conflict.status,409);assert.equal(conflict.data.code,'session_conflict');
 const second=await request('session_alice_2','authorize',{deviceId:'dev_b',confirmGeneration:1});assert.equal(second.status,200);
 assert.equal((await request('session_alice_1','status',{deviceId:'dev_a',generation:1})).data.current,false);
 assert.equal((await request('session_alice_2','status',{deviceId:'dev_b',generation:2})).data.current,true);
 assert.equal((await request('session_bob','status',{deviceId:'dev_bob',generation:1})).data.current,true);
 const third=await request('session_alice_3','authorize',{deviceId:'dev_a',confirmGeneration:2});assert.equal(third.status,200);
 const denied=await request('session_alice_4','authorize',{deviceId:'dev_c',confirmGeneration:3});assert.equal(denied.status,409);assert.equal(denied.data.code,'transfer_limit');
 assert.equal((await request('session_alice_3','status',{deviceId:'dev_a',generation:3})).data.current,true);
});

test('Session API: blocks accounts without an active paid plan',async()=>{
 const response=await fetch(srv.baseUrl+'/api/session/authorize',{method:'POST',headers:{Authorization:'Bearer session_free','Content-Type':'application/json'},body:JSON.stringify({deviceId:'dev_free'})});
 assert.equal(response.status,409);
 assert.equal((await response.json()).code,'subscription_suspended');
});

test('Delegated administrator cannot invite another admin, revoke owner devices or redeem licenses', async()=>{
 for(const [endpoint,body] of [['device-links/create',{restaurantId:'rest_1',role:'admin'}],['devices/revoke',{restaurantId:'rest_1',deviceId:'dev_pro_1',status:'revoked'}],['redeem-code',{restaurantId:'rest_1',code:'CMD-PRO-AAAA-BBBB-CCCC'}]] as const){
 const response=await fetch(srv.baseUrl+'/api/licensing/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer token_admin_2'},body:JSON.stringify(body)});assert.equal(response.status,endpoint==='device-links/create'?400:endpoint==='devices/revoke'?409:403);
 }
});

test('Assigned delegate can generate ordinary employee QR',async()=>{
 const response=await fetch(srv.baseUrl+'/api/licensing/device-links/create',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer token_admin_2'},body:JSON.stringify({restaurantId:'rest_1',role:'mesero',inviteCode:'INV_DELEGATE_TEST'})});assert.equal(response.status,200);
});

test('cuenta nueva de propietario puede elegir plan aunque el restaurante use ID acct_uid', () => {
  assert.equal(isBillingOwnerAccount({ role: 'admin', restaurantId: 'acct_user-123', ownerId: undefined, uid: 'user-123' }), true);
  assert.equal(isBillingOwnerAccount({ role: 'admin', restaurantId: 'local_user-123', ownerId: undefined, uid: 'user-123' }), true);
  assert.equal(isBillingOwnerAccount({ role: 'mesero', restaurantId: 'acct_user-123', ownerId: undefined, uid: 'user-123' }), false);
  assert.equal(isBillingOwnerAccount({ role: 'admin', restaurantId: 'rest_other', ownerId: 'other-user', uid: 'user-123' }), false);
});

test('normaliza configuraciones comerciales antiguas antes de mostrar planes', () => {
  const legacyConfig = normalizeCommercialConfig({ proPlan: { monthlyPriceCop: 12000 } } as never);
  assert.equal(legacyConfig.basicPlan.monthlyPriceCop, 19900);
  assert.equal(legacyConfig.localAdFreePlan.priceCop, 30000);
  assert.equal(legacyConfig.proPlan.monthlyPriceCop, 12000);
});
