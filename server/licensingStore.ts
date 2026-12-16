import type { UserSession } from './sessionPolicy.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_COMMERCIAL_CONFIG,
  normalizeCommercialConfig,
  resolveCycleAmountCop,
  resolveCycleDurationDays,
} from '../src/config/pricingConfig.ts';
import type {
  CommercialConfig,
  CommercialPlanTier,
  DeviceLinkRecord,
  DeviceSession,
  LicenseCodeStatus,
  LicenseCycle,
  PlatformAuditLogEntry,
  PlatformLicenseCodeSummary,
  PlatformPaymentRecord,
  PlatformRestaurantBillingSummary,
  SignedEntitlementPayload,
  UserRole,
} from '../src/types/models.ts';

const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface StoredSigningKeyPair {
  keyId: string;
  privatePem: string;
  publicJwk: JsonWebKey;
  createdAtMs: number;
}

export interface StoredLicenseCode {
  id: string;
  codeHash: string;
  codePreview: string;
  planTier: 'basic' | 'local_ad_free' | 'pro';
  cycle: LicenseCycle;
  durationDays: number | null;
  grantAdFreePermanent: boolean;
  maxDevices: number;
  targetRestaurantId: string; // '*' or specific restaurantId
  status: LicenseCodeStatus;
  amountCop: number;
  notes: string;
  activationExpiresAtMs: number | null;
  createdByUid: string;
  createdAtMs: number;
  redeemedByUid?: string;
  redeemedRestaurantId?: string;
  redeemedAtMs?: number;
  revokedAtMs?: number;
  revokedReason?: string;
}

export interface StoredDeviceLinkCode {
  linkCode: string;
  restaurantId: string;
  restaurantName: string;
  role: UserRole;
  inviteCode?: string;
  createdByUid: string;
  createdAtMs: number;
  expiresAtMs: number;
  usedAtMs?: number;
  usedByUid?: string;
  usedDeviceId?: string;
}

export interface StoredRestaurantBilling {
  restaurantId: string;
  name: string;
  ownerUid: string;
  ownerEmail?: string;
  adFreePermanent: boolean;
  adFreePaymentRef?: string;
  proExpiresAtMs: number | null;
  basicExpiresAtMs?: number | null;
  proRevoked: boolean;
  revocationEpoch: number;
  maxDevicesOverride: number | null;
  devices: Record<string, DeviceSession>;
  accountSession?: UserSession;
  trialAssigned: boolean;
  legacyMigrated: boolean;
  accountStatus: 'active' | 'revoked' | 'deleted';
  accountStatusChangedAtMs?: number;
  accountStatusChangedByUid?: string;
  accountStatusReason?: string;
  updatedAtMs: number;
}

export interface LicensingStoreData {
  version: number;
  commercialConfig: CommercialConfig;
  restaurants: Record<string, StoredRestaurantBilling>;
  licenseCodes: Record<string, StoredLicenseCode>;
  deviceLinkCodes: Record<string, StoredDeviceLinkCode>;
  payments: PlatformPaymentRecord[];
  auditLog: PlatformAuditLogEntry[];
}

export interface LegacyEntitlementRecord {
  restaurantId: string;
  verifiedByUid: string;
  nequiReference: string;
  amountCop: number;
  currency: string;
  issuedAtMs: number;
  tokenDigest: string;
}

const storeMutexMap = new Map<string, Promise<unknown>>();

export async function withStoreLock<T>(lockKey: string, fn: () => Promise<T> | T): Promise<T> {
  const prev = storeMutexMap.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  storeMutexMap.set(lockKey, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (storeMutexMap.get(lockKey) === chained) {
      storeMutexMap.delete(lockKey);
    }
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function normalizeCodeInput(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, '');
}

export function storeBasicDurationDays(cfg: CommercialConfig): number {
  return Math.max(1, Math.min(366, Math.round(cfg.basicPlan.monthlyDurationDays || 30)));
}

function generateCsprngCode(prefix: string, groups = 3, groupLen = 4): string {
  const totalChars = groups * groupLen;
  const bytes = crypto.randomBytes(totalChars * 2);
  let chars = '';
  let idx = 0;
  while (chars.length < totalChars && idx < bytes.length) {
    const b = bytes[idx++];
    // Rejection sampling avoids modulo bias (256 % 32 == 0 anyway, so uniform!)
    chars += CODE_ALPHABET[b % CODE_ALPHABET.length];
  }
  const chunks: string[] = [];
  for (let i = 0; i < totalChars; i += groupLen) {
    chunks.push(chars.slice(i, i + groupLen));
  }
  return `${prefix}-${chunks.join('-')}`;
}

export function maskCodePreview(code: string): string {
  const clean = normalizeCodeInput(code);
  if (clean.length <= 10) return `${clean.slice(0, 4)}••••`;
  return `${clean.slice(0, 8)}••••${clean.slice(-4)}`;
}

export function loadOrGenerateSigningKeys(
  keyStorePath: string,
  envPrivateKeyPem?: string
): StoredSigningKeyPair {
  const trimmedPem = (envPrivateKeyPem || '').replace(/\\n/g, '\n').trim();
  if (trimmedPem) {
    const privKey = crypto.createPrivateKey(trimmedPem);
    const pubJwk = crypto.createPublicKey(privKey).export({ format: 'jwk' }) as JsonWebKey;
    const keyId = sha256Hex(JSON.stringify(pubJwk)).slice(0, 12);
    return {
      keyId,
      privatePem: trimmedPem,
      publicJwk: pubJwk,
      createdAtMs: Date.now(),
    };
  }

  try {
    if (fs.existsSync(keyStorePath)) {
      const parsed = JSON.parse(fs.readFileSync(keyStorePath, 'utf8')) as StoredSigningKeyPair;
      if (parsed && parsed.privatePem && parsed.publicJwk && parsed.keyId) {
        return parsed;
      }
      throw new Error('Formato de claves inválido');
    }
  } catch {
    throw new Error('Archivo de claves de firma ilegible; restaure la copia de seguridad.');
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicJwk = publicKey.export({ format: 'jwk' }) as JsonWebKey;
  const keyId = sha256Hex(JSON.stringify(publicJwk)).slice(0, 12);
  const record: StoredSigningKeyPair = {
    keyId,
    privatePem,
    publicJwk,
    createdAtMs: Date.now(),
  };

  fs.mkdirSync(path.dirname(keyStorePath), { recursive: true });
  const tmpPath = `${keyStorePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(record, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, keyStorePath);
  return record;
}

export function signEntitlementPayload(
  payload: SignedEntitlementPayload,
  signingKeys: StoredSigningKeyPair
): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.sign('sha256', Buffer.from(payloadB64, 'utf8'), {
    key: signingKeys.privatePem,
    dsaEncoding: 'ieee-p1363',
  });
  return `${payloadB64}.${sig.toString('base64url')}`;
}

function emptyStore(): LicensingStoreData {
  return {
    version: 1,
    commercialConfig: normalizeCommercialConfig({ ...DEFAULT_COMMERCIAL_CONFIG, updatedAtMs: Date.now() }),
    restaurants: Object.create(null),
    licenseCodes: Object.create(null),
    deviceLinkCodes: Object.create(null),
    payments: [],
    auditLog: [],
  };
}

export function readLicensingStore(storePath: string): LicensingStoreData {
  try {
    if (!fs.existsSync(storePath)) return emptyStore();
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LicensingStoreData>;
    const cleanRest: Record<string, StoredRestaurantBilling> = Object.create(null);
    if (parsed.restaurants && typeof parsed.restaurants === 'object') {
      for (const [k, v] of Object.entries(parsed.restaurants)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (ID_PATTERN.test(k) && v && typeof v === 'object') {
          cleanRest[k] = {
            restaurantId: k,
            name: String(v.name || k),
            ownerUid: String(v.ownerUid || ''),
            ownerEmail: typeof v.ownerEmail === 'string' && v.ownerEmail.length <= 254 ? v.ownerEmail.trim().toLowerCase() : undefined,
            adFreePermanent: Boolean(v.adFreePermanent),
            adFreePaymentRef: v.adFreePaymentRef ? String(v.adFreePaymentRef) : undefined,
            proExpiresAtMs: typeof v.proExpiresAtMs === 'number' ? v.proExpiresAtMs : null,
            basicExpiresAtMs: typeof v.basicExpiresAtMs === 'number' ? v.basicExpiresAtMs : null,
            proRevoked: Boolean(v.proRevoked),
            revocationEpoch: Math.max(0, Number(v.revocationEpoch || 0)),
            maxDevicesOverride:
              typeof v.maxDevicesOverride === 'number' ? v.maxDevicesOverride : null,
            devices: v.devices && typeof v.devices === 'object' ? v.devices : Object.create(null),
            accountSession: v.accountSession,
            trialAssigned: Boolean(v.trialAssigned),
            legacyMigrated: Boolean(v.legacyMigrated),
            accountStatus: v.accountStatus === 'revoked' || v.accountStatus === 'deleted' ? v.accountStatus : 'active',
            accountStatusChangedAtMs: typeof v.accountStatusChangedAtMs === 'number' ? v.accountStatusChangedAtMs : undefined,
            accountStatusChangedByUid: typeof v.accountStatusChangedByUid === 'string' ? v.accountStatusChangedByUid : undefined,
            accountStatusReason: typeof v.accountStatusReason === 'string' ? v.accountStatusReason.slice(0, 300) : undefined,
            updatedAtMs: Number(v.updatedAtMs || Date.now()),
          };
        }
      }
    }

    const cleanCodes: Record<string, StoredLicenseCode> = Object.create(null);
    if (parsed.licenseCodes && typeof parsed.licenseCodes === 'object') {
      for (const [k, v] of Object.entries(parsed.licenseCodes)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (v && typeof v === 'object' && v.codeHash) {
          cleanCodes[k] = v;
        }
      }
    }

    const cleanLinks: Record<string, StoredDeviceLinkCode> = Object.create(null);
    if (parsed.deviceLinkCodes && typeof parsed.deviceLinkCodes === 'object') {
      for (const [k, v] of Object.entries(parsed.deviceLinkCodes)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (v && typeof v === 'object' && v.linkCode) {
          cleanLinks[k] = v;
        }
      }
    }

    return {
      version: 1,
      commercialConfig: normalizeCommercialConfig(parsed.commercialConfig),
      restaurants: cleanRest,
      licenseCodes: cleanCodes,
      deviceLinkCodes: cleanLinks,
      payments: Array.isArray(parsed.payments) ? parsed.payments : [],
      auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog : [],
    };
  } catch {
    throw new Error('Almacén comercial ilegible; restaure la copia de seguridad antes de continuar.');
  }
}

export function writeLicensingStore(storePath: string, data: LicensingStoreData): void {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const tmpPath = `${storePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, storePath);
}

export function appendAudit(
  store: LicensingStoreData,
  actorUid: string,
  action: string,
  targetId: string,
  summary: string
): void {
  store.auditLog.unshift({
    id: `aud_${crypto.randomBytes(6).toString('hex')}`,
    actorUid,
    action,
    targetId,
    summary: summary.slice(0, 300),
    createdAtMs: Date.now(),
  });
  if (store.auditLog.length > 1000) {
    store.auditLog = store.auditLog.slice(0, 1000);
  }
}

export function getOrCreateRestaurantBilling(
  store: LicensingStoreData,
  restaurantId: string,
  meta?: { name?: string; ownerUid?: string; ownerEmail?: string }
): StoredRestaurantBilling {
  const existing = Object.hasOwn(store.restaurants, restaurantId)
    ? store.restaurants[restaurantId]
    : undefined;
  if (existing) {
    if (meta?.name && meta.name.trim()) existing.name = meta.name.trim().slice(0, 120);
    if (meta?.ownerUid && !existing.ownerUid) existing.ownerUid = meta.ownerUid;
    if (meta?.ownerEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(meta.ownerEmail)) existing.ownerEmail = meta.ownerEmail.trim().toLowerCase().slice(0, 254);
    return existing;
  }
  const created: StoredRestaurantBilling = {
    restaurantId,
    name: (meta?.name || restaurantId).slice(0, 120),
    ownerUid: meta?.ownerUid || '',
    ownerEmail: meta?.ownerEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(meta.ownerEmail) ? meta.ownerEmail.trim().toLowerCase().slice(0, 254) : undefined,
    adFreePermanent: false,
    proExpiresAtMs: null,
    basicExpiresAtMs: null,
    proRevoked: false,
    revocationEpoch: 0,
    maxDevicesOverride: null,
    devices: Object.create(null),
    trialAssigned: false,
    legacyMigrated: false,
    accountStatus: 'active',
    updatedAtMs: Date.now(),
  };
  store.restaurants[restaurantId] = created;
  return created;
}

export function computeRestaurantMaxDevices(
  billing: StoredRestaurantBilling,
  cfg: CommercialConfig,
  nowMs = Date.now()
): number {
  const graceMs = cfg.gracePeriodHours * HOUR_MS;
  const proActive =
    !billing.proRevoked &&
    billing.proExpiresAtMs !== null &&
    nowMs <= billing.proExpiresAtMs + graceMs;
  const basicActive = typeof billing.basicExpiresAtMs === 'number' && nowMs <= billing.basicExpiresAtMs + graceMs;
  if (!proActive) {
    return basicActive ? 1 : cfg.freePlan.maxDevices || 1;
  }
  return Math.max(1,Math.min(5,billing.maxDevicesOverride ?? cfg.proPlan.maxDevices ?? 5));
}

export function buildEntitlementPayloadForRestaurant(
  billing: StoredRestaurantBilling,
  cfg: CommercialConfig,
  signingKeys: StoredSigningKeyPair,
  nowMs = Date.now()
): SignedEntitlementPayload {
  const graceMs = cfg.gracePeriodHours * HOUR_MS;
  const offlineCheckMaxMs = cfg.offlineCheckMaxHours * HOUR_MS;
  const proWithinGrace =
    !billing.proRevoked &&
    billing.proExpiresAtMs !== null &&
    nowMs <= billing.proExpiresAtMs + graceMs;
  const proActive = !billing.proRevoked && billing.proExpiresAtMs !== null && proWithinGrace;
  const basicActive = typeof billing.basicExpiresAtMs === 'number' && nowMs <= billing.basicExpiresAtMs + graceMs;
  const maxDevices = computeRestaurantMaxDevices(billing, cfg, nowMs);
  const planTier: CommercialPlanTier = proActive
    ? 'pro'
    : billing.adFreePermanent
    ? 'local_ad_free'
    : basicActive
    ? 'basic'
    : 'free';

  return {
    version: 1,
    jti: `ent_${crypto.randomBytes(8).toString('hex')}`,
    keyId: signingKeys.keyId,
    restaurantId: billing.restaurantId,
    planTier,
    adFreePermanent: billing.adFreePermanent,
    proActive,
    proExpiresAtMs: billing.proRevoked ? null : billing.proExpiresAtMs,
    basicExpiresAtMs: billing.basicExpiresAtMs ?? null,
    maxDevices,
    gracePeriodMs: graceMs,
    offlineCheckMaxMs,
    issuedAtMs: nowMs,
    lastValidatedAtMs: nowMs,
    revocationEpoch: billing.revocationEpoch,
  };
}

export function listActiveDevices(billing: StoredRestaurantBilling): DeviceSession[] {
  return Object.values(billing.devices)
    .filter((d) => d && d.status === 'active')
    .sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs);
}

export function toRestaurantBillingSummary(
  billing: StoredRestaurantBilling,
  cfg: CommercialConfig,
  nowMs = Date.now()
): PlatformRestaurantBillingSummary {
  const devicesList = Object.values(billing.devices).sort(
    (a, b) => b.lastSeenAtMs - a.lastSeenAtMs
  );
  const graceMs = cfg.gracePeriodHours * HOUR_MS;
  const proActive =
    !billing.proRevoked &&
    billing.proExpiresAtMs !== null &&
    nowMs <= billing.proExpiresAtMs + graceMs;
  const basicActive = typeof billing.basicExpiresAtMs === 'number' && nowMs <= billing.basicExpiresAtMs + graceMs;
  const effectiveTier: CommercialPlanTier = proActive
    ? 'pro'
    : billing.adFreePermanent
    ? 'local_ad_free'
    : basicActive
    ? 'basic'
    : 'free';

  return {
    restaurantId: billing.restaurantId,
    name: billing.name,
    ownerUid: billing.ownerUid,
    ownerEmail: billing.ownerEmail,
    effectiveTier,
    adFreePermanent: billing.adFreePermanent,
    adFreePaymentRef: billing.adFreePaymentRef,
    proExpiresAtMs: billing.proRevoked ? null : billing.proExpiresAtMs,
    basicExpiresAtMs: billing.basicExpiresAtMs ?? null,
    proRevoked: billing.proRevoked,
    revocationEpoch: billing.revocationEpoch,
    maxDevices: computeRestaurantMaxDevices(billing, cfg, nowMs),
    activeDeviceCount: devicesList.filter((d) => d.status === 'active').length,
    devices: devicesList,
    trialAssigned: billing.trialAssigned,
    legacyMigrated: billing.legacyMigrated,
    accountStatus: billing.accountStatus || 'active',
    accountStatusChangedAtMs: billing.accountStatusChangedAtMs,
    accountStatusReason: billing.accountStatusReason,
    updatedAtMs: billing.updatedAtMs,
  };
}

export function toLicenseCodeSummary(
  rec: StoredLicenseCode,
  nowMs = Date.now()
): PlatformLicenseCodeSummary {
  const effectiveStatus: LicenseCodeStatus =
    rec.status === 'unused' &&
    rec.activationExpiresAtMs !== null &&
    nowMs > rec.activationExpiresAtMs
      ? 'expired'
      : rec.status;
  return {
    id: rec.id,
    codePreview: rec.codePreview,
    planTier: rec.planTier,
    cycle: rec.cycle,
    durationDays: rec.durationDays,
    grantAdFreePermanent: rec.grantAdFreePermanent,
    maxDevices: rec.maxDevices,
    targetRestaurantId: rec.targetRestaurantId,
    status: effectiveStatus,
    amountCop: rec.amountCop,
    notes: rec.notes,
    activationExpiresAtMs: rec.activationExpiresAtMs,
    createdByUid: rec.createdByUid,
    createdAtMs: rec.createdAtMs,
    redeemedByUid: rec.redeemedByUid,
    redeemedRestaurantId: rec.redeemedRestaurantId,
    redeemedAtMs: rec.redeemedAtMs,
    revokedAtMs: rec.revokedAtMs,
    revokedReason: rec.revokedReason,
  };
}

export function generateBatchLicenseCodes(params: {
  store: LicensingStoreData;
  actorUid: string;
  planTier: 'basic' | 'local_ad_free' | 'pro';
  cycle: LicenseCycle;
  durationDays?: number | null;
  grantAdFreePermanent?: boolean;
  maxDevices?: number;
  targetRestaurantId?: string;
  activationExpiryDays?: number | null;
  amountCop?: number;
  notes?: string;
  quantity?: number;
}): Array<{ summary: PlatformLicenseCodeSummary; rawCode: string }> {
  const { store, actorUid } = params;
  const qty = Math.max(1, Math.min(20, Math.round(params.quantity ?? 1)));
  const cleanTarget =
    params.targetRestaurantId && params.targetRestaurantId.trim() !== '*'
      ? params.targetRestaurantId.trim()
      : '*';
  if (cleanTarget !== '*' && !ID_PATTERN.test(cleanTarget)) {
    throw new Error('ID de restaurante destino inválido.');
  }

  const cycle = params.planTier === 'local_ad_free' ? 'permanent' : params.planTier === 'basic' ? 'monthly' : params.cycle;
  const defaultDays = params.planTier === 'basic'
    ? Math.max(1, Math.min(366, Math.round(store.commercialConfig.basicPlan.monthlyDurationDays || 30)))
    : resolveCycleDurationDays(cycle, store.commercialConfig);
  const durationDays =
    params.planTier === 'local_ad_free'
      ? null
      : params.planTier === 'basic'
      ? defaultDays
      : typeof params.durationDays === 'number'
      ? Math.max(1, Math.min(3650, Math.round(params.durationDays)))
      : defaultDays;

  const grantAdFreePermanent =
    params.planTier === 'local_ad_free' || (params.planTier !== 'basic' && Boolean(params.grantAdFreePermanent));
  const maxDevices =
    params.planTier !== 'pro'
      ? 1
      : Math.max(
          1,
          Math.min(25, Math.round(params.maxDevices ?? store.commercialConfig.proPlan.maxDevices))
        );
  const amountCop =
    typeof params.amountCop === 'number' && params.amountCop >= 0
      ? Math.round(params.amountCop)
      : resolveCycleAmountCop(params.planTier, cycle, store.commercialConfig);

  const now = Date.now();
  const activationExpiresAtMs =
    typeof params.activationExpiryDays === 'number' && params.activationExpiryDays > 0
      ? now + Math.min(365, Math.round(params.activationExpiryDays)) * DAY_MS
      : null;

  const prefix = params.planTier === 'local_ad_free' ? 'CMD-LOC' : params.planTier === 'basic' ? 'CMD-BAS' : 'CMD-PRO';
  const created: Array<{ summary: PlatformLicenseCodeSummary; rawCode: string }> = [];

  for (let i = 0; i < qty; i += 1) {
    const rawCode = generateCsprngCode(prefix, 3, 4);
    const id = `lic_${crypto.randomBytes(6).toString('hex')}`;
    const record: StoredLicenseCode = {
      id,
      codeHash: sha256Hex(rawCode),
      codePreview: maskCodePreview(rawCode),
      planTier: params.planTier,
      cycle,
      durationDays,
      grantAdFreePermanent,
      maxDevices,
      targetRestaurantId: cleanTarget,
      status: 'unused',
      amountCop,
      notes: (params.notes || '').trim().slice(0, 200),
      activationExpiresAtMs,
      createdByUid: actorUid,
      createdAtMs: now,
    };
    store.licenseCodes[id] = record;
    created.push({
      rawCode,
      summary: toLicenseCodeSummary(record, now),
    });
  }

  appendAudit(
    store,
    actorUid,
    'generate_license_codes',
    cleanTarget,
    `Generó ${qty} código(s) ${params.planTier} (${cycle}, ${durationDays ?? 'permanente'} días) para ${cleanTarget}`
  );

  return created;
}

export function redeemLicenseCodeInStore(params: {
  store: LicensingStoreData;
  signingKeys: StoredSigningKeyPair;
  rawCode: string;
  restaurantId: string;
  restaurantName?: string;
  actorUid: string;
  nequiReference?: string;
  nowMs?: number;
}): {
  token: string;
  payload: SignedEntitlementPayload;
  codeSummary: PlatformLicenseCodeSummary;
} {
  const now = params.nowMs ?? Date.now();
  const normalized = normalizeCodeInput(params.rawCode);
  const inputHash = sha256Hex(normalized);
  const inputHashBuf = Buffer.from(inputHash, 'hex');

  const matched = Object.values(params.store.licenseCodes).find((rec) => {
    const recBuf = Buffer.from(rec.codeHash, 'hex');
    return recBuf.length === inputHashBuf.length && crypto.timingSafeEqual(recBuf, inputHashBuf);
  });

  if (!matched) {
    throw new Error('El código de licencia no existe o es inválido.');
  }
  if (matched.status === 'revoked') {
    throw new Error('Este código de licencia fue revocado y ya no puede utilizarse.');
  }
  if (matched.status === 'redeemed') {
    throw new Error('Este código de licencia ya fue canjeado anteriormente (un solo uso).');
  }
  if (matched.activationExpiresAtMs !== null && now > matched.activationExpiresAtMs) {
    matched.status = 'expired';
    throw new Error('Este código de licencia venció antes de ser activado.');
  }
  if (matched.targetRestaurantId !== '*' && matched.targetRestaurantId !== params.restaurantId) {
    throw new Error('Este código pertenece exclusivamente a otro restaurante.');
  }

  const billing = getOrCreateRestaurantBilling(params.store, params.restaurantId, {
    name: params.restaurantName,
  });

  if (matched.grantAdFreePermanent || matched.planTier === 'local_ad_free') {
    billing.adFreePermanent = true;
    billing.adFreePaymentRef = (params.nequiReference || matched.codePreview).slice(0, 64);
  }

  if (matched.planTier === 'basic') {
    const durationDays = Math.max(1, matched.durationDays || storeBasicDurationDays(params.store.commercialConfig));
    const currentBase = typeof billing.basicExpiresAtMs === 'number' && billing.basicExpiresAtMs > now
      ? billing.basicExpiresAtMs
      : now;
    billing.basicExpiresAtMs = currentBase + durationDays * DAY_MS;
  }

  if (matched.planTier === 'pro') {
    const durationDays = Math.max(1, matched.durationDays || 30);
    const currentBase =
      !billing.proRevoked && billing.proExpiresAtMs !== null && billing.proExpiresAtMs > now
        ? billing.proExpiresAtMs
        : now;
    billing.proExpiresAtMs = currentBase + durationDays * DAY_MS;
    billing.proRevoked = false;
    billing.maxDevicesOverride = matched.maxDevices;
  }

  billing.updatedAtMs = now;

  matched.status = 'redeemed';
  matched.redeemedByUid = params.actorUid;
  matched.redeemedRestaurantId = params.restaurantId;
  matched.redeemedAtMs = now;

  params.store.payments.unshift({
    id: `pay_${crypto.randomBytes(6).toString('hex')}`,
    restaurantId: params.restaurantId,
    planTier: matched.planTier,
    cycle: matched.cycle,
    amountCop: matched.amountCop,
    currency: 'COP',
    nequiReference: (params.nequiReference || 'NEQUI-MANUAL').slice(0, 64),
    codeId: matched.id,
    codePreview: matched.codePreview,
    verifiedByUid: params.actorUid,
    createdAtMs: now,
  });

  appendAudit(
    params.store,
    params.actorUid,
    'redeem_license_code',
    params.restaurantId,
    `Canjeó código ${matched.codePreview} (${matched.planTier}/${matched.cycle})`
  );

  const payload = buildEntitlementPayloadForRestaurant(
    billing,
    params.store.commercialConfig,
    params.signingKeys,
    now
  );
  const token = signEntitlementPayload(payload, params.signingKeys);
  return {
    token,
    payload,
    codeSummary: toLicenseCodeSummary(matched, now),
  };
}

export function createDeviceLinkInStore(params: {
  store: LicensingStoreData;
  restaurantId: string;
  restaurantName: string;
  role: UserRole;
  inviteCode?: string;
  createdByUid: string;
  ttlMinutes?: number;
}): DeviceLinkRecord {
  const now = Date.now();
  const ttlMs = Math.max(5, Math.min(120, params.ttlMinutes ?? 15)) * 60 * 1000;
  const linkCode = generateCsprngCode('LNK', 2, 4);
  const expiresAtMs = now + ttlMs;
  const rec: StoredDeviceLinkCode = {
    linkCode,
    restaurantId: params.restaurantId,
    restaurantName: params.restaurantName.slice(0, 120),
    role: params.role,
    inviteCode: params.inviteCode,
    createdByUid: params.createdByUid,
    createdAtMs: now,
    expiresAtMs,
  };
  params.store.deviceLinkCodes[linkCode] = rec;

  // Prune old unused expired device links
  for (const [key, item] of Object.entries(params.store.deviceLinkCodes)) {
    if (item.expiresAtMs + 24 * HOUR_MS < now) {
      delete params.store.deviceLinkCodes[key];
    }
  }

  const qrPayload = JSON.stringify({
    v: 1,
    type: 'comandero_device_link',
    restaurantId: params.restaurantId,
    linkCode,
    ...(params.inviteCode ? { inviteCode: params.inviteCode } : {}),
  });

  return {
    linkCode,
    restaurantId: params.restaurantId,
    restaurantName: rec.restaurantName,
    role: params.role,
    inviteCode: params.inviteCode,
    expiresAtMs,
    createdAtMs: now,
    qrPayload,
  };
}
