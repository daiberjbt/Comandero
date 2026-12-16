import { createPurchaseRepository } from './server/purchaseRepository.ts';
import { createExpenseRepository } from './server/expenseRepository.ts';
import { createMenuOfferRepository,issuePromotionRecoveryPermit,verifyPromotionRecoveryPermit } from './server/menuOfferRepository.ts';
import { registerPublicMenuRoutes } from './server/publicMenuRoutes.ts';
import { createPublicMenuRepository, type PublicMenuRepository } from './server/publicMenuRepository.ts';
import { decideSession, transferDeviceSlot, hasLivePro, hasLivePaidPlan, staffLeaseEnd, ownerOnlyDevices } from './server/sessionPolicy.ts';
import crypto from 'node:crypto';
import { createSlidingWindowRateLimiter } from './server/requestLimits.ts';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import {
  appendAudit,
  buildEntitlementPayloadForRestaurant,
  computeRestaurantMaxDevices,
  createDeviceLinkInStore,
  generateBatchLicenseCodes,
  getOrCreateRestaurantBilling,
  listActiveDevices,
  loadOrGenerateSigningKeys,
  normalizeCodeInput,
  readLicensingStore,
  redeemLicenseCodeInStore,
  signEntitlementPayload,
  toLicenseCodeSummary,
  toRestaurantBillingSummary,
  withStoreLock,
  writeLicensingStore,
  type LegacyEntitlementRecord,
  type LicensingStoreData,
  type StoredSigningKeyPair,
} from './server/licensingStore.ts';
import { CommercialRepository, firestoreTransport, runtimeTokenProvider, CommercialUnavailable, type CommercialState } from './server/commercialRepository.ts';
import { SplitCommercialRepository, splitFirestoreTransport, type CommercialScope } from './server/splitCommercialRepository.ts';
import { normalizeCommercialConfig } from './src/config/pricingConfig.ts';
import type { CommercialConfig, LicenseCycle, UserRole } from './src/types/models.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
export const REMOVE_ADS_AMOUNT_COP = 30000;
export const MIN_SUPPORT_AMOUNT_COP = 5000;
export const CURRENCY = 'COP';
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const NEQUI_REF_PATTERN = /^[a-zA-Z0-9._\-\s#]{0,64}$/;
const MIN_SECRET_LENGTH = 32;
const DAY_MS = 24 * 60 * 60 * 1000;
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const DEFAULT_NEQUI_QR_URL = '/assets/nequi-qr.jpg';

export interface VerifiedAuthUser {
  uid: string;
  emailVerified: boolean;
  email?: string;
  authTimeSec?: number;
}

export interface MembershipRecord {
  status: 'active' | 'revoked';
  role: 'admin' | 'mesero' | 'cocina' | 'cajero';
}

export interface PersistedEntitlement extends LegacyEntitlementRecord {}

export interface ServerAppOptions {
  publicMenuRepository?: PublicMenuRepository;
  purchaseRepository?: ReturnType<typeof createPurchaseRepository>;
  expenseRepository?: ReturnType<typeof createExpenseRepository>;
  menuOfferRepository?: ReturnType<typeof createMenuOfferRepository>;
  commercialRepository?: CommercialRepository | SplitCommercialRepository;
  entitlementSecret?: string;
  activationSecret?: string;
  unlockCodes?: string[];
  entitlementStorePath?: string;
  licensingStorePath?: string;
  signingKeyStorePath?: string;
  signingPrivateKeyPem?: string;
  firebaseProjectId?: string;
  firebaseDatabaseId?: string;
  platformAdminUids?: string[];
  verifyIdTokenFn?: (idToken: string) => Promise<VerifiedAuthUser | null>;
  fetchMembershipFn?: (
    restaurantId: string,
    uid: string,
    idToken: string
  ) => Promise<MembershipRecord | null>;
  fetchDelegateUidFn?: (restaurantId:string,token:string)=>Promise<string>;
  fetchRestaurantOwnerFn?: (restaurantId:string,token:string)=>Promise<string>;
  fetchUserRestaurantFn?: (uid:string,token:string)=>Promise<string>;
  fetchPlatformAdminFn?: (uid: string, idToken: string) => Promise<boolean>;
  rateLimitVerifyMax?: number;
  rateLimitCheckMax?: number;
  rateLimitWindowMs?: number;
}

function loadFirebaseAppletConfig(): { projectId: string; firestoreDatabaseId: string } {
  try {
    const configPath = path.resolve(import.meta.dirname, 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string; firestoreDatabaseId?: string };
    return {
      projectId: (process.env.FIREBASE_PROJECT_ID || parsed.projectId || '').trim(),
      firestoreDatabaseId: (
        process.env.FIREBASE_DATABASE_ID ||
        parsed.firestoreDatabaseId ||
        '(default)'
      ).trim(),
    };
  } catch {
    return {
      projectId: (process.env.FIREBASE_PROJECT_ID || '').trim(),
      firestoreDatabaseId: (process.env.FIREBASE_DATABASE_ID || '(default)').trim(),
    };
  }
}

let cachedCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;
let pendingCerts:Promise<Record<string,string>>|null=null;

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < cachedCerts.expiresAtMs) {
    return cachedCerts.certs;
  }

  if(pendingCerts)return pendingCerts;
  pendingCerts=(async()=>{
  const res = await fetch(GOOGLE_CERTS_URL,{signal:AbortSignal.timeout(10000),redirect:'error'});
  if (!res.ok) {
    throw new Error('No se pudieron obtener certificados de autenticación.');
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;
  const certs = (await res.json()) as Record<string, string>;
  cachedCerts = {
    certs,
    expiresAtMs: now + maxAgeSec * 1000,
  };
  return certs;
  })();
  try{return await pendingCerts;}finally{pendingCerts=null;}
}

export async function verifyFirebaseIdToken(
  idToken: string,
  expectedProjectId: string
): Promise<VerifiedAuthUser | null> {
  if (!expectedProjectId || !idToken || idToken.length > 8192) return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email_verified?: boolean;
    email?: string;
  };
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (!header || !payload || typeof header!=='object' || typeof payload!=='object' || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;
  if (
    payload.aud !== expectedProjectId ||
    payload.iss !== expectedIssuer ||
    typeof payload.sub !== 'string' ||
    !ID_PATTERN.test(payload.sub) ||
    typeof payload.exp !== 'number' || !Number.isSafeInteger(payload.exp) ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' || !Number.isSafeInteger(payload.iat) ||
    payload.iat > nowSec + 300 || payload.iat<=0 || payload.exp<=payload.iat ||
    typeof payload.auth_time !== 'number' || !Number.isSafeInteger(payload.auth_time) || payload.auth_time <= 0 || payload.auth_time > nowSec + 300 ||
    payload.email_verified !== true
  ) {
    return null;
  }

  try {
    const certs = await fetchGooglePublicCerts();
    const certPem = Object.hasOwn(certs, header.kid) ? certs[header.kid] : undefined;
    if (!certPem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const sigBuf = Buffer.from(sigB64, 'base64url');
    const validSig = verifier.verify(certPem, sigBuf);
    if (!validSig) return null;

    return {
      uid: payload.sub,
      emailVerified: true,
      email: typeof payload.email === 'string' && payload.email.length <= 254 ? payload.email.trim().toLowerCase() : undefined,
      authTimeSec: payload.auth_time,
    };
  } catch {
    return null;
  }
}

async function fetchMembershipFromFirestore(
  projectId: string,
  databaseId: string,
  restaurantId: string,
  uid: string,
  idToken: string
): Promise<MembershipRecord | null> {
  if (!projectId || !ID_PATTERN.test(restaurantId) || !ID_PATTERN.test(uid)) {
    return null;
  }

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(
    databaseId || '(default)'
  )}/documents/restaurants/${encodeURIComponent(restaurantId)}/members/${encodeURIComponent(uid)}`;

  const res = await fetch(url, {
    method: 'GET',
    signal:AbortSignal.timeout(15000),
    redirect:'error',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (!res.ok) return null;
  const data = (await res.json()) as {
    fields?: {
      status?: { stringValue?: string };
      role?: { stringValue?: string };
      restaurantId?: { stringValue?: string };
      uid?: { stringValue?: string };
    };
  };

  const fields = data.fields;
  if (!fields) return null;
  const docUid = fields.uid?.stringValue;
  const docRestId = fields.restaurantId?.stringValue;
  const status = fields.status?.stringValue;
  const role = fields.role?.stringValue;

  if (docUid !== uid || docRestId !== restaurantId) return null;
  if (status !== 'active' && status !== 'revoked') return null;
  if (role !== 'admin' && role !== 'mesero' && role !== 'cocina' && role !== 'cajero') {
    return null;
  }

  return { status, role };
}

async function fetchPlatformAdminFromFirestore(
  projectId: string,
  databaseId: string,
  uid: string,
  idToken: string,
  envAllowlist: string[]
): Promise<boolean> {
  if (envAllowlist.includes(uid)) {
    return true;
  }
  if (!projectId || !ID_PATTERN.test(uid)) {
    return false;
  }

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId || '(default)')}/documents/admins/${encodeURIComponent(
    uid
  )}`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      signal:AbortSignal.timeout(15000),
      redirect:'error',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (!res.ok) return false;
    const data = (await res.json()) as {
      fields?: {
        role?: { stringValue?: string };
        status?: { stringValue?: string };
      };
    };
    return (
      data.fields?.role?.stringValue === 'platform_admin' &&
      data.fields?.status?.stringValue === 'active'
    );
  } catch {
    return false;
  }
}

function findLocalNequiQrAsset(): string | null {
  const publicAssetsDir = path.resolve(import.meta.dirname, 'public', 'assets');
  const candidates = ['nequi-qr.png', 'nequi-qr.jpg', 'nequi-qr.jpeg', 'nequi-qr.webp'];
  for (const file of candidates) {
    if (fs.existsSync(path.join(publicAssetsDir, file))) {
      return `/assets/${file}`;
    }
  }
  return null;
}

function getNequiConfig(options?: ServerAppOptions) {
  const llave = (process.env.NEQUI_LLAVE || '').trim();
  const titular = (process.env.NEQUI_TITULAR || '').trim();
  const envQrUrl = (process.env.NEQUI_QR_URL || '').trim();
  const safeEnvQrUrl =
    envQrUrl && (/^https:\/\//i.test(envQrUrl) || envQrUrl.startsWith('/assets/'))
      ? envQrUrl
      : '';
  const qrImageUrl = safeEnvQrUrl || findLocalNequiQrAsset() || DEFAULT_NEQUI_QR_URL;

  const activationSecret = (
    options?.activationSecret ?? (process.env.NEQUI_ACTIVATION_SECRET || '')
  ).trim();
  const unlockCodesRaw = (process.env.NEQUI_UNLOCK_CODES || '').trim();
  const unlockCodes = (
    options?.unlockCodes ??
    unlockCodesRaw
      .split(',')
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean)
  ).map((c) => c.trim().toUpperCase());

  return {
    configured: Boolean(llave || qrImageUrl),
    llave,
    titular,
    qrImageUrl,
    removeAdsAmountCop: REMOVE_ADS_AMOUNT_COP,
    minSupportAmountCop: MIN_SUPPORT_AMOUNT_COP,
    currency: CURRENCY,
    activationConfigured: Boolean(activationSecret || unlockCodes.length > 0),
    activationSecret,
    unlockCodes,
  };
}

function constantTimeMatch(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function isValidActivationCode(
  inputCode: string,
  restaurantId: string,
  activationSecret: string,
  unlockCodes: string[]
): boolean {
  const normalized = inputCode.trim().toUpperCase();
  if (!normalized || normalized.length > 128) return false;

  if (activationSecret) {
    const expectedHmac = crypto
      .createHmac('sha256', activationSecret)
      .update(`CMD-ADS:${restaurantId}`)
      .digest('hex')
      .slice(0, 12)
      .toUpperCase();
    const expectedCode = `CMD-${expectedHmac}`;
    if (constantTimeMatch(normalized, expectedCode)) {
      return true;
    }
  }

  for (const allowed of unlockCodes) {
    if (allowed && constantTimeMatch(normalized, allowed)) {
      return true;
    }
  }

  return false;
}

function getPersistentEntitlementSecret(options?: ServerAppOptions): string | null {
  const raw = (
    options?.entitlementSecret ?? (process.env.PAYMENT_ENTITLEMENT_SECRET || '')
  ).trim();
  if (raw.length < MIN_SECRET_LENGTH) {
    return null;
  }
  return raw;
}

export function signEntitlement(
  restaurantId: string,
  nequiReference: string,
  secret: string
): string {
  const payload = Buffer.from(
    JSON.stringify({
      restaurantId,
      nequiReference,
      amountCop: REMOVE_ADS_AMOUNT_COP,
      currency: CURRENCY,
      issuedAt: Date.now(),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyEntitlementToken(
  token: string,
  restaurantId: string,
  secret: string
): boolean {
  if (!secret || !token || token.length > 2048) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;

  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return false;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      restaurantId?: string;
      amountCop?: number;
      currency?: string;
    };
    return (
      decoded.restaurantId === restaurantId &&
      decoded.amountCop === REMOVE_ADS_AMOUNT_COP &&
      decoded.currency === CURRENCY
    );
  } catch {
    return false;
  }
}

function readEntitlementStore(storePath: string): Record<string, PersistedEntitlement> {
  try {
    if (!fs.existsSync(storePath)) return Object.create(null);
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, PersistedEntitlement>;
    const clean: Record<string, PersistedEntitlement> = Object.create(null);
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (ID_PATTERN.test(k) && v && typeof v === 'object' && v.restaurantId === k) {
          clean[k] = v;
        }
      }
    }
    return clean;
  } catch {
    throw new Error('Registro de licencias heredadas ilegible; restaure la copia de seguridad.');
  }
}

function writeEntitlementRecord(storePath: string, record: PersistedEntitlement): void {
  const dir = path.dirname(storePath);
  fs.mkdirSync(dir, { recursive: true });
  const current = readEntitlementStore(storePath);
  current[record.restaurantId] = record;
  const tmpPath = `${storePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(current, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, storePath);
}

function syncLegacyRecordIntoLicensing(
  licensingStore: LicensingStoreData,
  legacyStore: Record<string, PersistedEntitlement>,
  restaurantId: string,
  restaurantName?: string
): boolean {
  const legacy = Object.hasOwn(legacyStore, restaurantId)
    ? legacyStore[restaurantId]
    : undefined;
  if (!legacy || legacy.amountCop !== REMOVE_ADS_AMOUNT_COP || legacy.currency !== CURRENCY) {
    return false;
  }
  const billing = getOrCreateRestaurantBilling(licensingStore, restaurantId, {
    name: restaurantName,
  });
  if (!billing.adFreePermanent && !billing.legacyMigrated && billing.revocationEpoch === 0) {
    billing.adFreePermanent = true;
    billing.adFreePaymentRef = legacy.nequiReference || 'LEGACY-NEQUI';
    billing.legacyMigrated = true;
    billing.updatedAtMs = Date.now();
    appendAudit(
      licensingStore,
      legacy.verifiedByUid || 'system',
      'migrate_legacy_ad_free',
      restaurantId,
      `Migró beneficio permanente sin anuncios desde registro verificado (${billing.adFreePaymentRef})`
    );
    return true;
  }
  return false;
}

function extractBearerToken(req: Request): string {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string') return '';
  if(authHeader.length>8200)return '';
  const match = /^Bearer\s+([^\s]+)$/i.exec(authHeader.trim());
  return match ? match[1] : '';
}

function issueSignedToken(
  store: LicensingStoreData,
  restaurantId: string,
  signingKeys: StoredSigningKeyPair,
  nowMs = Date.now(),
  meta?: { name?: string; ownerUid?: string }
) {
  const billing = getOrCreateRestaurantBilling(store, restaurantId, meta);
  const payload = buildEntitlementPayloadForRestaurant(
    billing,
    store.commercialConfig,
    signingKeys,
    nowMs
  );
  const token = signEntitlementPayload(payload, signingKeys);
  return { billing, payload, token };
}

export function createServerApp(options?: ServerAppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  // Protect HTML as well as API responses; avoid restrictive popup policies that break Firebase Auth.
  app.use((_req,res,next)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy',"frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
    next();
  });
  const routePost = app.post.bind(app);
  const routeGet = app.get.bind(app);
  const safe = (handler: (req: Request, res: Response) => unknown) => (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve().then(() => handler(req, res)).catch(next);
  };
  // Global concurrency ceiling protects expensive authentication and external calls without trusting proxy headers.
  let activeApiRequests=0;
  app.use('/api',(req,res,next)=>{
    res.setHeader('Cache-Control','no-store');
    if(activeApiRequests>=128){res.setHeader('Retry-After','2');res.status(503).json({ok:false,error:'Servicio ocupado. Intenta nuevamente.'});return;}
    activeApiRequests++;
    let released=false;
    const release=()=>{if(!released){released=true;activeApiRequests--;}};
    res.once('finish',release);res.once('close',release);
    next();
  });
  const purchaseRestoreParser=express.json({limit:'1mb'});
  app.use((req,res,next)=>req.method==='POST'&&['/api/pro/purchases/restore','/api/pro/expenses/restore'].includes(req.path)?purchaseRestoreParser(req,res,next):next());
  app.use(express.json({ limit: '32kb' }));

  const firebaseCfg = loadFirebaseAppletConfig();
  const projectId = options?.firebaseProjectId ?? firebaseCfg.projectId;
  const databaseId = options?.firebaseDatabaseId ?? firebaseCfg.firestoreDatabaseId;
  const storePath =
    options?.entitlementStorePath ??
    path.resolve(process.env.LICENSING_DATA_DIR || path.resolve(import.meta.dirname, '.data'), 'entitlements.json');
  const licensingStorePath =
    options?.licensingStorePath ??
    path.resolve(process.env.LICENSING_DATA_DIR || path.resolve(import.meta.dirname, '.data'), 'licensing-store.json');
  const signingKeyStorePath =
    options?.signingKeyStorePath ??
    path.resolve(process.env.LICENSING_DATA_DIR || path.resolve(import.meta.dirname, '.data'), 'signing-keys.json');
  const backend = options?.commercialRepository ? 'firestore' : options ? 'local' : (process.env.LICENSING_BACKEND || 'local');
  if (backend !== 'local' && backend !== 'firestore' && backend !== 'firestore-v2') throw new Error('LICENSING_BACKEND inválido');
  const commercial = options?.commercialRepository ?? (backend === 'firestore' ? new CommercialRepository(firestoreTransport(projectId, databaseId)) : backend === 'firestore-v2' ? new SplitCommercialRepository(splitFirestoreTransport(projectId, databaseId)) : null);
  const readCommercial = async (scope: CommercialScope = {}): Promise<CommercialState> => commercial instanceof SplitCommercialRepository ? commercial.read(scope) : commercial ? commercial.read() : {
    store: readLicensingStore(licensingStorePath), legacy: readEntitlementStore(storePath),
  };
  const mutateCommercial = async <T,>(scope: CommercialScope, fn: (state: CommercialState, save: () => void) => T): Promise<T> => {
    if (commercial instanceof SplitCommercialRepository) return commercial.mutate(fn, scope);
    if (commercial) return commercial.mutate(fn);
    return withStoreLock(licensingStorePath, () => {
      const state = { store: readLicensingStore(licensingStorePath), legacy: readEntitlementStore(storePath) };
      const before = JSON.stringify(state.legacy);
      let dirty = false;
      const result = fn(state, () => { dirty = true; });
      if (dirty) {
        if (before !== JSON.stringify(state.legacy)) {
          for (const record of Object.values(state.legacy)) writeEntitlementRecord(storePath, record);
        }
        writeLicensingStore(licensingStorePath, state.store);
      }
      return result;
    });
  };
  const envAdminUids = (
    options?.platformAdminUids ??
    (process.env.PLATFORM_ADMIN_UIDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );

  const signingKeys = loadOrGenerateSigningKeys(
    signingKeyStorePath,
    options?.signingPrivateKeyPem ?? process.env.LICENSE_SIGNING_PRIVATE_KEY
  );

  const verifyIdTokenFn =
    options?.verifyIdTokenFn ?? ((token: string) => verifyFirebaseIdToken(token, projectId));
  const fetchMembershipFn =
    options?.fetchMembershipFn ??
    ((restId: string, uid: string, token: string) =>
      fetchMembershipFromFirestore(projectId, databaseId, restId, uid, token));
  const fetchUserRestaurantFn = options?.fetchUserRestaurantFn ?? (options?.fetchMembershipFn ? async()=>'' : async(uid:string,token:string)=>{
    const response=await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/users/${encodeURIComponent(uid)}`,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(15000),redirect:'error'});
    if(response.status===404)return '';
    if(!response.ok)throw new CommercialUnavailable();
    const data=await response.json();const linked=data.fields?.restaurantId?.stringValue||'';
    if(linked&&!ID_PATTERN.test(linked))throw new CommercialUnavailable();return linked as string;
  });
  const fetchRestaurantOwnerFn=options?.fetchRestaurantOwnerFn??(async(restaurantId:string,token:string)=>{
    if(!ID_PATTERN.test(restaurantId))return '';
    if(restaurantId.startsWith('acct_'))return restaurantId.slice(5);
    const response=await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/restaurants/${encodeURIComponent(restaurantId)}`,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!response.ok)return '';
    const data=await response.json();return String(data.fields?.ownerId?.stringValue||'');
  });
  const isOwner=async(restaurantId:string,uid:string,token:string)=> (await fetchRestaurantOwnerFn(restaurantId,token))===uid;
  const canManageTeam=async(restaurantId:string,uid:string,token:string)=>{
    if(await isOwner(restaurantId,uid,token))return true;
    if(options?.fetchDelegateUidFn)return (await options.fetchDelegateUidFn(restaurantId,token))===uid;
    if(options?.fetchMembershipFn)return false;
    const response=await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/restaurants/${encodeURIComponent(restaurantId)}/teamPolicy/delegate`,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!response.ok)return false;
    const data=await response.json();return data.fields?.uid?.stringValue===uid;
  };
  const fetchPlatformAdminFn =
    options?.fetchPlatformAdminFn ??
    ((uid: string, token: string) =>
      fetchPlatformAdminFromFirestore(projectId, databaseId, uid, token, envAdminUids));

  const windowMs = options?.rateLimitWindowMs ?? 15 * 60 * 1000;
  const verifyLimiter = createSlidingWindowRateLimiter(options?.rateLimitVerifyMax ?? 10, windowMs);
  const checkLimiter = createSlidingWindowRateLimiter(
    options?.rateLimitCheckMax ?? 60,
    60 * 1000
  );


  async function authenticateCaller(req: Request, res: Response): Promise<{
    user: VerifiedAuthUser;
    idToken: string;
  } | null> {
    const idToken = extractBearerToken(req);
    if (!idToken) {
      res.status(401).json({ ok: false, verified: false, valid: false, error: 'Autenticación requerida.' });
      return null;
    }
    const authUser = await verifyIdTokenFn(idToken);
    if (!authUser || !authUser.emailVerified) {
      res.status(401).json({
        ok: false,
        verified: false,
        valid: false,
        error: 'Token inválido o correo electrónico sin verificar.',
      });
      return null;
    }
    return { user: authUser, idToken };
  }

  // ==========================================================
  // Account-wide session lease, independent of the restaurant's device quota.
  routePost('/api/session/authorize', safe(async (req: Request, res: Response) => {
    const ctx = await authenticateCaller(req, res);
    if (!ctx) return;
    const { uid,authTimeSec } = ctx.user;
    if(!Number.isSafeInteger(authTimeSec)||!authTimeSec){res.status(401).json({ok:false,error:'Inicia sesión nuevamente.'});return;}
    const limit = checkLimiter('session:' + uid);
    if (!limit.allowed) { res.status(429).json({ok:false,error:'Demasiadas solicitudes de sesión.'}); return; }
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId : '';
    const accountId = 'acct_' + uid;
    const linked=await fetchUserRestaurantFn(uid,ctx.idToken);
    const priorAccount=(await readCommercial({restaurantId:accountId,accountId})).store.restaurants[accountId]?.accountSession;
    const priorRestaurant=priorAccount?.restaurantId;
    // Recover an accidentally cleared user pointer only from a previously certified membership.
    const priorMember=!linked&&priorRestaurant&&priorRestaurant!==accountId?await fetchMembershipFn(priorRestaurant,uid,ctx.idToken):null;
    const restaurantId = linked || (priorMember?priorRestaurant!:undefined) || (typeof req.body?.restaurantId === 'string' ? req.body.restaurantId : accountId);
    const confirmGeneration = req.body?.confirmGeneration;
    if (!ID_PATTERN.test(accountId) || !ID_PATTERN.test(deviceId) || !ID_PATTERN.test(restaurantId) ||
        (confirmGeneration !== undefined && (!Number.isSafeInteger(confirmGeneration) || confirmGeneration < 1))) {
      res.status(400).json({ok:false,error:'Datos de sesión inválidos.'}); return;
    }
    const member = restaurantId !== accountId ? await fetchMembershipFn(restaurantId, uid, ctx.idToken) : {status:'active',role:'admin'} as const;
    if (!member || member.status !== 'active') {res.status(403).json({ok:false,code:member?.status==='revoked'?'member_revoked':'membership_invalid',error:'Membresía inválida.'});return;}
    const nowMs = Date.now();
    const platformAdmin = await fetchPlatformAdminFn(uid,ctx.idToken);
    const outcome = await mutateCommercial({restaurantId,accountId}, ({store},save) => {
      const account = getOrCreateRestaurantBilling(store,accountId,{ownerUid:uid});
      const billing = store.restaurants[restaurantId];
      const config=normalizeCommercialConfig(store.commercialConfig);
      const basicGraceMs=config.gracePeriodHours*3600000;
      const tier = billing && !billing.proRevoked && billing.proExpiresAtMs !== null && billing.proExpiresAtMs > nowMs ? 'pro' : billing?.adFreePermanent ? 'local_ad_free' : typeof billing?.basicExpiresAtMs === 'number' && billing.basicExpiresAtMs + basicGraceMs > nowMs ? 'basic' : 'free';
      const previous = account.accountSession;
      const owner=restaurantId===accountId || billing?.ownerUid===uid;
      if (!platformAdmin && ((account.accountStatus || 'active') !== 'active' || (billing && (billing.accountStatus || 'active') !== 'active'))) return {ok:false as const,code:'account_blocked',generation:previous?.generation};
      if(!platformAdmin&&((owner&&!hasLivePaidPlan(billing,nowMs,basicGraceMs))||(!owner&&!hasLivePro(billing,nowMs))))return {ok:false as const,code:'subscription_suspended',generation:previous?.generation};
      const decision = decideSession({uid,deviceId,nowMs,tier,previous,confirmGeneration,authTimeSec,policy:{freeOfflineHours:config.sessionFreeOfflineHours??24,paidOfflineHours:config.sessionPaidOfflineHours??72,transfersPerDay:config.sessionTransfersPerDay??2}});
      if (!decision.ok) return {...decision,generation:previous?.generation};
      if(!owner&&billing?.proExpiresAtMs){decision.session.expiresAtMs=staffLeaseEnd(decision.session.expiresAtMs,billing.proExpiresAtMs);decision.session.staffProExpiresAtMs=billing.proExpiresAtMs;}
      if (billing && (restaurantId !== accountId || Object.keys(billing.devices).length > 0)) {
        const maxDevices=tier==='pro'?Math.min(5,computeRestaurantMaxDevices(billing,store.commercialConfig,nowMs)):1;
        const next=transferDeviceSlot(tier==='pro'?billing.devices:ownerOnlyDevices(billing.devices,uid),uid,deviceId,{id:deviceId,restaurantId,uid,userName:'Usuario',role:member.role,deviceLabel:'Dispositivo web',status:'active',lastSeenAtMs:nowMs,updatedAtMs:nowMs},maxDevices);
        if(!next)return {ok:false as const,code:'device_slot_unavailable',generation:previous?.generation};
        billing.devices=next;billing.updatedAtMs=nowMs;
      }
      if(previous?.restaurantId&&previous.restaurantId!==restaurantId){
        const old=store.restaurants[previous.restaurantId];
        if(old){for(const [id,d] of Object.entries(old.devices))if(d.uid===uid&&d.status==='active')delete old.devices[id];old.updatedAtMs=nowMs;}
      }
      decision.session.restaurantId=restaurantId;
      account.accountSession=decision.session;
      account.updatedAtMs=nowMs;
      save();
      return {...decision,restored:previous?.revokedByMember===true};
    });
    if (!outcome.ok) {res.status(409).json(outcome);return;}
    const {transfers: _transfers,...lease}=outcome.session;
    const encoded=Buffer.from(JSON.stringify({...lease,kind:'comandero-session-v1',keyId:signingKeys.keyId}),'utf8').toString('base64url');
    const signature=crypto.sign('sha256',Buffer.from(encoded,'utf8'),{key:signingKeys.privatePem,dsaEncoding:'ieee-p1363'}).toString('base64url');
    res.json({ok:true,restored:outcome.restored===true,restaurantId,token:encoded+'.'+signature,serverTimeMs:nowMs,signingPublicKey:{keyId:signingKeys.keyId,publicJwk:signingKeys.publicJwk}});
  }));

  // Read-only check: never transfers a session or extends an offline lease.
  routePost('/api/session/status', safe(async (req: Request,res: Response) => {
    const ctx=await authenticateCaller(req,res);
    if(!ctx)return;
    const uid=ctx.user.uid;
    const limit=checkLimiter('session-status:'+uid);
    if(!limit.allowed){res.status(429).json({ok:false});return;}
    const deviceId=typeof req.body?.deviceId==='string'?req.body.deviceId:'';
    const generation=req.body?.generation;
    const accountId='acct_'+uid;
    if(!ID_PATTERN.test(accountId)||!ID_PATTERN.test(deviceId)||!Number.isSafeInteger(generation)||generation<1){res.status(400).json({ok:false});return;}
    const {store}=await readCommercial({restaurantId:accountId});
    const session=store.restaurants[accountId]?.accountSession;
    const linked=await fetchUserRestaurantFn(uid,ctx.idToken);
    const restId=linked||session?.restaurantId||accountId;
    const rest=restId===accountId?store.restaurants[accountId]:store.restaurants[restId]??(await readCommercial({restaurantId:restId})).store.restaurants[restId];
    const platformAdmin=await fetchPlatformAdminFn(uid,ctx.idToken);
    if(restId!==accountId){
      const membership=await fetchMembershipFn(restId,uid,ctx.idToken);
      if(!membership||membership.status!=='active'){res.json({ok:true,current:false,code:'member_revoked'});return;}
    }
    if ((store.restaurants[accountId]?.accountStatus || 'active') !== 'active' || (rest?.accountStatus || 'active') !== 'active') { res.json({ok:true,current:false,code:'account_blocked'}); return; }
    const graceMs=normalizeCommercialConfig(store.commercialConfig).gracePeriodHours*3600000;
    if(!platformAdmin&&((rest?.ownerUid===uid&&!hasLivePaidPlan(rest,Date.now(),graceMs))||(rest?.ownerUid!==uid&&!hasLivePro(rest,Date.now())))){res.json({ok:true,current:false,code:'subscription_suspended'});return;}
    const current=Boolean(session&&session.uid===uid&&session.deviceId===deviceId&&session.generation===generation&&session.authTimeSec===ctx.user.authTimeSec);
    res.json({ok:true,current});
  }));

  let menuRepository=options?.publicMenuRepository;
  const publicOfferCache=new Map<string,{expires:number;records:Awaited<ReturnType<ReturnType<typeof createMenuOfferRepository>['list']>>}>();
  const publicOfferPending=new Map<string,Promise<Awaited<ReturnType<ReturnType<typeof createMenuOfferRepository>['list']>>>>();
  const invalidatePublicOffers=(r:string)=>{publicOfferCache.delete(r);publicOfferPending.delete(r);};
  const menuOfferCheckoutReady=()=>process.env.PRO_MENU_OFFER_MUTATIONS==='true'&&process.env.PRO_MENU_OFFER_CHECKOUT_CLAIMS==='true'&&process.env.PRO_MENU_OFFER_CHECKOUT_RECOVERY==='true'&&(process.env.PRO_MENU_OFFER_RECOVERY_SECRET||'').length>=32;
  const readPublicOffers=async(r:string)=>{
    if(!menuOfferCheckoutReady())return [];
    const cached=publicOfferCache.get(r);if(cached&&cached.expires>Date.now())return cached.records;
    const pending=publicOfferPending.get(r);if(pending)return pending;
    const repo=menuOfferRepository??=createMenuOfferRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    const task=repo.list(r).then(records=>{
      if(publicOfferPending.get(r)!==task)return [];
      if(publicOfferCache.size>=500)publicOfferCache.delete(publicOfferCache.keys().next().value!);
      publicOfferCache.set(r,{expires:Date.now()+30000,records});return records;
    });
    publicOfferPending.set(r,task);
    try{return await task;}finally{if(publicOfferPending.get(r)===task)publicOfferPending.delete(r);}
  };

  registerPublicMenuRoutes(app,{
    offers:readPublicOffers,
    repository:()=>menuRepository??=createPublicMenuRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId)),
    billing:async restaurantId=>(await readCommercial({restaurantId})).store.restaurants[restaurantId],
    authorizeStaff:async(req,res,restaurantId)=>{
      const caller=await authenticateCaller(req,res);if(!caller)return false;
      const uid=caller.user.uid,accountId='acct_'+uid;
      const {deviceId,generation}=req.body??{};
      const session=(await readCommercial({restaurantId:accountId})).store.restaurants[accountId]?.accountSession;
      if(!session||!Number.isSafeInteger(caller.user.authTimeSec)||session.uid!==uid||session.deviceId!==deviceId||session.generation!==generation||session.authTimeSec!==caller.user.authTimeSec||session.expiresAtMs<=Date.now()||session.restaurantId!==restaurantId){res.status(403).json({ok:false});return false;}
      const member=await fetchMembershipFn(restaurantId,uid,caller.idToken);
      if(!member||member.status!=='active'||!['admin','mesero','cajero'].includes(member.role)){res.status(403).json({ok:false});return false;}
      return true;
    },
    authorizeOwner:async(req,res,restaurantId)=>{
      const caller=await authenticateCaller(req,res);if(!caller)return false;
      const uid=caller.user.uid,accountId='acct_'+uid;
      const {deviceId,generation}=req.body??{};
      const session=(await readCommercial({restaurantId:accountId})).store.restaurants[accountId]?.accountSession;
      if(!session||!Number.isSafeInteger(caller.user.authTimeSec)||session.uid!==uid||session.deviceId!==deviceId||session.generation!==generation||session.authTimeSec!==caller.user.authTimeSec||session.expiresAtMs<=Date.now()||session.restaurantId!==restaurantId){
        res.status(403).json({ok:false,error:'Sesión no autorizada.'});return false;
      }
      const member=await fetchMembershipFn(restaurantId,uid,caller.idToken);
      if(!member||member.status!=='active'||member.role!=='admin'||!await isOwner(restaurantId,uid,caller.idToken)){
        res.status(403).json({ok:false,error:'Solo el propietario puede administrar el menú QR.'});return false;
      }
      return true;
    }
  });


  // Private purchase ledger: owner/delegated administrator only, never public QR access.
  let purchaseRepository=options?.purchaseRepository;
  const purchaseLimiter=createSlidingWindowRateLimiter(30,60000,3000);
  routePost(['/api/pro/purchases','/api/pro/purchases/restore'],safe(async(req,res)=>{
    const {restaurantId,deviceId,generation,action,month}=req.body??{};
    if(typeof restaurantId!=='string'||!ID_PATTERN.test(restaurantId)||typeof deviceId!=='string'||!ID_PATTERN.test(deviceId)||!Number.isSafeInteger(generation)){res.status(400).json({ok:false,error:'Solicitud inválida.'});return;}
    const caller=await authenticateCaller(req,res);if(!caller)return;
    const uid=caller.user.uid;
    if(!purchaseLimiter(uid).allowed){res.status(429).json({ok:false,error:'Demasiadas solicitudes.'});return;}
    const accountId='acct_'+uid;
    const session=(await readCommercial({restaurantId:accountId})).store.restaurants[accountId]?.accountSession;
    if(!session||!Number.isSafeInteger(caller.user.authTimeSec)||session.uid!==uid||session.deviceId!==deviceId||session.generation!==generation||session.authTimeSec!==caller.user.authTimeSec||session.expiresAtMs<=Date.now()||session.restaurantId!==restaurantId){res.status(403).json({ok:false,error:'Sesión no autorizada.'});return;}
    const member=await fetchMembershipFn(restaurantId,uid,caller.idToken);
    if(!member||member.status!=='active'||member.role!=='admin'||!await canManageTeam(restaurantId,uid,caller.idToken)){res.status(403).json({ok:false,error:'Acceso reservado a administradores autorizados.'});return;}
    const billing=(await readCommercial({restaurantId})).store.restaurants[restaurantId];
    const active=hasLivePro(billing,Date.now());
    // Owner can export existing data after expiration, but cannot modify it.
    if(!active&&(action!==undefined||!await isOwner(restaurantId,uid,caller.idToken))){res.status(403).json({ok:false,error:'Necesitas Plan Pro vigente.'});return;}
    const restoring=req.path==='/api/pro/purchases/restore';
    if(restoring!==(action?.kind==='restore')){res.status(400).json({ok:false,error:'Operación inválida.'});return;}
    if(restoring&&!await isOwner(restaurantId,uid,caller.idToken)){res.status(403).json({ok:false,error:'Solo el propietario puede restaurar respaldos.'});return;}
    purchaseRepository??=createPurchaseRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    if(month!==undefined&&(typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))){res.status(400).json({ok:false,error:'Mes inválido.'});return;}
    if(action===undefined){if(month!==undefined){res.json({ok:true,readOnly:!active,...await purchaseRepository.listMonth(restaurantId,month)});return;}res.json({ok:true,readOnly:!active,state:await purchaseRepository.list(restaurantId)});return;}
    const result=await purchaseRepository.mutate(restaurantId,action,month);
    if(result.status==='ok'){if(month!==undefined){const purchases=result.state.purchases.filter(p=>p.date.startsWith(month+'-')),ids=new Set(purchases.map(p=>p.id));res.json({ok:true,readOnly:false,state:{suppliers:result.state.suppliers,purchases,payments:result.state.payments.filter(p=>ids.has(p.purchaseId))},allPendingCop:'allPendingCop' in result?result.allPendingCop:result.state.purchases.reduce((n,p)=>n+p.amountCop-p.paidCop,0)});return;}res.json({ok:true,readOnly:false,state:result.state});return;}
    res.status(result.status==='expired'?403:result.status==='invalid'?400:409).json({ok:false,error:result.status==='expired'?'Necesitas Plan Pro vigente.':result.status==='capacity'?'Se alcanzó el límite del registro. No se perdió información.':result.status==='conflict'?'Otro dispositivo modificó los datos. Actualiza e intenta nuevamente.':'Datos inválidos, duplicados o saldo insuficiente.'});
  }));

  // Expenses are private, independent of cash movements and purchase obligations.
  let expenseRepository=options?.expenseRepository;
  const expenseLimiter=createSlidingWindowRateLimiter(30,60000,3000);
  routePost(['/api/pro/expenses','/api/pro/expenses/restore'],safe(async(req,res)=>{
    const {restaurantId,deviceId,generation,action,month}=req.body??{};
    if(typeof restaurantId!=='string'||!ID_PATTERN.test(restaurantId)||typeof deviceId!=='string'||!ID_PATTERN.test(deviceId)||!Number.isSafeInteger(generation)||generation<1||typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)){res.status(400).json({ok:false,error:'Solicitud inválida.'});return;}
    const caller=await authenticateCaller(req,res);if(!caller)return;
    const uid=caller.user.uid;
    if(!expenseLimiter(uid).allowed){res.status(429).json({ok:false,error:'Demasiadas solicitudes.'});return;}
    const accountId='acct_'+uid;
    const session=(await readCommercial({restaurantId:accountId})).store.restaurants[accountId]?.accountSession;
    if(!session||!Number.isSafeInteger(caller.user.authTimeSec)||session.uid!==uid||session.deviceId!==deviceId||session.generation!==generation||session.authTimeSec!==caller.user.authTimeSec||session.expiresAtMs<=Date.now()||session.restaurantId!==restaurantId){res.status(403).json({ok:false,error:'Sesión no autorizada.'});return;}
    const member=await fetchMembershipFn(restaurantId,uid,caller.idToken);
    if(!member||member.status!=='active'||member.role!=='admin'||!await canManageTeam(restaurantId,uid,caller.idToken)){res.status(403).json({ok:false,error:'Acceso reservado a administradores autorizados.'});return;}
    const billing=(await readCommercial({restaurantId})).store.restaurants[restaurantId];
    const active=hasLivePro(billing,Date.now());
    if(!active&&(action!==undefined||!await isOwner(restaurantId,uid,caller.idToken))){res.status(403).json({ok:false,error:'Necesitas Plan Pro vigente.'});return;}
    // Cancellation is destructive to financial totals, so restrict it to the owner.
    if(action!==undefined&&(!action||!['expense','void','restore'].includes(action.kind))){res.status(400).json({ok:false,error:'Operación inválida.'});return;}
    if((req.path==='/api/pro/expenses/restore')!==(action?.kind==='restore')){res.status(400).json({ok:false,error:'Operación inválida.'});return;}
    if(['void','restore'].includes(action?.kind)&&!await isOwner(restaurantId,uid,caller.idToken)){res.status(403).json({ok:false,error:'Solo el propietario puede anular gastos o restaurar respaldos.'});return;}
    expenseRepository??=createExpenseRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    if(action===undefined){res.json({ok:true,readOnly:!active,entries:await expenseRepository.list(restaurantId,month)});return;}
    const result=await expenseRepository.mutate(restaurantId,month,action);
    if(result.status==='ok'){res.json({ok:true,readOnly:false,entries:result.entries});return;}
    res.status(result.status==='expired'?403:result.status==='invalid'?400:409).json({ok:false,error:result.status==='expired'?'Necesitas Plan Pro vigente.':result.status==='capacity'?'Límite mensual alcanzado; no se modificaron datos.':result.status==='conflict'?'Otro dispositivo modificó los datos. Reintenta.':'Gasto inválido o registro en conflicto.'});
  }));

  // Offer administration is isolated from subscription promotions and order mutations.
  let menuOfferRepository=options?.menuOfferRepository;
  const menuOfferLimiter=createSlidingWindowRateLimiter(30,60000,3000);
  routePost('/api/pro/menu-offers',safe(async(req,res)=>{
    const {restaurantId,deviceId,generation,action}=req.body??{};
    if(typeof restaurantId!=='string'||!ID_PATTERN.test(restaurantId)||typeof deviceId!=='string'||!ID_PATTERN.test(deviceId)||!Number.isSafeInteger(generation)||generation<1){res.status(400).json({ok:false,error:'Solicitud inválida.'});return;}
    const caller=await authenticateCaller(req,res);if(!caller)return;
    const uid=caller.user.uid;
    if(!menuOfferLimiter(uid).allowed){res.status(429).json({ok:false,error:'Demasiadas solicitudes.'});return;}
    const accountId='acct_'+uid;
    const session=(await readCommercial({restaurantId:accountId})).store.restaurants[accountId]?.accountSession;
    if(!session||!Number.isSafeInteger(caller.user.authTimeSec)||session.uid!==uid||session.deviceId!==deviceId||session.generation!==generation||session.authTimeSec!==caller.user.authTimeSec||session.expiresAtMs<=Date.now()||session.restaurantId!==restaurantId){res.status(403).json({ok:false,error:'Sesión no autorizada.'});return;}
    const member=await fetchMembershipFn(restaurantId,uid,caller.idToken);
    if(!member||member.status!=='active'||member.role!=='admin'||!await canManageTeam(restaurantId,uid,caller.idToken)){res.status(403).json({ok:false,error:'Acceso reservado a administradores autorizados.'});return;}
    const billing=(await readCommercial({restaurantId})).store.restaurants[restaurantId];
    const active=hasLivePro(billing,Date.now());
    if(!active&&(action!==undefined||!await isOwner(restaurantId,uid,caller.idToken))){res.status(403).json({ok:false,error:'Necesitas Plan Pro vigente.'});return;}
    if(action!==undefined&&(!action||action.kind!=='save')){res.status(400).json({ok:false,error:'Operación inválida.'});return;}
    menuOfferRepository??=createMenuOfferRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    if(action===undefined){res.json({ok:true,readOnly:!active,checkoutReady:menuOfferCheckoutReady(),records:await menuOfferRepository.list(restaurantId)});return;}
    const result=await menuOfferRepository.mutate(restaurantId,action);
    if(result.status==='ok'){invalidatePublicOffers(restaurantId);res.json({ok:true,readOnly:false,checkoutReady:menuOfferCheckoutReady(),records:result.records});return;}
    res.status(result.status==='expired'?403:409).json({ok:false,error:result.status==='expired'?'Necesitas Plan Pro vigente.':result.status==='capacity'?'Límite de promociones alcanzado.':'Datos inválidos o versión en conflicto. Actualiza antes de reintentar.'});
  }));

  // Staff can request an advisory quote; no order or payment is mutated here.
  routePost('/api/pro/menu-offers/quote',safe(async(req,res)=>{
    const {restaurantId,deviceId,generation,orderId,offerId}=req.body??{};
    if([restaurantId,deviceId,orderId,offerId].some(v=>typeof v!=='string'||!ID_PATTERN.test(v))||!Number.isSafeInteger(generation)||generation<1){res.status(400).json({ok:false,error:'Solicitud inválida.'});return;}
    const caller=await authenticateCaller(req,res);if(!caller)return;
    const uid=caller.user.uid;
    if(!menuOfferLimiter(uid).allowed){res.status(429).json({ok:false,error:'Demasiadas solicitudes.'});return;}
    const accountId='acct_'+uid;
    const session=(await readCommercial({restaurantId:accountId})).store.restaurants[accountId]?.accountSession;
    if(!session||!Number.isSafeInteger(caller.user.authTimeSec)||session.uid!==uid||session.deviceId!==deviceId||session.generation!==generation||session.authTimeSec!==caller.user.authTimeSec||session.expiresAtMs<=Date.now()||session.restaurantId!==restaurantId){res.status(403).json({ok:false,error:'Sesión no autorizada.'});return;}
    const member=await fetchMembershipFn(restaurantId,uid,caller.idToken);
    if(!member||member.status!=='active'||!['admin','cajero','mesero'].includes(member.role)){res.status(403).json({ok:false,error:'Acceso no autorizado.'});return;}
    menuOfferRepository??=createMenuOfferRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    const result=await menuOfferRepository.quote(restaurantId,orderId,offerId);
    if(result.status==='ok'){res.json({ok:true,advisory:true,quote:result.quote});return;}
    res.status(result.status==='expired'?403:409).json({ok:false,error:result.status==='expired'?'Necesitas Plan Pro vigente.':'La promoción no aplica a la versión guardada del pedido.'});
  }));

  // Staged endpoint: keep disabled until settlement and reconciliation enforce claims.
  routePost('/api/pro/menu-offers/checkout-claim',safe(async(req,res)=>{
    if(process.env.PRO_MENU_OFFER_MUTATIONS!=='true'||process.env.PRO_MENU_OFFER_CHECKOUT_CLAIMS!=='true'){res.status(503).json({ok:false,error:'Reserva de cobro aún no habilitada.'});return;}
    const {restaurantId,deviceId,generation,orderId,attemptId,cashSessionId,orderVersion}=req.body??{};
    if([restaurantId,deviceId,orderId,attemptId,cashSessionId].some(v=>typeof v!=='string'||!ID_PATTERN.test(v))||!Number.isSafeInteger(generation)||generation<1||!Number.isSafeInteger(orderVersion)||orderVersion<1){res.status(400).json({ok:false,error:'Solicitud inválida.'});return;}
    const caller=await authenticateCaller(req,res);if(!caller)return;
    const uid=caller.user.uid,authTimeSec=caller.user.authTimeSec;
    if(!Number.isSafeInteger(authTimeSec)||typeof authTimeSec!=='number'||authTimeSec<1){res.status(403).json({ok:false,error:'Sesión no autorizada.'});return;}
    if(!menuOfferLimiter(uid).allowed){res.status(429).json({ok:false,error:'Demasiadas solicitudes.'});return;}
    // Repository rechecks all authorization and canonical state in the conditional commit.
    menuOfferRepository??=createMenuOfferRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    const result=await menuOfferRepository.acquireCheckoutClaim({restaurantId,orderId,uid,attemptId,cashSessionId,orderVersion},{deviceId,generation,authTimeSec});
    if(result.status==='ok'){res.json({ok:true,claim:result.claim});return;}
    const forbidden=result.status==='expired'||result.status==='forbidden';
    res.status(forbidden?403:409).json({ok:false,error:forbidden?'Sesión o Plan Pro no autorizado.':'La cuenta no admite la reserva o ya tiene un intento pendiente. No recibas dinero hasta verificarla.'});
  }));

  // Staged settlement endpoint; keep both gates disabled until recovery and UI are ready.
  routePost('/api/pro/menu-offers/checkout-settle',safe(async(req,res)=>{
    if(process.env.PRO_MENU_OFFER_MUTATIONS!=='true'||process.env.PRO_MENU_OFFER_CHECKOUT_CLAIMS!=='true'){res.status(503).json({ok:false,error:'Liquidación promocional aún no habilitada.'});return;}
    const {restaurantId,deviceId,generation,orderId,attemptId,cashSessionId,orderVersion,payment}=req.body??{};
    if([restaurantId,deviceId,orderId,attemptId,cashSessionId].some(v=>typeof v!=='string'||!ID_PATTERN.test(v))||![generation,orderVersion].every(v=>Number.isSafeInteger(v)&&v>0)||!payment||!Number.isSafeInteger(payment.tip)||payment.tip<0||payment.tip>100000000||!Array.isArray(payment.payments)||payment.payments.length<1||payment.payments.length>20||payment.payments.some((p:any)=>!p||[p.paymentId,p.methodId].some(v=>typeof v!=='string'||!ID_PATTERN.test(v))||!Number.isSafeInteger(p.amount)||p.amount<=0||p.amount>600000000||!Number.isSafeInteger(p.receivedAmount)||p.receivedAmount<0||p.receivedAmount>600000000)){res.status(400).json({ok:false,error:'Solicitud de liquidación inválida.'});return;}
    const caller=await authenticateCaller(req,res);if(!caller)return;
    const uid=caller.user.uid,authTimeSec=caller.user.authTimeSec;
    if(typeof authTimeSec!=='number'||!Number.isSafeInteger(authTimeSec)||authTimeSec<1){res.status(403).json({ok:false,error:'Sesión no autorizada.'});return;}
    if(!menuOfferLimiter(uid).allowed){res.status(429).json({ok:false,error:'Demasiadas solicitudes.'});return;}
    menuOfferRepository??=createMenuOfferRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    const result=await menuOfferRepository.settleCheckoutClaim({restaurantId,orderId,uid,attemptId,cashSessionId,orderVersion},{deviceId,generation,authTimeSec},{tip:payment.tip,payments:payment.payments.map((p:any)=>({paymentId:p.paymentId,methodId:p.methodId,amount:p.amount,receivedAmount:p.receivedAmount}))});
    if(result.status==='ok'){res.json({ok:true,duplicate:result.duplicate,receipt:result.receipt});return;}
    const forbidden=result.status==='expired'||result.status==='forbidden';
    res.status(forbidden?403:409).json({ok:false,error:'No se confirmó la liquidación. Conserva el intento y verifica el dinero recibido antes de continuar.'});
  }));

  // Separate recovery gate: once claims are released publicly, recovery must
  // remain available even if new promotional mutations are switched off.
  routePost('/api/pro/menu-offers/checkout-recovery',safe(async(req,res)=>{
    if(process.env.PRO_MENU_OFFER_CHECKOUT_RECOVERY!=='true'){res.status(503).json({ok:false,error:'Recuperación de cobros aún no habilitada.'});return;}
    const {restaurantId,deviceId,generation,orderId,action,attemptId,cashSessionId,orderVersion,reason,noMoneyReceived,moneyReceived,payment}=req.body??{};
    const validId=(v:unknown)=>typeof v==='string'&&ID_PATTERN.test(v);
    if(![restaurantId,deviceId,orderId].every(validId)||!Number.isSafeInteger(generation)||generation<1||!['inspect','release','reconcile'].includes(action)){res.status(400).json({ok:false,error:'Solicitud de recuperación inválida.'});return;}
    if(action!=='inspect'&&(!validId(attemptId)||!Number.isSafeInteger(orderVersion)||orderVersion<1||typeof reason!=='string'||reason.trim().length<10||reason.trim().length>500)){res.status(400).json({ok:false,error:'Datos de conciliación inválidos.'});return;}
    if(action==='release'&&(noMoneyReceived!==true||moneyReceived!==undefined||payment!==undefined)){res.status(400).json({ok:false,error:'Confirma que no recibiste dinero.'});return;}
    if(action==='reconcile'&&(moneyReceived!==true||noMoneyReceived!==undefined||!validId(cashSessionId)||!payment||!Number.isSafeInteger(payment.tip)||payment.tip<0||payment.tip>100000000||!Array.isArray(payment.payments)||payment.payments.length<1||payment.payments.length>20||payment.payments.some((p:any)=>!p||![p.paymentId,p.methodId].every(validId)||!Number.isSafeInteger(p.amount)||p.amount<=0||p.amount>600000000||!Number.isSafeInteger(p.receivedAmount)||p.receivedAmount<0||p.receivedAmount>600000000))){res.status(400).json({ok:false,error:'Datos del dinero recibido inválidos.'});return;}
    const caller=await authenticateCaller(req,res);if(!caller)return;
    const uid=caller.user.uid,authTimeSec=caller.user.authTimeSec;
    if(typeof authTimeSec!=='number'||!Number.isSafeInteger(authTimeSec)||authTimeSec<1){res.status(403).json({ok:false,error:'Sesión no autorizada.'});return;}
    if(!menuOfferLimiter(uid).allowed){res.status(429).json({ok:false,error:'Demasiadas solicitudes.'});return;}
    const session={deviceId,generation,authTimeSec};
    // The repository checks ownership, active membership and session again
    // using canonical documents, and fences mutations against concurrent changes.
    menuOfferRepository??=createMenuOfferRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    const result=action==='inspect'?await menuOfferRepository.inspectCheckoutRecovery(restaurantId,orderId,uid,session):
      action==='release'?await menuOfferRepository.releaseCheckoutWithoutPayment(restaurantId,orderId,uid,session,{attemptId,expectedVersion:orderVersion,noMoneyReceived:true,reason:reason.trim()}):
      await menuOfferRepository.settleCheckoutClaim({restaurantId,orderId,uid,cashSessionId,attemptId,orderVersion},session,{tip:payment.tip,payments:payment.payments.map((p:any)=>({paymentId:p.paymentId,methodId:p.methodId,amount:p.amount,receivedAmount:p.receivedAmount}))},{moneyReceived:true,reason:reason.trim()});
    if(result.status==='ok'){res.json({ok:true,...result});return;}
    res.status(result.status==='forbidden'||result.status==='expired'?403:409).json({ok:false,error:'No se confirmó la recuperación. Conserva la reserva y verifica el dinero recibido.'});
  }));

  routePost('/api/pro/menu-offers/checkout-recovery-snapshots',safe(async(req,res)=>{
    if(process.env.PRO_MENU_OFFER_CHECKOUT_RECOVERY!=='true'){res.status(503).json({ok:false,error:'Recuperación de cobros aún no habilitada.'});return;}
    const {restaurantId,orderId,deviceId,generation,attemptId,kind,origin}=req.body??{};
    if([restaurantId,orderId,deviceId,attemptId].some(v=>typeof v!=='string'||!ID_PATTERN.test(v))||!Number.isSafeInteger(generation)||generation<1||!(origin===true?kind==='resolved':origin===undefined&&['settled','released'].includes(kind))){res.status(400).json({ok:false,error:'Solicitud de conciliación inválida.'});return;}
    const caller=await authenticateCaller(req,res);if(!caller)return;
    const uid=caller.user.uid,authTimeSec=caller.user.authTimeSec;
    if(typeof authTimeSec!=='number'||!Number.isSafeInteger(authTimeSec)||authTimeSec<1){res.status(403).json({ok:false,error:'Sesión no autorizada.'});return;}
    if(!menuOfferLimiter(uid).allowed){res.status(429).json({ok:false,error:'Demasiadas solicitudes.'});return;}
    menuOfferRepository??=createMenuOfferRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    const result=await menuOfferRepository.checkoutRecoverySnapshots(restaurantId,orderId,uid,{deviceId,generation,authTimeSec},{attemptId,kind,...(origin===true?{origin:true as const}:{})});
    res.set('Cache-Control','no-store');
    if(result.status==='ok'){res.json({ok:true,...result});return;}
    res.status(result.status==='forbidden'?403:409).json({ok:false,error:'No se confirmó la conciliación. Conserva los registros pendientes.'});
  }));

  // Authorize the exact attempt before the client persists its recovery journal.
  routePost('/api/pro/menu-offers/permit',safe(async(req,res)=>{
    const {restaurantId,deviceId,generation,orderId,operation}=req.body??{};
    if(process.env.PRO_MENU_OFFER_MUTATIONS!=='true'||(operation?.kind==='apply'&&!menuOfferCheckoutReady())){res.status(503).json({ok:false,error:'Aplicación de promociones aún no habilitada.'});return;}
    if([restaurantId,deviceId,orderId].some(v=>typeof v!=='string'||!ID_PATTERN.test(v))||!Number.isSafeInteger(generation)||generation<1){res.status(400).json({ok:false,error:'Solicitud inválida.'});return;}
    const caller=await authenticateCaller(req,res);if(!caller)return;
    const uid=caller.user.uid;
    if(!menuOfferLimiter(uid).allowed){res.status(429).json({ok:false,error:'Demasiadas solicitudes.'});return;}
    const accountId='acct_'+uid;
    const session=(await readCommercial({restaurantId:accountId})).store.restaurants[accountId]?.accountSession;
    if(!session||!Number.isSafeInteger(caller.user.authTimeSec)||session.uid!==uid||session.deviceId!==deviceId||session.generation!==generation||session.authTimeSec!==caller.user.authTimeSec||session.expiresAtMs<=Date.now()||session.restaurantId!==restaurantId){res.status(403).json({ok:false,error:'Sesión no autorizada.'});return;}
    const member=await fetchMembershipFn(restaurantId,uid,caller.idToken);
    if(!member||member.status!=='active'||!['admin','cajero'].includes(member.role)){res.status(403).json({ok:false,error:'Acceso no autorizado.'});return;}
    menuOfferRepository??=createMenuOfferRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    if(!operation||!['apply','remove'].includes(operation.kind)){res.status(400).json({ok:false,error:'Operación inválida.'});return;}
    const billing=(await readCommercial({restaurantId})).store.restaurants[restaurantId];
    if(!hasLivePro(billing,Date.now())){res.status(403).json({ok:false,error:'Necesitas Plan Pro vigente.'});return;}
    if(operation.kind==='apply'){
      const result=await menuOfferRepository.quote(restaurantId,orderId,operation.quote?.offerId);
      if(result.status!=='ok'||JSON.stringify(result.quote)!==JSON.stringify(operation.quote)){res.status(409).json({ok:false,error:'La cotización cambió.'});return;}
    }else if(!await menuOfferRepository.canAuthorizeRemoval(restaurantId,orderId,operation.expectedVersion)){res.status(409).json({ok:false,error:'La cuenta cambió o no tiene una promoción que pueda retirarse.'});return;}
    const secret=process.env.PRO_MENU_OFFER_RECOVERY_SECRET||'';
    if(secret.length<32){res.status(503).json({ok:false,error:'Recuperación de promociones no configurada.'});return;}
    res.json({ok:true,permit:issuePromotionRecoveryPermit(secret,uid,restaurantId,orderId,operation)});
  }));

  // Release gate: never enable before the corresponding rules and client reconciliation are deployed.
  routePost('/api/pro/menu-offers/change',safe(async(req,res)=>{
    const {restaurantId,deviceId,generation,orderId,operation,permit}=req.body??{};
    if(process.env.PRO_MENU_OFFER_MUTATIONS!=='true'||(operation?.kind==='apply'&&!menuOfferCheckoutReady())){res.status(503).json({ok:false,error:'Aplicación de promociones aún no habilitada.'});return;}
    if([restaurantId,deviceId,orderId].some(v=>typeof v!=='string'||!ID_PATTERN.test(v))||!Number.isSafeInteger(generation)||generation<1){res.status(400).json({ok:false,error:'Solicitud inválida.'});return;}
    const caller=await authenticateCaller(req,res);if(!caller)return;
    const uid=caller.user.uid;
    if(!menuOfferLimiter(uid).allowed){res.status(429).json({ok:false,error:'Demasiadas solicitudes.'});return;}
    const accountId='acct_'+uid;
    const session=(await readCommercial({restaurantId:accountId})).store.restaurants[accountId]?.accountSession;
    if(!session||!Number.isSafeInteger(caller.user.authTimeSec)||session.uid!==uid||session.deviceId!==deviceId||session.generation!==generation||session.authTimeSec!==caller.user.authTimeSec||session.expiresAtMs<=Date.now()||session.restaurantId!==restaurantId){res.status(403).json({ok:false,error:'Sesión no autorizada.'});return;}
    const member=await fetchMembershipFn(restaurantId,uid,caller.idToken);
    if(!member||member.status!=='active'||!['admin','cajero'].includes(member.role)){res.status(403).json({ok:false,error:'Acceso no autorizado.'});return;}
    menuOfferRepository??=createMenuOfferRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    if(!operation||!['apply','remove'].includes(operation.kind)){res.status(400).json({ok:false,error:'Operación inválida.'});return;}
    if(!verifyPromotionRecoveryPermit(process.env.PRO_MENU_OFFER_RECOVERY_SECRET||'',permit,uid,restaurantId,orderId,operation)){res.status(403).json({ok:false,error:'Permiso de operación inválido.'});return;}
    const result=await menuOfferRepository.changeOrderOffer(restaurantId,orderId,operation);
    if(result.status==='ok'){res.json({ok:true,version:result.version,totals:result.totals,appliedMenuOffer:result.appliedMenuOffer});return;}
    res.status(result.status==='expired'?403:409).json({ok:false,error:result.status==='expired'?'Necesitas Plan Pro vigente.':'La cuenta cambió o no admite la operación. Actualiza antes de continuar.'});
  }));

  // Recovery stays available independently of the mutation release gate.
  routePost('/api/pro/menu-offers/recover',safe(async(req,res)=>{
    const {restaurantId,deviceId,generation,orderId,operation,permit}=req.body??{};
    if([restaurantId,deviceId,orderId].some(v=>typeof v!=='string'||!ID_PATTERN.test(v))||!Number.isSafeInteger(generation)||generation<1){res.status(400).json({ok:false,error:'Solicitud inválida.'});return;}
    const caller=await authenticateCaller(req,res);if(!caller)return;
    const uid=caller.user.uid;
    if(!menuOfferLimiter(uid).allowed){res.status(429).json({ok:false,error:'Demasiadas solicitudes.'});return;}
    const accountId='acct_'+uid;
    const session=(await readCommercial({restaurantId:accountId})).store.restaurants[accountId]?.accountSession;
    if(!session||!Number.isSafeInteger(caller.user.authTimeSec)||session.uid!==uid||session.deviceId!==deviceId||session.generation!==generation||session.authTimeSec!==caller.user.authTimeSec||session.expiresAtMs<=Date.now()||session.restaurantId!==restaurantId){res.status(403).json({ok:false,error:'Sesión no autorizada.'});return;}
    const member=await fetchMembershipFn(restaurantId,uid,caller.idToken);
    if(!member||member.status!=='active'||!['admin','cajero'].includes(member.role)){res.status(403).json({ok:false,error:'Acceso no autorizado.'});return;}
    const billing=(await readCommercial({restaurantId})).store.restaurants[restaurantId];
    if(!hasLivePro(billing,Date.now())&&(member.role!=='admin'||!await isOwner(restaurantId,uid,caller.idToken))){res.status(403).json({ok:false,error:'Solo el propietario puede resolver una operación pendiente sin Plan Pro vigente.'});return;}
    menuOfferRepository??=createMenuOfferRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    if(!operation||!['apply','remove'].includes(operation.kind)){res.status(400).json({ok:false,error:'Operación inválida.'});return;}
    if(!verifyPromotionRecoveryPermit(process.env.PRO_MENU_OFFER_RECOVERY_SECRET||'',permit,uid,restaurantId,orderId,operation,Date.now(),true)){res.status(403).json({ok:false,error:'Permiso de recuperación inválido.'});return;}
    const result=await menuOfferRepository.recoverOrderOffer(restaurantId,orderId,operation);
    if(result.status==='ok'){res.json({ok:true,version:result.version,outcome:result.outcome,order:result.order});return;}
    res.status(409).json({ok:false,error:'No se pudo confirmar el estado de la cuenta. Conserva la operación pendiente.'});
  }));

  // Operational offer catalog is read on demand, never through a new listener.
  routePost('/api/pro/menu-offers/available',safe(async(req,res)=>{
    const {restaurantId,deviceId,generation}=req.body??{};
    if([restaurantId,deviceId].some(v=>typeof v!=='string'||!ID_PATTERN.test(v))||!Number.isSafeInteger(generation)||generation<1){res.status(400).json({ok:false,error:'Solicitud inválida.'});return;}
    const caller=await authenticateCaller(req,res);if(!caller)return;
    const uid=caller.user.uid;
    if(!menuOfferLimiter(uid).allowed){res.status(429).json({ok:false,error:'Demasiadas solicitudes.'});return;}
    const accountId='acct_'+uid;
    const session=(await readCommercial({restaurantId:accountId})).store.restaurants[accountId]?.accountSession;
    if(!session||!Number.isSafeInteger(caller.user.authTimeSec)||session.uid!==uid||session.deviceId!==deviceId||session.generation!==generation||session.authTimeSec!==caller.user.authTimeSec||session.expiresAtMs<=Date.now()||session.restaurantId!==restaurantId){res.status(403).json({ok:false,error:'Sesión no autorizada.'});return;}
    const member=await fetchMembershipFn(restaurantId,uid,caller.idToken);
    if(!member||member.status!=='active'||!['admin','cajero','mesero'].includes(member.role)){res.status(403).json({ok:false,error:'Acceso no autorizado.'});return;}
    menuOfferRepository??=createMenuOfferRepository(projectId,databaseId,runtimeTokenProvider(projectId,databaseId));
    const billing=(await readCommercial({restaurantId})).store.restaurants[restaurantId];
    if(!hasLivePro(billing,Date.now())){res.status(403).json({ok:false,error:'Necesitas Plan Pro vigente.'});return;}
    const records=await menuOfferRepository.list(restaurantId);
    res.json({ok:true,checkoutReady:menuOfferCheckoutReady(),records:records.filter(r=>r.offer.enabled)});
  }));

  // Legal contact information is intentionally public; configure only business contact details.
  routeGet('/api/legal/profile',safe((_req,res)=>{
    res.json({name:process.env.LEGAL_PROVIDER_NAME||'',id:process.env.LEGAL_PROVIDER_ID||'',address:process.env.LEGAL_PROVIDER_ADDRESS||'',email:process.env.LEGAL_CONTACT_EMAIL||'',phone:process.env.LEGAL_CONTACT_PHONE||''});
  }));
  const legalLimiter=createSlidingWindowRateLimiter(5,15*60*1000);
  routePost('/api/legal/requests',safe(async(req,res)=>{
    const caller=await authenticateCaller(req,res);if(!caller)return;
    if(!legalLimiter(caller.user.uid).allowed){res.status(429).json({error:'Demasiadas solicitudes.'});return;}
    const body=req.body||{};
    const kind=body.kind;
    const email=typeof body.email==='string'?body.email.trim():'';
    const reference=typeof body.reference==='string'?body.reference.trim():'';
    const reason=typeof body.reason==='string'?body.reason.trim():'';
    const restaurantId=typeof body.restaurantId==='string'?body.restaurantId.trim():'';
    if(!['refund','cancel','privacy'].includes(kind)||email.length>254||!/^\S+@\S+\.\S+$/.test(email)||reference.length>120||reason.length>800||(!reason&&kind!=='cancel')||!ID_PATTERN.test(restaurantId)){
      res.status(400).json({error:'Datos de solicitud inválidos.'});return;
    }
    // A request is not a license mutation; membership is verified for restaurant billing.
    if(restaurantId!=='acct_'+caller.user.uid){
      const member=await fetchMembershipFn(restaurantId,caller.user.uid,caller.idToken);
      if(!member||member.status!=='active'||(kind!=='privacy'&&(member.role!=='admin'||!await isOwner(restaurantId,caller.user.uid,caller.idToken)))){res.status(403).json({error:'Acceso no autorizado.'});return;}
    }
    const receipt='SOL-'+crypto.randomBytes(12).toString('hex').toUpperCase();
    await mutateCommercial({},({store},save)=>{
      appendAudit(store,caller.user.uid,'legal_request_'+kind,receipt,JSON.stringify({receipt,kind,restaurantId,email,reference:kind==='refund'?reference:'',reason,receivedAt:new Date().toISOString()}));
      save();
    });
    res.status(201).json({receipt});
  }));

  // PUBLIC CONFIG (Never exposes signing private key or secrets)
  // ==========================================================
  routeGet('/api/licensing/public-config', safe(async (_req: Request, res: Response) => {
    const nequiCfg = getNequiConfig(options);
    const { store } = await readCommercial();
    const commercialConfig = normalizeCommercialConfig(store.commercialConfig);
    res.json({
      serverTimeMs: Date.now(),
      commercialConfig,
      signingPublicKey: {
        keyId: signingKeys.keyId,
        publicJwk: signingKeys.publicJwk,
      },
      nequi: {
        configured: nequiCfg.configured,
        llave: nequiCfg.llave,
        titular: nequiCfg.titular,
        qrImageUrl: nequiCfg.qrImageUrl,
        removeAdsAmountCop: commercialConfig.localAdFreePlan.priceCop,
        minSupportAmountCop: nequiCfg.minSupportAmountCop,
        currency: 'COP',
      },
    });
  }));

  // Backwards-compatible Nequi config endpoint
  routeGet('/api/payments/nequi-config', safe(async (_req: Request, res: Response) => {
    const cfg = getNequiConfig(options);
    const { store } = await readCommercial();
    const hasEntitlementSecret = Boolean(getPersistentEntitlementSecret(options));
    res.json({
      configured: cfg.configured,
      llave: cfg.llave,
      titular: cfg.titular,
      qrImageUrl: cfg.qrImageUrl,
      removeAdsAmountCop: store.commercialConfig.localAdFreePlan.priceCop,
      minSupportAmountCop: cfg.minSupportAmountCop,
      currency: cfg.currency,
      activationConfigured: cfg.activationConfigured && hasEntitlementSecret,
    });
  }));

  // ==========================================================
  // LEGACY ENDPOINTS (Maintained for existing tests + migrated seamlessly)
  // ==========================================================
  routePost('/api/payments/remove-ads/verify-code', safe(async (req: Request, res: Response) => {
    const authCtx = await authenticateCaller(req, res);
    if (!authCtx) return;

    const limitStatus = verifyLimiter(authCtx.user.uid);
    if (!limitStatus.allowed) {
      res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
      res.status(429).json({
        verified: false,
        error: 'Demasiados intentos de activación. Intenta nuevamente en unos minutos.',
      });
      return;
    }

    const body = req.body as {
      restaurantId?: unknown;
      code?: unknown;
      nequiReference?: unknown;
    };
    const restaurantId = typeof body?.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    const rawRef =
      typeof body?.nequiReference === 'string' ? body.nequiReference.trim().slice(0, 64) : '';

    if (!ID_PATTERN.test(restaurantId) || restaurantId.startsWith('local_')) {
      res.status(400).json({
        verified: false,
        error: 'Vincula un restaurante válido en la nube antes de activar la licencia.',
      });
      return;
    }
    if (!code || code.length > 128) {
      res.status(400).json({
        verified: false,
        error: 'Ingresa el código de activación recibido tras tu transferencia Nequi.',
      });
      return;
    }
    if (!NEQUI_REF_PATTERN.test(rawRef)) {
      res.status(400).json({
        verified: false,
        error: 'La referencia de Nequi contiene caracteres no permitidos.',
      });
      return;
    }

    const member = await fetchMembershipFn(restaurantId, authCtx.user.uid, authCtx.idToken);
    if (!member || member.status !== 'active' || member.role !== 'admin' || !await isOwner(restaurantId,authCtx.user.uid,authCtx.idToken)) {
      res.status(403).json({
        verified: false,
        error: 'Solo un administrador activo del restaurante puede activar la licencia.',
      });
      return;
    }

    const safeRef = rawRef || 'NEQUI-QR';
    // Try single-use CSPRNG code first
    try {
      const redeemed = await mutateCommercial({ restaurantId, code }, ({ store, legacy }, save) => {
        const result = redeemLicenseCodeInStore({
          store,
          signingKeys,
          rawCode: code,
          restaurantId,
          actorUid: authCtx.user.uid,
          nequiReference: safeRef,
        });
        save();
        return result;
      });
      res.json({
        verified: true,
        amountCop: redeemed.codeSummary.amountCop,
        currency: CURRENCY,
        entitlementToken: redeemed.token,
        signedEntitlementToken: redeemed.token,
        payload: redeemed.payload,
      });
      return;
    } catch (error) {
      if (error instanceof CommercialUnavailable) throw error;
      if (/^CMD-(PRO|LOC)-/i.test(code) || (error instanceof Error && !error.message.includes('no existe o es inválido'))) {
        res.status(409).json({ verified: false, error: 'No se pudo canjear este código. Verifica su estado antes de reintentar.' });
        return;
      }
      // Legacy codes only; never bypass a modern code's rejection.
    }
    if (commercial) { res.status(403).json({ verified: false, error: 'Utiliza un código comercial individual de un solo uso.' }); return; }

    const entitlementSecret = getPersistentEntitlementSecret(options);
    if (!entitlementSecret) {
      res.status(503).json({
        verified: false,
        error:
          'El secreto persistente PAYMENT_ENTITLEMENT_SECRET (>= 32 caracteres) no está configurado en el servidor.',
      });
      return;
    }

    const cfg = getNequiConfig(options);
    if (!cfg.activationConfigured) {
      res.status(503).json({
        verified: false,
        error:
          'Los códigos de activación aún no están configurados en el servidor (NEQUI_UNLOCK_CODES o NEQUI_ACTIVATION_SECRET).',
      });
      return;
    }

    if (!isValidActivationCode(code, restaurantId, cfg.activationSecret, cfg.unlockCodes)) {
      res.status(403).json({
        verified: false,
        error: 'El código de activación no es válido para este restaurante.',
      });
      return;
    }

    const entitlementToken = signEntitlement(restaurantId, safeRef, entitlementSecret);
    const tokenDigest = crypto.createHash('sha256').update(entitlementToken).digest('hex');

    await mutateCommercial({ restaurantId }, ({ store, legacy }, save) => {
      legacy[restaurantId] = {
        restaurantId, verifiedByUid: authCtx.user.uid, nequiReference: safeRef,
        amountCop: REMOVE_ADS_AMOUNT_COP, currency: CURRENCY, issuedAtMs: Date.now(), tokenDigest,
      };
      const billing = getOrCreateRestaurantBilling(store, restaurantId);
      billing.adFreePermanent = true;
      billing.adFreePaymentRef = safeRef;
      billing.updatedAtMs = Date.now();
      save();
    });

    res.json({
      verified: true,
      amountCop: REMOVE_ADS_AMOUNT_COP,
      currency: CURRENCY,
      entitlementToken,
    });
  }));

  routePost('/api/payments/remove-ads/check-entitlement', safe(async (req: Request, res: Response) => {
    const authCtx = await authenticateCaller(req, res);
    if (!authCtx) return;

    const limitStatus = checkLimiter(authCtx.user.uid);
    if (!limitStatus.allowed) {
      res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
      res.status(429).json({ valid: false, error: 'Límite de consultas excedido.' });
      return;
    }

    const entitlementSecret = getPersistentEntitlementSecret(options);
    if (!entitlementSecret) {
      res.status(503).json({ valid: false, error: 'Servidor sin secreto de licencias.' });
      return;
    }

    const body = req.body as { restaurantId?: unknown; token?: unknown };
    const restaurantId = typeof body?.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const token = typeof body?.token === 'string' ? body.token.trim() : '';

    if (!ID_PATTERN.test(restaurantId) || restaurantId.startsWith('local_')) {
      res.json({ valid: false });
      return;
    }

    const member = await fetchMembershipFn(restaurantId, authCtx.user.uid, authCtx.idToken);
    if (!member || member.status !== 'active') {
      res.status(403).json({ valid: false });
      return;
    }

    if (token) {
      const sigValid = verifyEntitlementToken(token, restaurantId, entitlementSecret);
      const current = commercial ? (await readCommercial({ restaurantId })).store.restaurants[restaurantId] : undefined;
      res.json({ valid: sigValid && (!commercial || current?.adFreePermanent === true) });
      return;
    }

    const { legacy: store, store: licensingStore } = await readCommercial({ restaurantId });
    const record = Object.hasOwn(store, restaurantId) ? store[restaurantId] : undefined;
    const licBilling = Object.hasOwn(licensingStore.restaurants, restaurantId)
      ? licensingStore.restaurants[restaurantId]
      : undefined;

    res.json({
      valid: Boolean(
        (!commercial && record &&
          record.amountCop === REMOVE_ADS_AMOUNT_COP &&
          record.currency === CURRENCY) ||
          licBilling?.adFreePermanent
      ),
    });
  }));

  // ==========================================================
  // PHASE 5 LICENSING, ASYMMETRIC TOKENS & DEVICE QUOTA
  // ==========================================================
  routePost('/api/licensing/check-status', safe(async (req: Request, res: Response) => {
    const authCtx = await authenticateCaller(req, res);
    if (!authCtx) return;

    const limitStatus = checkLimiter(authCtx.user.uid);
    if (!limitStatus.allowed) {
      res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
      res.status(429).json({ ok: false, error: 'Demasiadas consultas de licencia.' });
      return;
    }

    const body = req.body as {
      restaurantId?: unknown;
      restaurantName?: unknown;
      deviceId?: unknown;
    };
    const restaurantId = typeof body?.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const restaurantName =
      typeof body?.restaurantName === 'string' ? body.restaurantName.trim().slice(0, 120) : '';
    const deviceId = typeof body?.deviceId === 'string' ? body.deviceId.trim() : '';

    if (!ID_PATTERN.test(restaurantId) || restaurantId.startsWith('local_')) {
      res.status(400).json({ ok: false, error: 'ID de restaurante inválido.' });
      return;
    }

    const member = restaurantId === `acct_${authCtx.user.uid}` ? {status:'active',role:'admin'} as const : await fetchMembershipFn(restaurantId, authCtx.user.uid, authCtx.idToken);
    if (!member || member.status !== 'active') {
      res.status(403).json({ ok: false, error: 'No perteneces activamente a este restaurante.' });
      return;
    }

    let verifiedRestaurantOwnerUid = restaurantId === `acct_${authCtx.user.uid}` ? authCtx.user.uid : '';
    if (!verifiedRestaurantOwnerUid) {
      try { verifiedRestaurantOwnerUid = await fetchRestaurantOwnerFn(restaurantId, authCtx.idToken); } catch { verifiedRestaurantOwnerUid = ''; }
    }
    const isVerifiedRestaurantOwner = verifiedRestaurantOwnerUid === authCtx.user.uid;
    const nowMs = Date.now();
    const result = await mutateCommercial({ restaurantId }, ({ store, legacy }, save) => {
      const migrated = syncLegacyRecordIntoLicensing(store, legacy, restaurantId, restaurantName);
      const existed = Object.hasOwn(store.restaurants, restaurantId);
      const prior = existed ? store.restaurants[restaurantId] : undefined;
      const priorName = prior?.name;
      const priorOwner = prior?.ownerUid;
      if (restaurantId === `acct_${authCtx.user.uid}`) getOrCreateRestaurantBilling(store, restaurantId, {name:restaurantName || undefined, ownerUid:authCtx.user.uid});
      const issued = issueSignedToken(store, restaurantId, signingKeys, nowMs, {
        name: restaurantName || undefined,
      });
      const isOwner = isVerifiedRestaurantOwner || issued.billing.ownerUid === authCtx.user.uid || restaurantId === `acct_${authCtx.user.uid}`;
      const priorEmail = issued.billing.ownerEmail;
      if (isOwner) issued.billing.ownerUid = authCtx.user.uid;
      if (isOwner && authCtx.user.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authCtx.user.email)) {
        issued.billing.ownerEmail = authCtx.user.email.slice(0, 254);
      }
      if (migrated || !existed || (restaurantId === `acct_${authCtx.user.uid}` && (priorName !== issued.billing.name || priorOwner !== issued.billing.ownerUid)) || priorEmail !== issued.billing.ownerEmail) {
        save();
      }
      const activeDevices = listActiveDevices(issued.billing);
      const maxDevices = computeRestaurantMaxDevices(issued.billing, store.commercialConfig, nowMs);
      const deviceRecord =
        deviceId && Object.hasOwn(issued.billing.devices, deviceId)
          ? issued.billing.devices[deviceId]
          : undefined;
      return {
        ...issued,
        commercialConfig: normalizeCommercialConfig(store.commercialConfig),
        activeDeviceCount: activeDevices.length,
        maxDevices,
        deviceStatus: deviceRecord?.status || 'unregistered',
      };
    });

    res.json({
      ok: true,
      serverTimeMs: nowMs,
      token: result.token,
      payload: result.payload,
      signingPublicKey: {
        keyId: signingKeys.keyId,
        publicJwk: signingKeys.publicJwk,
      },
      commercialConfig: result.commercialConfig,
      activeDeviceCount: result.activeDeviceCount,
      maxDevices: result.maxDevices,
      deviceStatus: result.deviceStatus,
      isPlatformAdmin: await fetchPlatformAdminFn(authCtx.user.uid, authCtx.idToken),
    });
  }));

  routePost('/api/licensing/redeem-code', safe(async (req: Request, res: Response) => {
    const authCtx = await authenticateCaller(req, res);
    if (!authCtx) return;

    const limitStatus = verifyLimiter(authCtx.user.uid);
    if (!limitStatus.allowed) {
      res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
      res.status(429).json({ ok: false, error: 'Demasiados intentos de activación. Espera unos minutos.' });
      return;
    }

    const body = req.body as {
      restaurantId?: unknown;
      restaurantName?: unknown;
      code?: unknown;
      nequiReference?: unknown;
    };
    const restaurantId = typeof body?.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const restaurantName =
      typeof body?.restaurantName === 'string' ? body.restaurantName.trim().slice(0, 120) : '';
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    const rawRef =
      typeof body?.nequiReference === 'string' ? body.nequiReference.trim().slice(0, 64) : '';

    if (!ID_PATTERN.test(restaurantId) || restaurantId.startsWith('local_')) {
      res.status(400).json({ ok: false, error: 'Vincula un restaurante válido en la nube primero.' });
      return;
    }
    if (!code || code.length > 128) {
      res.status(400).json({ ok: false, error: 'Ingresa un código de licencia válido.' });
      return;
    }
    if (!NEQUI_REF_PATTERN.test(rawRef)) {
      res.status(400).json({ ok: false, error: 'La referencia de Nequi tiene caracteres inválidos.' });
      return;
    }

    const member = restaurantId === `acct_${authCtx.user.uid}` ? {status:'active',role:'admin'} as const : await fetchMembershipFn(restaurantId, authCtx.user.uid, authCtx.idToken);
    if (!member || member.status !== 'active' || member.role !== 'admin' || !await isOwner(restaurantId,authCtx.user.uid,authCtx.idToken)) {
      res.status(403).json({
        ok: false,
        error: 'Solo un administrador activo del restaurante puede activar o renovar licencias.',
      });
      return;
    }

    try {
      const nowMs = Date.now();
      const out = await mutateCommercial({ restaurantId, code }, ({ store, legacy }, save) => {
        syncLegacyRecordIntoLicensing(store, legacy, restaurantId, restaurantName);
        const redeemed = redeemLicenseCodeInStore({
          store,
          signingKeys,
          rawCode: code,
          restaurantId,
          restaurantName,
          actorUid: authCtx.user.uid,
          nequiReference: rawRef || 'NEQUI-QR',
          nowMs,
        });
        save();
        return {
          ...redeemed,
          commercialConfig: store.commercialConfig,
        };
      });

      res.json({
        ok: true,
        serverTimeMs: nowMs,
        token: out.token,
        payload: out.payload,
        codeSummary: out.codeSummary,
        commercialConfig: out.commercialConfig,
        signingPublicKey: {
          keyId: signingKeys.keyId,
          publicJwk: signingKeys.publicJwk,
        },
      });
    } catch (err) {
      if (err instanceof CommercialUnavailable) throw err;
      const message = err instanceof Error ? err.message : 'No se pudo canjear el código.';
      const status =
        message.includes('ya fue canjeado') || message.includes('revocado') ? 409 : 403;
      res.status(status).json({ ok: false, error: message });
    }
  }));

  routePost('/api/licensing/migrate-legacy', safe(async (req: Request, res: Response) => {
    const authCtx = await authenticateCaller(req, res);
    if (!authCtx) return;

    const body = req.body as {
      restaurantId?: unknown;
      restaurantName?: unknown;
      legacyToken?: unknown;
    };
    const restaurantId = typeof body?.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const restaurantName =
      typeof body?.restaurantName === 'string' ? body.restaurantName.trim().slice(0, 120) : '';
    const legacyToken = typeof body?.legacyToken === 'string' ? body.legacyToken.trim() : '';

    if (!ID_PATTERN.test(restaurantId) || restaurantId.startsWith('local_')) {
      res.status(400).json({ ok: false, error: 'Restaurante inválido.' });
      return;
    }

    const member = await fetchMembershipFn(restaurantId, authCtx.user.uid, authCtx.idToken);
    if (!member || member.status !== 'active' || member.role !== 'admin' || !await isOwner(restaurantId,authCtx.user.uid,authCtx.idToken)) {
      res.status(403).json({ ok: false, error: 'Solo el administrador del restaurante puede migrar licencias.' });
      return;
    }

    const entitlementSecret = getPersistentEntitlementSecret(options);
    const tokenVerified =
      Boolean(entitlementSecret && legacyToken) &&
      verifyEntitlementToken(legacyToken, restaurantId, entitlementSecret!);

    const out = await mutateCommercial({ restaurantId }, ({ store, legacy }, save) => {
      const fromLegacyFile = syncLegacyRecordIntoLicensing(
        store,
        legacy,
        restaurantId,
        restaurantName
      );
      const billing = getOrCreateRestaurantBilling(store, restaurantId, {
        name: restaurantName || undefined,
      });
      if (!billing.adFreePermanent && tokenVerified && !commercial && !billing.legacyMigrated && billing.revocationEpoch === 0) {
        billing.adFreePermanent = true;
        billing.adFreePaymentRef = 'LEGACY-TOKEN';
        billing.legacyMigrated = true;
        billing.updatedAtMs = Date.now();
        appendAudit(
          store,
          authCtx.user.uid,
          'migrate_legacy_token',
          restaurantId,
          'Migró beneficio permanente sin anuncios desde token HMAC verificado'
        );
      }

      if (!billing.adFreePermanent && !fromLegacyFile) {
        return { migrated: false as const };
      }

      save();
      const nowMs = Date.now();
      const issued = issueSignedToken(store, restaurantId, signingKeys, nowMs);
      return {
        migrated: true as const,
        serverTimeMs: nowMs,
        token: issued.token,
        payload: issued.payload,
      };
    });

    if (!out.migrated) {
      res.status(403).json({
        ok: false,
        migrated: false,
        error:
          'No encontramos un comprobante o registro previo validado por el servidor para este restaurante.',
      });
      return;
    }

    res.json({
      ok: true,
      migrated: true,
      serverTimeMs: out.serverTimeMs,
      token: out.token,
      payload: out.payload,
      signingPublicKey: {
        keyId: signingKeys.keyId,
        publicJwk: signingKeys.publicJwk,
      },
    });
  }));

  routePost('/api/licensing/devices/authorize', safe(async (req: Request, res: Response) => {
    const authCtx = await authenticateCaller(req, res);
    if (!authCtx) return;

    const body = req.body as {
      restaurantId?: unknown;
      restaurantName?: unknown;
      deviceId?: unknown;
      deviceLabel?: unknown;
      userName?: unknown;
    };
    const restaurantId = typeof body?.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const restaurantName =
      typeof body?.restaurantName === 'string' ? body.restaurantName.trim().slice(0, 120) : '';
    const deviceId = typeof body?.deviceId === 'string' ? body.deviceId.trim() : '';
    const deviceLabel =
      typeof body?.deviceLabel === 'string' && body.deviceLabel.trim()
        ? body.deviceLabel.trim().slice(0, 80)
        : 'Dispositivo web';
    const userName =
      typeof body?.userName === 'string' && body.userName.trim()
        ? body.userName.trim().slice(0, 100)
        : 'Usuario';

    if (!ID_PATTERN.test(restaurantId) || !ID_PATTERN.test(deviceId) || restaurantId.startsWith('local_')) {
      res.status(400).json({ ok: false, error: 'Datos de dispositivo o restaurante inválidos.' });
      return;
    }

    const member = await fetchMembershipFn(restaurantId, authCtx.user.uid, authCtx.idToken);
    if (!member || member.status !== 'active') {
      res.status(403).json({ ok: false, error: 'Tu membresía en este restaurante no está activa.' });
      return;
    }

    const nowMs = Date.now();
    const owner=await isOwner(restaurantId,authCtx.user.uid,authCtx.idToken);
    const accountId='acct_'+authCtx.user.uid;
    const outcome = await mutateCommercial({ restaurantId, accountId }, ({ store, legacy }, save) => {
      const session=store.restaurants[accountId]?.accountSession;
      if(session && (session.deviceId!==deviceId || session.expiresAtMs<=nowMs || session.authTimeSec!==authCtx.user.authTimeSec)){
        return {ok:false as const,reason:'session_mismatch' as const,maxDevices:1};
      }
      syncLegacyRecordIntoLicensing(store, legacy, restaurantId, restaurantName);
      const billing = getOrCreateRestaurantBilling(store, restaurantId, {
        name: restaurantName || undefined,
      });
      const validPro = !billing.proRevoked && billing.proExpiresAtMs !== null && billing.proExpiresAtMs > nowMs;
      const maxDevices = validPro ? Math.min(5, computeRestaurantMaxDevices(billing, store.commercialConfig, nowMs)) : 1;
      const existingDev = Object.hasOwn(billing.devices, deviceId)
        ? billing.devices[deviceId]
        : undefined;

      if (existingDev && (existingDev.status === 'revoked' || existingDev.uid !== authCtx.user.uid)) {
        return { ok: false as const, reason: 'device_revoked' as const, maxDevices };
      }

      const activeDevices = listActiveDevices(billing);
      if ((!existingDev && activeDevices.length >= maxDevices) || (!validPro && (!owner || (existingDev && activeDevices.length > 1)))) {
        return {
          ok: false as const,
          reason: 'device_limit_reached' as const,
          maxDevices,
          activeCount: activeDevices.length,
        };
      }

      billing.devices[deviceId] = {
        id: deviceId,
        restaurantId,
        uid: authCtx.user.uid,
        userName,
        role: member.role,
        deviceLabel,
        status: 'active',
        lastSeenAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      billing.updatedAtMs = nowMs;
      save();

      const issued = issueSignedToken(store, restaurantId, signingKeys, nowMs);
      return {
        ok: true as const,
        maxDevices,
        activeCount: listActiveDevices(billing).length,
        devices: Object.values(billing.devices).sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs),
        token: issued.token,
        payload: issued.payload,
      };
    });

    if (!outcome.ok) {
      if(outcome.reason==='session_mismatch'){
        res.status(409).json({ok:false,code:'session_mismatch',error:'Valida o transfiere tu sesión antes de autorizar este equipo.'});return;
      }
      if (outcome.reason === 'device_revoked') {
        res.status(403).json({
          ok: false,
          code: 'device_revoked',
          error: 'Este dispositivo fue revocado por un administrador del restaurante.',
        });
        return;
      }
      res.status(409).json({
        ok: false,
        code: 'device_limit_reached',
        activeCount: outcome.activeCount,
        maxDevices: outcome.maxDevices,
        error: `Alcanzaste el límite de ${outcome.maxDevices} dispositivo(s) autorizado(s). Revoca un equipo antiguo o activa Plan Pro (hasta 5 dispositivos).`,
      });
      return;
    }

    res.json({
      ok: true,
      serverTimeMs: nowMs,
      activeCount: outcome.activeCount,
      maxDevices: outcome.maxDevices,
      devices: outcome.devices,
      token: outcome.token,
      payload: outcome.payload,
      signingPublicKey: {
        keyId: signingKeys.keyId,
        publicJwk: signingKeys.publicJwk,
      },
    });
  }));

  // Lazy, trusted migration: never infer the existing count from a client.
  let membershipToken: (()=>Promise<string>)|undefined;
  routePost('/api/licensing/members/init-quota', safe(async(req,res)=>{
    const ctx=await authenticateCaller(req,res);
    if(!ctx)return;
    const restaurantId=String(req.body?.restaurantId||'');
    const inviteCode=String(req.body?.inviteCode||'');
    if(!ID_PATTERN.test(restaurantId)){res.status(400).json({ok:false,error:'Restaurante inválido.'});return;}
    const caller=await fetchMembershipFn(restaurantId,ctx.user.uid,ctx.idToken);
    const manager=caller?.status==='active'&&caller.role==='admin'&&await canManageTeam(restaurantId,ctx.user.uid,ctx.idToken);
    const root='https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(projectId)+'/databases/'+encodeURIComponent(databaseId)+'/documents';
    const tenant=root+'/restaurants/'+encodeURIComponent(restaurantId);
    if(!manager){
      if(!ID_PATTERN.test(inviteCode)){res.status(403).json({ok:false,error:'Solicita al propietario configurar los cupos.'});return;}
      const invite=await fetch(tenant+'/invitations/'+encodeURIComponent(inviteCode),{headers:{Authorization:'Bearer '+ctx.idToken},signal:AbortSignal.timeout(15000)});
      if(!invite.ok){res.status(403).json({ok:false,error:'Invitación inválida.'});return;}
      const fields=(await invite.json()).fields;
      if(fields?.status?.stringValue!=='pending'||fields?.role?.stringValue==='admin'||Date.parse(fields?.expiresAt?.timestampValue||'')<=Date.now()||!Number.isFinite(Date.parse(fields?.expiresAt?.timestampValue||''))){res.status(403).json({ok:false,error:'Invitación inválida.'});return;}
    }
    membershipToken??=runtimeTokenProvider(projectId,databaseId);
    const token=await membershipToken();
    const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
    const quota=tenant+'/teamPolicy/quota';
    const existing=await fetch(quota,{headers,signal:AbortSignal.timeout(15000)});
    if(existing.ok){res.json({ok:true});return;}
    if(existing.status!==404)throw new CommercialUnavailable();
    // Rules prevent any activation or revocation until this document exists.
    // A create-only precondition protects concurrent migration requests.
    const active=await fetch(tenant+':runQuery',{method:'POST',headers,signal:AbortSignal.timeout(15000),body:JSON.stringify({structuredQuery:{from:[{collectionId:'members'}],where:{fieldFilter:{field:{fieldPath:'status'},op:'EQUAL',value:{stringValue:'active'}}}}})});
    if(!active.ok)throw new CommercialUnavailable();
    const rows=await active.json();
    if(!Array.isArray(rows))throw new CommercialUnavailable();
    const count=rows.filter((r:any)=>r.document).length;
    if(count<1)throw new CommercialUnavailable();
    const name='projects/'+projectId+'/databases/'+databaseId+'/documents/restaurants/'+restaurantId+'/teamPolicy/quota';
    const write=await fetch(root+':commit',{method:'POST',headers,signal:AbortSignal.timeout(15000),body:JSON.stringify({writes:[{update:{name,fields:{count:{integerValue:String(count)},changedUid:{stringValue:''}}},currentDocument:{exists:false}}]})});
    if(!write.ok){
      const retry=await fetch(quota,{headers,signal:AbortSignal.timeout(15000)});
      if(!retry.ok)throw new CommercialUnavailable();
    }
    res.json({ok:true});
  }));

  routePost('/api/licensing/members/release-devices', safe(async (req: Request, res: Response) => {
    const authCtx=await authenticateCaller(req,res);
    if(!authCtx)return;
    const restaurantId=String(req.body?.restaurantId||'');
    const memberId=String(req.body?.memberId||'');
    if(!ID_PATTERN.test(restaurantId)||!ID_PATTERN.test(memberId)||memberId===authCtx.user.uid){res.status(400).json({ok:false,error:'Colaborador inválido.'});return;}
    const caller=await fetchMembershipFn(restaurantId,authCtx.user.uid,authCtx.idToken);
    const target=await fetchMembershipFn(restaurantId,memberId,authCtx.idToken);
    if(caller?.status!=='active'||caller.role!=='admin'||!await canManageTeam(restaurantId,authCtx.user.uid,authCtx.idToken)||target?.status!=='revoked'||(target?.role==='admin'&&!await isOwner(restaurantId,authCtx.user.uid,authCtx.idToken))||memberId===await fetchRestaurantOwnerFn(restaurantId,authCtx.idToken)){res.status(403).json({ok:false,error:'Primero revoca el acceso del colaborador.'});return;}
    const devices=await mutateCommercial({restaurantId,accountId:'acct_'+memberId},({store},save)=>{
      const billing=getOrCreateRestaurantBilling(store,restaurantId);
      // Release membership slots without converting them into explicit device bans.
      for(const [id,device] of Object.entries(billing.devices))if(device.uid===memberId&&device.status==='active')delete billing.devices[id];
      const account=store.restaurants['acct_'+memberId];
      if(account?.accountSession?.restaurantId===restaurantId){account.accountSession={...account.accountSession,generation:account.accountSession.generation+1,expiresAtMs:Date.now(),revokedByMember:true};account.updatedAtMs=Date.now();}
      billing.updatedAtMs=Date.now();save();return Object.values(billing.devices);
    });
    res.json({ok:true,devices});
  }));

  routePost('/api/licensing/devices/revoke', safe(async (req: Request, res: Response) => {
    const authCtx = await authenticateCaller(req, res);
    if (!authCtx) return;

    const body = req.body as {
      restaurantId?: unknown;
      deviceId?: unknown;
      status?: unknown;
    };
    const restaurantId = typeof body?.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const targetDeviceId = typeof body?.deviceId === 'string' ? body.deviceId.trim() : '';
    const nextStatus = body?.status === 'active' ? 'active' : 'revoked';

    if (!ID_PATTERN.test(restaurantId) || !ID_PATTERN.test(targetDeviceId)) {
      res.status(400).json({ ok: false, error: 'Identificadores inválidos.' });
      return;
    }

    const member = await fetchMembershipFn(restaurantId, authCtx.user.uid, authCtx.idToken);
    const isAdminPlatform = await fetchPlatformAdminFn(authCtx.user.uid, authCtx.idToken);
    if (!isAdminPlatform && (!member || member.status !== 'active' || member.role !== 'admin' || !await canManageTeam(restaurantId,authCtx.user.uid,authCtx.idToken))) {
      res.status(403).json({ ok: false, error: 'Solo el administrador puede gestionar dispositivos.' });
      return;
    }

    const ownerUid=await fetchRestaurantOwnerFn(restaurantId,authCtx.idToken);
    const nowMs = Date.now();
    const outcome = await mutateCommercial({ restaurantId }, ({ store, legacy }, save) => {
      const billing = getOrCreateRestaurantBilling(store, restaurantId);
      const existing = Object.hasOwn(billing.devices, targetDeviceId)
        ? billing.devices[targetDeviceId]
        : undefined;
      if(!isAdminPlatform&&(!existing||(ownerUid!==authCtx.user.uid&&(existing.uid===ownerUid||existing.uid===authCtx.user.uid||existing.role==='admin'))))return {ok:false as const,error:'No puedes modificar el dispositivo del propietario o de otro administrador.'};
      const maxDevices = computeRestaurantMaxDevices(billing, store.commercialConfig, nowMs);

      if (nextStatus === 'active') {
        const activeOther = listActiveDevices(billing).filter((d) => d.id !== targetDeviceId);
        if (activeOther.length >= maxDevices) {
          return {
            ok: false as const,
            error: `No puedes reactivar este equipo porque ya hay ${maxDevices} dispositivo(s) activo(s). Revoca otro primero.`,
          };
        }
      }

      if (existing) {
        existing.status = nextStatus;
        existing.updatedAtMs = nowMs;
      } else {
        billing.devices[targetDeviceId] = {
          id: targetDeviceId,
          restaurantId,
          uid: authCtx.user.uid,
          userName: 'Dispositivo',
          deviceLabel: 'Dispositivo registrado',
          status: nextStatus,
          lastSeenAtMs: nowMs,
          updatedAtMs: nowMs,
        };
      }
      billing.updatedAtMs = nowMs;
      appendAudit(
        store,
        authCtx.user.uid,
        nextStatus === 'revoked' ? 'revoke_device' : 'reactivate_device',
        restaurantId,
        `Dispositivo ${targetDeviceId} -> ${nextStatus}`
      );
      save();
      return {
        ok: true as const,
        devices: Object.values(billing.devices).sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs),
        activeCount: listActiveDevices(billing).length,
        maxDevices,
      };
    });

    if (!outcome.ok) {
      res.status(409).json({ ok: false, error: outcome.error });
      return;
    }

    res.json({
      ok: true,
      devices: outcome.devices,
      activeCount: outcome.activeCount,
      maxDevices: outcome.maxDevices,
    });
  }));

  routePost('/api/licensing/device-links/create', safe(async (req: Request, res: Response) => {
    const authCtx = await authenticateCaller(req, res);
    if (!authCtx) return;

    const body = req.body as {
      restaurantId?: unknown;
      restaurantName?: unknown;
      role?: unknown;
      inviteCode?: unknown;
      ttlMinutes?: unknown;
    };
    const restaurantId = typeof body?.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const restaurantName =
      typeof body?.restaurantName === 'string' ? body.restaurantName.trim().slice(0, 120) : 'Mi Restaurante';
    const role = body?.role as UserRole;
    const inviteCode = typeof body?.inviteCode === 'string' ? body.inviteCode.trim().slice(0, 64) : undefined;
    const ttlMinutes = typeof body?.ttlMinutes === 'number' ? body.ttlMinutes : 15;

    if (
      !ID_PATTERN.test(restaurantId) ||
      restaurantId.startsWith('local_') ||
      !['mesero', 'cocina', 'cajero'].includes(role)
    ) {
      res.status(400).json({ ok: false, error: 'Datos inválidos para generar vinculación de dispositivo.' });
      return;
    }

    const member = await fetchMembershipFn(restaurantId, authCtx.user.uid, authCtx.idToken);
    if (!member || member.status !== 'active' || member.role !== 'admin' || !await canManageTeam(restaurantId,authCtx.user.uid,authCtx.idToken)) {
      res.status(403).json({
        ok: false,
        error: 'Solo un administrador activo puede generar códigos QR de vinculación.',
      });
      return;
    }

    const record = await mutateCommercial({ restaurantId }, ({ store, legacy }, save) => {
      const billing = Object.hasOwn(store.restaurants, restaurantId) ? store.restaurants[restaurantId] : undefined;
      if (!billing || billing.proRevoked || billing.proExpiresAtMs === null || billing.proExpiresAtMs <= Date.now()) return null;
      const created = createDeviceLinkInStore({
        store,
        restaurantId,
        restaurantName,
        role,
        inviteCode,
        createdByUid: authCtx.user.uid,
        ttlMinutes,
      });
      save();
      return created;
    });

    if (!record) { res.status(403).json({ ok: false, code: 'pro_required', error: 'Necesitas una licencia Pro vigente para vincular dispositivos.' }); return; }
    res.json({ ok: true, deviceLink: record });
  }));

  routePost('/api/licensing/device-links/redeem', safe(async (req: Request, res: Response) => {
    const authCtx = await authenticateCaller(req, res);
    if (!authCtx) return;

    const body = req.body as {
      linkCode?: unknown;
      deviceId?: unknown;
      deviceLabel?: unknown;
      userName?: unknown;
    };
    const rawLink = typeof body?.linkCode === 'string' ? normalizeCodeInput(body.linkCode) : '';
    const deviceId = typeof body?.deviceId === 'string' ? body.deviceId.trim() : '';
    const deviceLabel =
      typeof body?.deviceLabel === 'string' && body.deviceLabel.trim()
        ? body.deviceLabel.trim().slice(0, 80)
        : 'Dispositivo vinculado';
    const userName =
      typeof body?.userName === 'string' && body.userName.trim()
        ? body.userName.trim().slice(0, 100)
        : 'Usuario';

    if (!rawLink || !ID_PATTERN.test(deviceId)) {
      res.status(400).json({ ok: false, error: 'Código de vinculación o dispositivo inválido.' });
      return;
    }

    const nowMs = Date.now();
    const accountId='acct_'+authCtx.user.uid;
    const result = await mutateCommercial({ link: rawLink, accountId }, ({ store, legacy }, save) => {
      const session=store.restaurants[accountId]?.accountSession;
      if(session&&(session.deviceId!==deviceId||session.expiresAtMs<=nowMs||session.authTimeSec!==authCtx.user.authTimeSec)){
        return {ok:false as const,status:409,error:'Valida o transfiere tu sesión antes de vincular este equipo.'};
      }
      const link = Object.hasOwn(store.deviceLinkCodes, rawLink)
        ? store.deviceLinkCodes[rawLink]
        : undefined;
      if (!link) {
        return { ok: false as const, status: 404, error: 'Código de vinculación no encontrado.' };
      }
      if (link.usedAtMs) {
        return {
          ok: false as const,
          status: 409,
          error: 'Este código temporal de vinculación ya fue utilizado (un solo uso).',
        };
      }
      if (nowMs > link.expiresAtMs) {
        return {
          ok: false as const,
          status: 410,
          error: 'El código de vinculación venció. Genera uno nuevo desde el equipo principal.',
        };
      }

      const billing = getOrCreateRestaurantBilling(store, link.restaurantId, {
        name: link.restaurantName,
      });
      if (billing.proRevoked || billing.proExpiresAtMs === null || billing.proExpiresAtMs <= nowMs) {
        return { ok: false as const, status: 403, error: 'Necesitas una licencia Pro vigente para vincular dispositivos.' };
      }
      const maxDevices = Math.min(5, computeRestaurantMaxDevices(billing, store.commercialConfig, nowMs));
      const existingDev = Object.hasOwn(billing.devices, deviceId)
        ? billing.devices[deviceId]
        : undefined;
      if (existingDev && (existingDev.uid !== authCtx.user.uid || existingDev.status === 'revoked')) {
        return {
          ok: false as const,
          status: 403,
          error: 'Este dispositivo fue revocado por un administrador.',
        };
      }
      const activeOther = listActiveDevices(billing).filter((d) => d.id !== deviceId && d.uid !== authCtx.user.uid);
      if (activeOther.length >= maxDevices) {
        return {
          ok: false as const,
          status: 409,
          error: `Límite de ${maxDevices} dispositivo(s) alcanzado. Activa Plan Pro o revoca un dispositivo antiguo.`,
        };
      }

      billing.devices[deviceId] = {
        id: deviceId,
        restaurantId: link.restaurantId,
        uid: authCtx.user.uid,
        userName,
        role: link.role,
        deviceLabel,
        status: 'active',
        lastSeenAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      billing.updatedAtMs = nowMs;

      for(const [id,d] of Object.entries(billing.devices))if(id!==deviceId&&d.uid===authCtx.user.uid&&d.status==='active')delete billing.devices[id];
      link.usedAtMs = nowMs;
      link.usedByUid = authCtx.user.uid;
      link.usedDeviceId = deviceId;

      appendAudit(
        store,
        authCtx.user.uid,
        'redeem_device_link',
        link.restaurantId,
        `Vinculó dispositivo ${deviceId} (${link.role}) vía código temporal`
      );
      save();

      return {
        ok: true as const,
        restaurantId: link.restaurantId,
        restaurantName: link.restaurantName,
        role: link.role,
        inviteCode: link.inviteCode,
      };
    });

    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }

    res.json({
      ok: true,
      restaurantId: result.restaurantId,
      restaurantName: result.restaurantName,
      role: result.role,
      inviteCode: result.inviteCode,
    });
  }));

  // ==========================================================
  // PRIVATE PLATFORM ADMIN CONSOLE ROUTES
  // Strictly isolated from restaurant admins (/admins/{uid} verified)
  // Zero access to tenant orders, sales, or operational menus
  // ==========================================================
  async function requirePlatformAdmin(req: Request, res: Response): Promise<VerifiedAuthUser | null> {
    const authCtx = await authenticateCaller(req, res);
    if (!authCtx) return null;
    const isAdmin = await fetchPlatformAdminFn(authCtx.user.uid, authCtx.idToken);
    if (!isAdmin) {
      res.status(403).json({
        ok: false,
        error: 'Acceso restringido exclusivamente al Administrador General de Comandero.',
      });
      return null;
    }
    return authCtx.user;
  }

  routeGet('/api/platform-admin/overview', safe(async (req: Request, res: Response) => {
    const adminUser = await requirePlatformAdmin(req, res);
    if (!adminUser) return;

    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.max(5, Math.min(50, Number(req.query.pageSize || 15)));

    if (commercial instanceof SplitCommercialRepository && typeof req.query.tab === 'string') {
      const tab = req.query.tab;
      if (!['restaurants','codes','pricing','payments'].includes(tab)) { res.status(400).json({ok:false,error:'Pestaña inválida.'}); return; }
      const cursor = typeof req.query.cursor === 'string' && req.query.cursor ? req.query.cursor : null;
      const auditCursor = typeof req.query.auditCursor === 'string' && req.query.auditCursor ? req.query.auditCursor : null;
      const size = Number.isFinite(pageSize) ? Math.trunc(pageSize) : 15;
      const data = await commercial.adminPage(tab as 'restaurants'|'codes'|'pricing'|'payments',size,cursor);
      const audit = tab === 'payments' && (page === 1 || auditCursor) ? await commercial.adminPage('audit',size,auditCursor) : null;
      const store = data.state.store;
      const commercialConfig = normalizeCommercialConfig(store.commercialConfig);
      const nowMs = Date.now();
      const restaurants = Object.values(store.restaurants).map(b=>toRestaurantBillingSummary(b,commercialConfig,nowMs));
      const licenseCodes = Object.values(store.licenseCodes).map(c=>toLicenseCodeSummary(c,nowMs));
      res.json({ok:true,serverTimeMs:nowMs,commercialConfig, cursorMode:true, nextCursor:data.next, nextAuditCursor:audit?.next ?? null,
        totals:null,pagination:{page,pageSize:size,totalRestaurants:0,totalCodes:0,totalPayments:0,totalAudits:0},
        restaurants:restaurants.filter(r=>!q||[r.restaurantId,r.name,r.ownerUid,r.ownerEmail||''].some(v=>v.toLowerCase().includes(q))),
        licenseCodes:licenseCodes.filter(c=>!q||[c.codePreview,c.targetRestaurantId,c.redeemedRestaurantId||'',c.notes].some(v=>v.toLowerCase().includes(q))),
        payments:store.payments.filter(p=>!q||[p.restaurantId,p.nequiReference,p.codePreview||''].some(v=>v.toLowerCase().includes(q))),
        auditLog:audit?.state.store.auditLog ?? [],
      }); return;
    }
    const { store } = await readCommercial({ overview: true });
    const commercialConfig = normalizeCommercialConfig(store.commercialConfig);
    const nowMs = Date.now();

    const allRestaurants = Object.values(store.restaurants)
      .map((b) => toRestaurantBillingSummary(b, commercialConfig, nowMs))
      .filter((r) =>
        !q
          ? true
          : r.restaurantId.toLowerCase().includes(q) ||
            r.name.toLowerCase().includes(q) ||
            r.ownerUid.toLowerCase().includes(q) || (r.ownerEmail || '').toLowerCase().includes(q)
      )
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);

    const allCodes = Object.values(store.licenseCodes)
      .map((c) => toLicenseCodeSummary(c, nowMs))
      .filter((c) =>
        !q
          ? true
          : c.codePreview.toLowerCase().includes(q) ||
            c.targetRestaurantId.toLowerCase().includes(q) ||
            (c.redeemedRestaurantId || '').toLowerCase().includes(q) ||
            c.notes.toLowerCase().includes(q)
      )
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    const allPayments = store.payments
      .filter((p) =>
        !q
          ? true
          : p.restaurantId.toLowerCase().includes(q) ||
            p.nequiReference.toLowerCase().includes(q) ||
            (p.codePreview || '').toLowerCase().includes(q)
      );

    const start = (page - 1) * pageSize;
    res.json({
      ok: true,
      serverTimeMs: nowMs,
      commercialConfig,
      totals: {
        restaurants: Object.keys(store.restaurants).length,
        proActive: allRestaurants.filter(
          (r) => !r.proRevoked && r.proExpiresAtMs !== null && r.proExpiresAtMs > nowMs
        ).length,
        adFreePermanent: allRestaurants.filter((r) => r.adFreePermanent).length,
        unusedCodes: Object.values(store.licenseCodes).filter((c) => c.status === 'unused').length,
        paymentsCount: store.payments.length,
      },
      pagination: {
        page,
        pageSize,
        totalRestaurants: allRestaurants.length,
        totalCodes: allCodes.length,
        totalPayments: allPayments.length,
        totalAudits: store.auditLog.length,
      },
      restaurants: allRestaurants.slice(start, start + pageSize),
      licenseCodes: allCodes.slice(start, start + pageSize),
      payments: allPayments.slice(start, start + pageSize),
      auditLog: store.auditLog.slice(start, start + pageSize),
    });
  }));

  routePost('/api/platform-admin/maintenance/expired-links', safe(async (req: Request,res: Response) => {
    if (!(await requirePlatformAdmin(req,res))) return;
    if (!(commercial instanceof SplitCommercialRepository)) {res.status(409).json({ok:false,error:'Disponible únicamente en V2.'});return;}
    if (req.body?.confirm !== 'ELIMINAR_VENCIDOS') {res.status(400).json({ok:false,error:'Confirmación requerida.'});return;}
    res.json({ok:true,deleted:await commercial.pruneExpiredLinks(Date.now())});
  }));
  routePost('/api/platform-admin/codes/generate', safe(async (req: Request, res: Response) => {
    const adminUser = await requirePlatformAdmin(req, res);
    if (!adminUser) return;

    const body = req.body as {
      planTier?: unknown;
      cycle?: unknown;
      durationDays?: unknown;
      grantAdFreePermanent?: unknown;
      maxDevices?: unknown;
      targetRestaurantId?: unknown;
      activationExpiryDays?: unknown;
      amountCop?: unknown;
      notes?: unknown;
      quantity?: unknown;
    };

    const planTier = body?.planTier === 'basic' ? 'basic' : body?.planTier === 'local_ad_free' ? 'local_ad_free' : 'pro';
    const cycle = (['monthly', 'quarterly', 'semiannual', 'annual', 'promo', 'permanent'].includes(
      String(body?.cycle)
    )
      ? String(body?.cycle)
      : planTier === 'local_ad_free'
      ? 'permanent'
      : 'monthly') as LicenseCycle;

    try {
      const created = await mutateCommercial({}, ({ store, legacy }, save) => {
        const batch = generateBatchLicenseCodes({
          store,
          actorUid: adminUser.uid,
          planTier,
          cycle,
          durationDays: typeof body?.durationDays === 'number' ? body.durationDays : undefined,
          grantAdFreePermanent: Boolean(body?.grantAdFreePermanent),
          maxDevices: typeof body?.maxDevices === 'number' ? body.maxDevices : undefined,
          targetRestaurantId:
            typeof body?.targetRestaurantId === 'string' ? body.targetRestaurantId : '*',
          activationExpiryDays:
            typeof body?.activationExpiryDays === 'number' ? body.activationExpiryDays : null,
          amountCop: typeof body?.amountCop === 'number' ? body.amountCop : undefined,
          notes: typeof body?.notes === 'string' ? body.notes : '',
          quantity: typeof body?.quantity === 'number' ? body.quantity : 1,
        });
        save();
        return batch;
      });
      res.json({ ok: true, created });
    } catch (err) {
      if (err instanceof CommercialUnavailable) throw err;
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'No se pudieron generar códigos.',
      });
    }
  }));

  routePost('/api/platform-admin/codes/revoke', safe(async (req: Request, res: Response) => {
    const adminUser = await requirePlatformAdmin(req, res);
    if (!adminUser) return;

    const body = req.body as { codeId?: unknown; reason?: unknown };
    const codeId = typeof body?.codeId === 'string' ? body.codeId.trim() : '';
    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 160) : 'Revocado por plataforma';
    if (!codeId) {
      res.status(400).json({ ok: false, error: 'ID de código requerido.' });
      return;
    }

    const out = await mutateCommercial({ codeId }, ({ store, legacy }, save) => {
      const rec = Object.hasOwn(store.licenseCodes, codeId) ? store.licenseCodes[codeId] : undefined;
      if (!rec) return { ok: false as const, error: 'Código no encontrado.' };
      if (rec.status === 'redeemed') {
        return { ok: false as const, error: 'El código ya fue canjeado; revoca la licencia del restaurante directamente.' };
      }
      rec.status = 'revoked';
      rec.revokedAtMs = Date.now();
      rec.revokedReason = reason;
      appendAudit(store, adminUser.uid, 'revoke_license_code', rec.id, `Revocó código ${rec.codePreview}: ${reason}`);
      save();
      return { ok: true as const, codeSummary: toLicenseCodeSummary(rec) };
    });

    if (!out.ok) {
      res.status(400).json({ ok: false, error: out.error });
      return;
    }
    res.json({ ok: true, codeSummary: out.codeSummary });
  }));

  routePost('/api/platform-admin/restaurants/lifecycle', safe(async (req: Request, res: Response) => {
    const adminUser = await requirePlatformAdmin(req, res);
    if (!adminUser) return;
    const body = req.body as { restaurantId?: unknown; action?: unknown; reason?: unknown };
    const restaurantId = typeof body?.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const action = typeof body?.action === 'string' ? body.action : '';
    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
    if (!ID_PATTERN.test(restaurantId) || restaurantId.startsWith('local_') ||
        !['revoke_access', 'delete', 'restore', 'reactivate'].includes(action)) {
      res.status(400).json({ ok: false, error: 'Datos de cliente o acción inválidos.' }); return;
    }
    const nowMs = Date.now();
    const currentState = await readCommercial({ restaurantId });
    const currentBilling = currentState.store.restaurants[restaurantId];
    if (!currentBilling) { res.status(404).json({ ok: false, error: 'No se encontró el cliente en el registro comercial.' }); return; }
    const ownerUid = currentBilling.ownerUid || (restaurantId.startsWith('acct_') ? restaurantId.slice(5) : '');
    if (!ID_PATTERN.test(ownerUid)) { res.status(400).json({ ok: false, error: 'No se pudo identificar de forma segura al propietario. No se realizaron cambios.' }); return; }
    const accountId = 'acct_' + ownerUid;
    const out = await mutateCommercial({ restaurantId, accountId }, ({ store }, save) => {
      const billing = store.restaurants[restaurantId];
      if (!billing) return { ok: false as const, error: 'No se encontró el cliente en el registro comercial.' };
      const target = action === 'restore' || action === 'reactivate' ? 'active' : action === 'delete' ? 'deleted' : 'revoked';
      const current = billing.accountStatus || 'active';
      if (target === 'active' && current === 'active') return { ok: false as const, error: 'El cliente ya está activo.' };
      if (target === 'revoked' && current !== 'active') return { ok: false as const, error: 'Solo se puede revocar un cliente activo.' };
      if (target === 'deleted' && current === 'deleted') return { ok: false as const, error: 'El cliente ya está eliminado.' };
      const account = getOrCreateRestaurantBilling(store, accountId, { ownerUid });
      const affected = new Set([restaurantId, accountId]);
      for (const id of affected) {
        const record = store.restaurants[id] || (id === restaurantId ? billing : account);
        record.accountStatus = target;
        record.accountStatusChangedAtMs = nowMs;
        record.accountStatusChangedByUid = adminUser.uid;
        record.accountStatusReason = reason || undefined;
        record.accountSession = undefined;
        record.revocationEpoch = Math.max(0, record.revocationEpoch || 0) + 1;
        for (const device of Object.values(record.devices || {})) {
          if (device.status === 'active') { device.status = 'revoked'; device.updatedAtMs = nowMs; }
        }
        record.updatedAtMs = nowMs;
      }
      appendAudit(store, adminUser.uid, 'account_' + target, restaurantId,
        target === 'deleted' ? 'Eliminó lógicamente el cliente; datos e historial conservados.' :
        target === 'revoked' ? 'Revocó el acceso del cliente y sus dispositivos.' :
        'Restauró el acceso del cliente; requiere iniciar sesión y vincular dispositivos nuevamente.');
      save();
      return { ok: true as const, accountStatus: target };
    });
    if (!out.ok) { res.status(400).json({ ok: false, error: out.error }); return; }
    res.json({ ok: true, accountStatus: out.accountStatus });
  }));

  routePost('/api/platform-admin/restaurants/license', safe(async (req: Request, res: Response) => {
    const adminUser = await requirePlatformAdmin(req, res);
    if (!adminUser) return;

    const body = req.body as {
      restaurantId?: unknown;
      restaurantName?: unknown;
      action?: unknown;
      days?: unknown;
      maxDevices?: unknown;
      reason?: unknown;
    };
    const restaurantId = typeof body?.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const restaurantName =
      typeof body?.restaurantName === 'string' ? body.restaurantName.trim().slice(0, 120) : '';
    const action = typeof body?.action === 'string' ? body.action : '';

    if (!ID_PATTERN.test(restaurantId) || restaurantId.startsWith('local_')) {
      res.status(400).json({ ok: false, error: 'ID de restaurante inválido.' });
      return;
    }

    const nowMs = Date.now();
    const out = await mutateCommercial({ restaurantId }, ({ store, legacy }, save) => {
      const billing = getOrCreateRestaurantBilling(store, restaurantId, {
        name: restaurantName || undefined,
      });

      if (action === 'extend_pro' || action === 'assign_trial') {
        const defaultDays = action === 'assign_trial' ? store.commercialConfig.defaultTrialDays : 30;
        const requestedDays = Number(body?.days ?? defaultDays);
        if (!Number.isFinite(requestedDays)) return { ok: false as const, error: 'Duración inválida.' };
        const days = Math.max(1, Math.min(3650, Math.round(requestedDays)));
        const base =
          !billing.proRevoked && billing.proExpiresAtMs !== null && billing.proExpiresAtMs > nowMs
            ? billing.proExpiresAtMs
            : nowMs;
        billing.proExpiresAtMs = base + days * DAY_MS;
        billing.proRevoked = false;
        if (action === 'assign_trial') billing.trialAssigned = true;
        appendAudit(
          store,
          adminUser.uid,
          action,
          restaurantId,
          `${action === 'assign_trial' ? 'Prueba gratuita' : 'Extensión Pro'} +${days} días`
        );
      } else if (action === 'grant_ad_free') {
        billing.adFreePermanent = true;
        billing.adFreePaymentRef = billing.adFreePaymentRef || 'ADMIN-GRANT';
        appendAudit(store, adminUser.uid, 'grant_ad_free', restaurantId, 'Otorgó eliminación permanente de anuncios');
      } else if (action === 'revoke_ad_free') {
        billing.adFreePermanent = false;
        billing.revocationEpoch += 1;
        appendAudit(store, adminUser.uid, 'revoke_ad_free', restaurantId, 'Revocó estado sin anuncios permanente');
      } else if (action === 'revoke_pro') {
        billing.proRevoked = true;
        billing.proExpiresAtMs = null;
        billing.revocationEpoch += 1;
        appendAudit(
          store,
          adminUser.uid,
          'revoke_pro',
          restaurantId,
          `Revocó Plan Pro (${typeof body?.reason === 'string' ? body.reason : 'sin motivo'})`
        );
      } else if (action === 'set_max_devices') {
        const requestedMax = Number(body?.maxDevices ?? 5);
        if (!Number.isFinite(requestedMax)) return { ok: false as const, error: 'Límite inválido.' };
        const maxDev = Math.max(1, Math.min(25, Math.round(requestedMax)));
        billing.maxDevicesOverride = maxDev;
        appendAudit(store, adminUser.uid, 'set_max_devices', restaurantId, `Fijó límite en ${maxDev} dispositivos`);
      } else {
        return { ok: false as const, error: 'Acción administrativa no reconocida.' };
      }

      billing.updatedAtMs = nowMs;
      save();
      return {
        ok: true as const,
        restaurant: toRestaurantBillingSummary(billing, store.commercialConfig, nowMs),
      };
    });

    if (!out.ok) {
      res.status(400).json({ ok: false, error: out.error });
      return;
    }
    res.json({ ok: true, restaurant: out.restaurant });
  }));

  routePost('/api/platform-admin/config', safe(async (req: Request, res: Response) => {
    const adminUser = await requirePlatformAdmin(req, res);
    if (!adminUser) return;

    const body = req.body as Partial<CommercialConfig>;
    const updated = await mutateCommercial({}, ({ store, legacy }, save) => {
      store.commercialConfig = normalizeCommercialConfig({
        ...store.commercialConfig,
        ...body,
        freePlan: {
          ...store.commercialConfig.freePlan,
          ...(body.freePlan || {}),
        },
        basicPlan: {
          ...store.commercialConfig.basicPlan,
          ...(body.basicPlan || {}),
        },
        localAdFreePlan: {
          ...store.commercialConfig.localAdFreePlan,
          ...(body.localAdFreePlan || {}),
        },
        proPlan: {
          ...store.commercialConfig.proPlan,
          ...(body.proPlan || {}),
        },
        updatedAtMs: Date.now(),
      });
      appendAudit(
        store,
        adminUser.uid,
        'update_commercial_config',
        'commercialConfig',
        `Actualizó tarifas: BásicoMes=${store.commercialConfig.basicPlan.monthlyPriceCop}, Local=${store.commercialConfig.localAdFreePlan.priceCop}, ProMes=${store.commercialConfig.proPlan.monthlyPriceCop}, MaxDisp=${store.commercialConfig.proPlan.maxDevices}`
      );
      save();
      return store.commercialConfig;
    });

    res.json({ ok: true, commercialConfig: updated });
  }));

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    const status=(error as {status?:number}|null)?.status;
    if(status===400||status===413||status===415){res.status(status).json({ok:false,error:status===413?'Solicitud demasiado grande.':'Solicitud inválida.'});return;}
    console.error('Error interno en API de Comandero.');
    res.status(503).json({ ok: false, error: 'Servicio temporalmente no disponible. Los datos locales se conservan.' });
  });

  return app;
}

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('PORT inválido');
  if (isProd && !process.env.LICENSE_SIGNING_PRIVATE_KEY?.trim()) {
    throw new Error('LICENSE_SIGNING_PRIVATE_KEY es obligatoria en producción');
  }
  if (isProd && (process.env.K_SERVICE || process.env.RENDER === 'true') && process.env.LICENSING_BACKEND !== 'firestore-v2') {
    throw new Error('El alojamiento efímero requiere LICENSING_BACKEND=firestore-v2.');
  }
  if (isProd && !fs.existsSync(path.resolve(import.meta.dirname, 'dist', 'index.html'))) {
    throw new Error('Compilación de producción ausente.');
  }
  if (isProd && process.env.RENDER === 'true' && process.env.COMMERCIAL_AUTH_MODE !== 'service-account') throw new Error('Render requiere identidad comercial dedicada.');
  if (isProd && process.env.RENDER === 'true') {
    const cfg=loadFirebaseAppletConfig();
    if (cfg.projectId !== 'comandero-ce9eb' || cfg.firestoreDatabaseId !== '(default)') throw new Error('Destino de producción no autorizado.');
  }
  const app = createServerApp();
  app.get('/healthz', (_req,res) => res.status(200).json({ok:true}));
  // Unknown API routes must never return the SPA HTML.
  app.use('/api', (_req, res) => res.status(404).json({ ok: false, error: 'Ruta no encontrada.' }));

  if (isProd && !getPersistentEntitlementSecret()) {
    console.warn(
      'Advertencia de seguridad: PAYMENT_ENTITLEMENT_SECRET no está configurado o es menor a 32 caracteres.'
    );
  }

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Comandero server listening on port ${PORT}`);
  });
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.dirname, 'server.ts');

if (isEntrypoint) {
  startServer().catch((error: unknown) => {
    console.error('Error iniciando el servidor de Comandero:', error instanceof Error ? error.message : 'Error desconocido');
    process.exit(1);
  });
}
