import type {
  EffectiveEntitlementState,
  SignedEntitlementPayload,
} from '../types/models';

export const CLOCK_ROLLBACK_TOLERANCE_MS = 10 * 60 * 1000; // 10 minutes NTP jitter tolerance
const DAY_MS = 24 * 60 * 60 * 1000;

export function utf8ToBytes(input: string): Uint8Array {
  return new TextEncoder().encode(input);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 = btoa(binary);
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(b64u: string): Uint8Array {
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function parseSignedEntitlementToken(token: string): {
  payloadB64: string;
  sigB64: string;
  payload: SignedEntitlementPayload;
} | null {
  if (!token || typeof token !== 'string' || token.length > 8192) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const rawJson = bytesToUtf8(base64UrlToBytes(payloadB64));
    const parsed = JSON.parse(rawJson) as SignedEntitlementPayload;
    if (
      !parsed ||
      parsed.version !== 1 ||
      typeof parsed.restaurantId !== 'string' ||
      !parsed.restaurantId ||
      typeof parsed.adFreePermanent !== 'boolean' ||
      typeof parsed.proActive !== 'boolean' ||
      typeof parsed.maxDevices !== 'number' ||
      (parsed.basicExpiresAtMs !== undefined && parsed.basicExpiresAtMs !== null && (typeof parsed.basicExpiresAtMs !== 'number' || !Number.isFinite(parsed.basicExpiresAtMs))) ||
      typeof parsed.gracePeriodMs !== 'number' ||
      typeof parsed.offlineCheckMaxMs !== 'number' ||
      typeof parsed.issuedAtMs !== 'number' ||
      typeof parsed.lastValidatedAtMs !== 'number' ||
      typeof parsed.revocationEpoch !== 'number'
    ) {
      return null;
    }
    return { payloadB64, sigB64, payload: parsed };
  } catch {
    return null;
  }
}

export async function verifyEntitlementSignature(
  token: string,
  publicJwk: JsonWebKey
): Promise<SignedEntitlementPayload | null> {
  const parsed = parseSignedEntitlementToken(token);
  if (!parsed) return null;
  if (!publicJwk || publicJwk.kty !== 'EC' || publicJwk.crv !== 'P-256') return null;

  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const key = await subtle.importKey(
      'jwk',
      publicJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const sigBytes = base64UrlToBytes(parsed.sigB64);
    const dataBytes = utf8ToBytes(parsed.payloadB64);
    const sigBuf = new Uint8Array(sigBytes).buffer;
    const dataBuf = new Uint8Array(dataBytes).buffer;
    const valid = await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      sigBuf,
      dataBuf
    );
    return valid ? parsed.payload : null;
  } catch {
    return null;
  }
}

export function buildDefaultFreeEntitlementState(): EffectiveEntitlementState {
  return {
    verified: false,
    planTier: 'free',
    adFreePermanent: false,
    adFreeActive: false,
    proConfigured: false,
    proSyncActive: false,
    inGracePeriod: false,
    expiresSoon: false,
    proExpired: false,
    proExpiresAtMs: null,
    basicExpiresAtMs: null,
    basicActive: false,
    daysRemaining: null,
    maxDevices: 1,
    clockTampered: false,
    offlineExpired: false,
    revocationEpoch: 0,
    lastValidatedAtMs: 0,
  };
}

export function evaluateVerifiedEntitlement(params: {
  payload: SignedEntitlementPayload | null;
  expectedRestaurantId: string;
  nowMs?: number;
  lastVerifiedMonotonicMs?: number;
  expirationWarningDays?: number;
  minRevocationEpoch?: number;
}): EffectiveEntitlementState {
  const {
    payload,
    expectedRestaurantId,
    nowMs = Date.now(),
    lastVerifiedMonotonicMs = 0,
    expirationWarningDays = 5,
    minRevocationEpoch = 0,
  } = params;

  if (!payload || payload.restaurantId !== expectedRestaurantId) {
    return buildDefaultFreeEntitlementState();
  }

  if (payload.revocationEpoch < minRevocationEpoch) {
    return {
      ...buildDefaultFreeEntitlementState(),
      reason: 'La licencia fue revocada o reemplazada por una versión más reciente.',
    };
  }

  const clockTampered =
    nowMs + CLOCK_ROLLBACK_TOLERANCE_MS < lastVerifiedMonotonicMs ||
    nowMs + CLOCK_ROLLBACK_TOLERANCE_MS < payload.issuedAtMs;

  const offlineExpired =
    payload.proActive &&
    payload.offlineCheckMaxMs > 0 &&
    nowMs - payload.lastValidatedAtMs > payload.offlineCheckMaxMs;

  const proConfigured = payload.proActive || payload.proExpiresAtMs !== null;
  const expiresAt = payload.proExpiresAtMs;

  const withinTerm =
    payload.proActive && expiresAt !== null && nowMs <= expiresAt;
  const inGracePeriod =
    payload.proActive &&
    expiresAt !== null &&
    nowMs > expiresAt &&
    nowMs <= expiresAt + Math.max(0, payload.gracePeriodMs);

  const proExpired =
    proConfigured &&
    expiresAt !== null &&
    (!payload.proActive || nowMs > expiresAt + Math.max(0, payload.gracePeriodMs));

  const proSyncActive = !clockTampered && !offlineExpired && (withinTerm || inGracePeriod);
  const daysRemaining =
    expiresAt !== null ? Math.max(0, Math.ceil((expiresAt - nowMs) / DAY_MS)) : null;
  const expiresSoon = Boolean(
    proSyncActive &&
      withinTerm &&
      daysRemaining !== null &&
      daysRemaining <= Math.max(1, expirationWarningDays)
  );

  const basicExpiresAtMs = typeof payload.basicExpiresAtMs === 'number' ? payload.basicExpiresAtMs : null;
  const basicActive = !clockTampered && basicExpiresAtMs !== null && nowMs <= basicExpiresAtMs + Math.max(0, payload.gracePeriodMs);
  const adFreePermanent = Boolean(payload.adFreePermanent);
  const adFreeActive = adFreePermanent || proSyncActive;
  const planTier = proSyncActive ? 'pro' : adFreePermanent ? 'local_ad_free' : basicActive ? 'basic' : 'free';
  const maxDevices = proSyncActive ? Math.max(1, payload.maxDevices) : 1;

  let reason: string | undefined;
  if (clockTampered) {
    reason =
      'Se detectó un atraso en la fecha u hora del dispositivo. Reconéctate a internet para validar tu Plan Pro.';
  } else if (offlineExpired) {
    reason =
      'Superaste el tiempo máximo sin conexión para validar tu Plan Pro. Conéctate brevemente para renovarlo.';
  } else if (inGracePeriod) {
    reason =
      'Tu Plan Pro venció recientemente y está en período de gracia temporal. Renueva pronto para mantener la sincronización multi-dispositivo.';
  } else if (proExpired) {
    reason =
      'Tu Plan Pro venció. Tus datos locales siguen intactos y puedes seguir operando en este dispositivo.';
  }

  return {
    verified: true,
    planTier,
    adFreePermanent,
    adFreeActive,
    proConfigured,
    proSyncActive,
    inGracePeriod,
    expiresSoon,
    proExpired,
    proExpiresAtMs: expiresAt,
    basicExpiresAtMs,
    basicActive,
    daysRemaining,
    maxDevices,
    clockTampered,
    offlineExpired,
    revocationEpoch: payload.revocationEpoch,
    lastValidatedAtMs: payload.lastValidatedAtMs,
    reason,
  };
}

export function computeNextMonotonicTimestamp(
  storedMs: number,
  nowMs: number,
  serverTimeMs?: number
): number {
  const candidates = [storedMs || 0, nowMs || 0, serverTimeMs || 0].filter(
    (v) => typeof v === 'number' && Number.isFinite(v) && v > 0
  );
  return candidates.length > 0 ? Math.max(...candidates) : Date.now();
}
