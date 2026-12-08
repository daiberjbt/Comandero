import {
  DEFAULT_COMMERCIAL_CONFIG,
  normalizeCommercialConfig,
} from '../config/pricingConfig';
import { getMeta, setMeta } from '../db/indexedDb';
import type {
  CommercialConfig,
  DeviceLinkRecord,
  DeviceSession,
  EffectiveEntitlementState,
  UserRole,
} from '../types/models';
import {
  buildDefaultFreeEntitlementState,
  computeNextMonotonicTimestamp,
  evaluateVerifiedEntitlement,
  verifyEntitlementSignature,
} from '../utils/licenseCrypto';

const PUBLIC_CONFIG_META_KEY = 'licensing::publicConfig';
const SIGNED_TOKEN_PREFIX = 'licensing::signedToken::';
const MONOTONIC_CLOCK_PREFIX = 'licensing::monotonicMs::';
const REVOCATION_EPOCH_PREFIX = 'licensing::revocationEpoch::';

export interface SigningPublicKeyInfo {
  keyId: string;
  publicJwk: JsonWebKey;
}

export interface NequiPublicInfo {
  configured: boolean;
  llave: string;
  titular: string;
  qrImageUrl: string;
  removeAdsAmountCop: number;
  minSupportAmountCop: number;
  currency: string;
}

export interface CachedLicensingPublicData {
  commercialConfig: CommercialConfig;
  signingPublicKey: SigningPublicKeyInfo | null;
  nequi: NequiPublicInfo | null;
  cachedAtMs: number;
}

export class DeviceLimitReachedError extends Error {
  activeCount: number;
  maxDevices: number;
  constructor(message: string, activeCount: number, maxDevices: number) {
    super(message);
    this.name = 'DeviceLimitReachedError';
    this.activeCount = activeCount;
    this.maxDevices = maxDevices;
  }
}

export async function getCachedPublicConfig(): Promise<CachedLicensingPublicData> {
  const cached = await getMeta<CachedLicensingPublicData | null>(PUBLIC_CONFIG_META_KEY, null);
  if (cached && cached.commercialConfig) {
    return {
      ...cached,
      commercialConfig: normalizeCommercialConfig(cached.commercialConfig),
    };
  }
  return {
    commercialConfig: DEFAULT_COMMERCIAL_CONFIG,
    signingPublicKey: null,
    nequi: null,
    cachedAtMs: 0,
  };
}

let publicConfigRequest: Promise<CachedLicensingPublicData> | null = null;
export async function fetchAndCachePublicConfig(force = false): Promise<CachedLicensingPublicData> {
  const cached = await getCachedPublicConfig();
  const age = Date.now() - cached.cachedAtMs;
  if (!force && cached.nequi && cached.signingPublicKey && age >= 0 && age < 5 * 60 * 1000) return cached;
  if (publicConfigRequest) return publicConfigRequest;
  publicConfigRequest = requestPublicConfig(cached);
  try { return await publicConfigRequest; } finally { publicConfigRequest = null; }
}
async function requestPublicConfig(cached: CachedLicensingPublicData): Promise<CachedLicensingPublicData> {
  try {
    const res = await fetch('/api/licensing/public-config', { cache: 'no-store' });
    if (!res.ok) return cached;
    const data = (await res.json()) as {
      commercialConfig?: CommercialConfig;
      signingPublicKey?: SigningPublicKeyInfo;
      nequi?: NequiPublicInfo;
    };
    const next: CachedLicensingPublicData = {
      commercialConfig: normalizeCommercialConfig(data.commercialConfig),
      signingPublicKey: data.signingPublicKey ?? cached.signingPublicKey,
      nequi: data.nequi ?? cached.nequi,
      cachedAtMs: Date.now(),
    };
    await setMeta(PUBLIC_CONFIG_META_KEY, next);
    return next;
  } catch {
    return cached;
  }
}

export async function evaluateOfflineEntitlementForRestaurant(
  restaurantId: string,
  commercialConfig?: CommercialConfig
): Promise<EffectiveEntitlementState> {
  if (!restaurantId || restaurantId.startsWith('local_')) {
    return buildDefaultFreeEntitlementState();
  }

  const cachedPub = await getCachedPublicConfig();
  const cfg = commercialConfig || cachedPub.commercialConfig;
  const token = await getMeta<string>(`${SIGNED_TOKEN_PREFIX}${restaurantId}`, '');
  const monotonicMs = await getMeta<number>(`${MONOTONIC_CLOCK_PREFIX}${restaurantId}`, 0);
  const minEpoch = await getMeta<number>(`${REVOCATION_EPOCH_PREFIX}${restaurantId}`, 0);

  if (!token || !cachedPub.signingPublicKey?.publicJwk) {
    return buildDefaultFreeEntitlementState();
  }

  const verifiedPayload = await verifyEntitlementSignature(
    token,
    cachedPub.signingPublicKey.publicJwk
  );

  const nowMs = Date.now();
  const evaluated = evaluateVerifiedEntitlement({
    payload: verifiedPayload,
    expectedRestaurantId: restaurantId,
    nowMs,
    lastVerifiedMonotonicMs: monotonicMs,
    expirationWarningDays: cfg.expirationWarningDays,
    minRevocationEpoch: minEpoch,
  });

  // Advance monotonic clock ONLY when clock hasn't been rolled back
  if (verifiedPayload && !evaluated.clockTampered) {
    const nextMono = computeNextMonotonicTimestamp(monotonicMs, nowMs, verifiedPayload.issuedAtMs);
    if (nextMono > monotonicMs) {
      await setMeta(`${MONOTONIC_CLOCK_PREFIX}${restaurantId}`, nextMono);
    }
  }

  return evaluated;
}

async function persistServerEntitlementBundle(params: {
  restaurantId: string;
  token: string;
  signingPublicKey?: SigningPublicKeyInfo;
  commercialConfig?: CommercialConfig;
  serverTimeMs?: number;
  revocationEpoch?: number;
}): Promise<EffectiveEntitlementState> {
  const { restaurantId, token, signingPublicKey, commercialConfig, serverTimeMs, revocationEpoch } =
    params;

  const existingPub = await getCachedPublicConfig();
  const mergedCfg = commercialConfig
    ? normalizeCommercialConfig(commercialConfig)
    : existingPub.commercialConfig;
  const nextPub: CachedLicensingPublicData = {
    commercialConfig: mergedCfg,
    signingPublicKey: signingPublicKey ?? existingPub.signingPublicKey,
    nequi: existingPub.nequi,
    cachedAtMs: Date.now(),
  };

  await setMeta(PUBLIC_CONFIG_META_KEY, nextPub);
  await setMeta(`${SIGNED_TOKEN_PREFIX}${restaurantId}`, token);

  const prevMono = await getMeta<number>(`${MONOTONIC_CLOCK_PREFIX}${restaurantId}`, 0);
  const nextMono = computeNextMonotonicTimestamp(prevMono, Date.now(), serverTimeMs);
  await setMeta(`${MONOTONIC_CLOCK_PREFIX}${restaurantId}`, nextMono);

  if (typeof revocationEpoch === 'number') {
    const prevEpoch = await getMeta<number>(`${REVOCATION_EPOCH_PREFIX}${restaurantId}`, 0);
    if (revocationEpoch > prevEpoch) {
      await setMeta(`${REVOCATION_EPOCH_PREFIX}${restaurantId}`, revocationEpoch);
    }
  }

  return evaluateOfflineEntitlementForRestaurant(restaurantId, mergedCfg);
}

export async function refreshEntitlementStatusFromServer(params: {
  restaurantId: string;
  restaurantName: string;
  deviceId: string;
  idToken: string;
}): Promise<{
  entitlement: EffectiveEntitlementState;
  commercialConfig: CommercialConfig;
  activeDeviceCount: number;
  maxDevices: number;
  deviceStatus: string;
  isPlatformAdmin: boolean;
}> {
  const res = await fetch('/api/licensing/check-status', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({
      restaurantId: params.restaurantId,
      restaurantName: params.restaurantName,
      deviceId: params.deviceId,
    }),
  });

  if (!res.ok) {
    throw new Error('No se pudo verificar el estado de la licencia.');
  }

  const data = (await res.json()) as {
    token: string;
    payload: { revocationEpoch?: number };
    signingPublicKey: SigningPublicKeyInfo;
    commercialConfig: CommercialConfig;
    serverTimeMs: number;
    activeDeviceCount: number;
    maxDevices: number;
    deviceStatus: string;
    isPlatformAdmin: boolean;
  };

  const entitlement = await persistServerEntitlementBundle({
    restaurantId: params.restaurantId,
    token: data.token,
    signingPublicKey: data.signingPublicKey,
    commercialConfig: data.commercialConfig,
    serverTimeMs: data.serverTimeMs,
    revocationEpoch: data.payload?.revocationEpoch,
  });

  return {
    entitlement,
    commercialConfig: normalizeCommercialConfig(data.commercialConfig),
    activeDeviceCount: Number(data.activeDeviceCount || 0),
    maxDevices: Number(data.maxDevices || 1),
    deviceStatus: String(data.deviceStatus || 'unregistered'),
    isPlatformAdmin: Boolean(data.isPlatformAdmin),
  };
}

export async function redeemLicenseCodeOnServer(params: {
  restaurantId: string;
  restaurantName: string;
  code: string;
  nequiReference: string;
  idToken: string;
}): Promise<{
  entitlement: EffectiveEntitlementState;
  commercialConfig: CommercialConfig;
}> {
  const res = await fetch('/api/licensing/redeem-code', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({
      restaurantId: params.restaurantId,
      restaurantName: params.restaurantName,
      code: params.code,
      nequiReference: params.nequiReference,
    }),
  });

  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    token?: string;
    payload?: { revocationEpoch?: number };
    signingPublicKey?: SigningPublicKeyInfo;
    commercialConfig?: CommercialConfig;
    serverTimeMs?: number;
  };

  if (!res.ok || !data.ok || !data.token) {
    throw new Error(data.error || 'No se pudo activar el código de licencia.');
  }

  const entitlement = await persistServerEntitlementBundle({
    restaurantId: params.restaurantId,
    token: data.token,
    signingPublicKey: data.signingPublicKey,
    commercialConfig: data.commercialConfig,
    serverTimeMs: data.serverTimeMs,
    revocationEpoch: data.payload?.revocationEpoch,
  });

  return {
    entitlement,
    commercialConfig: normalizeCommercialConfig(data.commercialConfig),
  };
}

export async function authorizeDeviceOnServer(params: {
  restaurantId: string;
  restaurantName: string;
  deviceId: string;
  deviceLabel: string;
  userName: string;
  idToken: string;
}): Promise<{
  entitlement: EffectiveEntitlementState;
  activeCount: number;
  maxDevices: number;
  devices: DeviceSession[];
}> {
  const res = await fetch('/api/licensing/devices/authorize', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({
      restaurantId: params.restaurantId,
      restaurantName: params.restaurantName,
      deviceId: params.deviceId,
      deviceLabel: params.deviceLabel,
      userName: params.userName,
    }),
  });

  const data = (await res.json()) as {
    ok?: boolean;
    code?: string;
    error?: string;
    activeCount?: number;
    maxDevices?: number;
    devices?: DeviceSession[];
    token?: string;
    payload?: { revocationEpoch?: number };
    signingPublicKey?: SigningPublicKeyInfo;
    serverTimeMs?: number;
  };

  if (res.status === 409 && data.code === 'device_limit_reached') {
    throw new DeviceLimitReachedError(
      data.error || 'Límite de dispositivos alcanzado.',
      Number(data.activeCount || 1),
      Number(data.maxDevices || 1)
    );
  }

  if (!res.ok || !data.ok || !data.token) {
    throw new Error(data.error || 'No se pudo autorizar el dispositivo.');
  }

  const entitlement = await persistServerEntitlementBundle({
    restaurantId: params.restaurantId,
    token: data.token,
    signingPublicKey: data.signingPublicKey,
    serverTimeMs: data.serverTimeMs,
    revocationEpoch: data.payload?.revocationEpoch,
  });

  return {
    entitlement,
    activeCount: Number(data.activeCount || 1),
    maxDevices: Number(data.maxDevices || 1),
    devices: Array.isArray(data.devices) ? data.devices : [],
  };
}

export async function revokeDeviceOnServer(params: {
  restaurantId: string;
  deviceId: string;
  status: 'active' | 'revoked';
  idToken: string;
}): Promise<DeviceSession[]> {
  const res = await fetch('/api/licensing/devices/revoke', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({
      restaurantId: params.restaurantId,
      deviceId: params.deviceId,
      status: params.status,
    }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    devices?: DeviceSession[];
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'No se pudo actualizar el estado del dispositivo.');
  }
  return Array.isArray(data.devices) ? data.devices : [];
}

export async function createDeviceLinkOnServer(params: {
  restaurantId: string;
  restaurantName: string;
  role: UserRole;
  inviteCode?: string;
  idToken: string;
}): Promise<DeviceLinkRecord> {
  const res = await fetch('/api/licensing/device-links/create', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({
      restaurantId: params.restaurantId,
      restaurantName: params.restaurantName,
      role: params.role,
      inviteCode: params.inviteCode,
      ttlMinutes: 15,
    }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    deviceLink?: DeviceLinkRecord;
  };
  if (!res.ok || !data.ok || !data.deviceLink) {
    throw new Error(data.error || 'No se pudo generar el código QR de vinculación.');
  }
  return data.deviceLink;
}

export async function redeemDeviceLinkOnServer(params: {
  linkCode: string;
  deviceId: string;
  deviceLabel: string;
  userName: string;
  idToken: string;
}): Promise<{
  restaurantId: string;
  restaurantName: string;
  role: UserRole;
  inviteCode?: string;
}> {
  const res = await fetch('/api/licensing/device-links/redeem', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({
      linkCode: params.linkCode,
      deviceId: params.deviceId,
      deviceLabel: params.deviceLabel,
      userName: params.userName,
    }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    restaurantId?: string;
    restaurantName?: string;
    role?: UserRole;
    inviteCode?: string;
  };
  if (!res.ok || !data.ok || !data.restaurantId || !data.role) {
    throw new Error(data.error || 'No se pudo vincular el dispositivo.');
  }
  return {
    restaurantId: data.restaurantId,
    restaurantName: data.restaurantName || 'Mi Restaurante',
    role: data.role,
    inviteCode: data.inviteCode,
  };
}

export async function releaseMemberDevicesOnServer(params:{restaurantId:string;memberId:string;idToken:string}):Promise<DeviceSession[]> {
 const res=await fetch('/api/licensing/members/release-devices',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+params.idToken},body:JSON.stringify({restaurantId:params.restaurantId,memberId:params.memberId})});
 const data=await res.json() as {ok?:boolean;devices?:DeviceSession[]};
 if(!res.ok||!data.ok)throw new Error('El acceso fue retirado, pero no pudimos liberar los dispositivos. Inténtalo nuevamente.');
 return data.devices||[];
}
