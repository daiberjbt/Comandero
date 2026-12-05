import { dedicatedServiceAccountProvider } from './runtimeIdentity.ts';
import type { LicensingStoreData, LegacyEntitlementRecord } from './licensingStore.ts';

export type CommercialState = { store: LicensingStoreData; legacy: Record<string, LegacyEntitlementRecord> };
export type Snapshot = { state: CommercialState; updateTime: string };
export interface CommercialTransport {
  read(): Promise<Snapshot | null>;
  commit(state: CommercialState, expected: string | null): Promise<boolean>;
}
export const MAX_SNAPSHOT_BYTES = 600_000;
export class CommercialUnavailable extends Error {
  constructor() { super('Almacén comercial temporalmente no disponible.'); }
}
export function encodeState(state: CommercialState): string {
  const payload = JSON.stringify(state);
  if (Buffer.byteLength(payload, 'utf8') > MAX_SNAPSHOT_BYTES) throw new CommercialUnavailable();
  return payload;
}
export function decodeState(payload: string): CommercialState {
  if (Buffer.byteLength(payload, 'utf8') > MAX_SNAPSHOT_BYTES) throw new CommercialUnavailable();
  const state = JSON.parse(payload, (key, value) => {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new CommercialUnavailable();
    return value;
  }) as CommercialState;
  if (!state || state.store?.version !== 1 || !state.store.commercialConfig ||
      !state.store.restaurants || !state.store.licenseCodes || !state.store.deviceLinkCodes ||
      !Array.isArray(state.store.payments) || !Array.isArray(state.store.auditLog) ||
      !state.legacy || Array.isArray(state.legacy)) throw new CommercialUnavailable();
  return state;
}
export class CommercialRepository {
  constructor(private transport: CommercialTransport) {}
  async read(): Promise<CommercialState> {
    const snapshot = await this.transport.read();
    if (!snapshot) throw new CommercialUnavailable();
    return snapshot.state;
  }
  async initialize(state: CommercialState): Promise<void> {
    if (!(await this.transport.commit(state, null))) throw new Error('Ya existe un almacén comercial; no se sobrescribirá.');
  }
  async mutate<T>(fn: (state: CommercialState, save: () => void) => T): Promise<T> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const snapshot = await this.transport.read();
      if (!snapshot) throw new CommercialUnavailable();
      const before = encodeState(snapshot.state);
      let dirty = false;
      const result = fn(snapshot.state, () => { dirty = true; });
      if (!dirty || before === encodeState(snapshot.state)) return result;
      if (await this.transport.commit(snapshot.state, snapshot.updateTime)) return result;
      await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1) + Math.random() * 50));
    }
    throw new CommercialUnavailable();
  }
}

// Production uses only the attached Google Cloud service account, never a browser ID token.
export function metadataTokenProvider(): () => Promise<string> {
  let cached: { token: string; expires: number } | undefined;
  return async () => {
    if (cached && cached.expires > Date.now() + 60_000) return cached.token;
    const response = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
      headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    if (!response.ok) throw new CommercialUnavailable();
    const body = await response.json() as { access_token?: string; expires_in?: number };
    if (!body.access_token || !Number.isFinite(body.expires_in)) throw new CommercialUnavailable();
    cached = { token: body.access_token, expires: Date.now() + Number(body.expires_in) * 1000 };
    return cached.token;
  };
}
export function runtimeTokenProvider(project: string, database: string): () => Promise<string> {
  const mode = process.env.COMMERCIAL_AUTH_MODE || 'metadata';
  if (mode === 'metadata') return metadataTokenProvider();
  if (mode === 'service-account') return dedicatedServiceAccountProvider(process.env.COMMERCIAL_SERVICE_ACCOUNT_JSON || '', project, database);
  throw new Error('COMMERCIAL_AUTH_MODE inválido');
}
export function firestoreTransport(projectId: string, databaseId: string, token: () => Promise<string> = runtimeTokenProvider(projectId,databaseId), request: typeof fetch = fetch): CommercialTransport {
  if (!/^[a-z][a-z0-9-]+$/.test(projectId) || !/^(\(default\)|[a-zA-Z0-9_-]+)$/.test(databaseId)) throw new Error('Proyecto/base Firestore inválidos');
  const database = 'projects/' + projectId + '/databases/' + databaseId;
  const name = database + '/documents/_platformCommercial/state';
  const url = 'https://firestore.googleapis.com/v1/' + name;
  const call = async (target: string, init: RequestInit = {}) => {
    try {
      return await request(target, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000), headers: {
        'Authorization': 'Bearer ' + await token(), 'Content-Type': 'application/json',
      } });
    } catch { throw new CommercialUnavailable(); }
  };
  return {
    async read() {
      const response = await call(url);
      if (response.status === 404) return null;
      if (!response.ok) throw new CommercialUnavailable();
      const doc = await response.json() as { name?: string; updateTime?: string; fields?: { payload?: { stringValue?: string } } };
      if (doc.name !== name || !doc.updateTime || typeof doc.fields?.payload?.stringValue !== 'string') throw new CommercialUnavailable();
      return { state: decodeState(doc.fields.payload.stringValue), updateTime: doc.updateTime };
    },
    async commit(state, expected) {
      const payload = encodeState(state);
      const response = await call('https://firestore.googleapis.com/v1/' + database + '/documents:commit', {
        method: 'POST', body: JSON.stringify({ writes: [{
          update: { name, fields: { payload: { stringValue: payload } } },
          currentDocument: expected === null ? { exists: false } : { updateTime: expected },
        }] }),
      });
      if (response.ok) return true;
      const error = await response.json().catch(() => ({})) as { error?: { status?: string } };
      if (['ABORTED', 'FAILED_PRECONDITION', 'ALREADY_EXISTS'].includes(error.error?.status || '')) return false;
      throw new CommercialUnavailable();
    },
  };
}
