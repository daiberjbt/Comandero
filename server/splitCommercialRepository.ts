import { CommercialUnavailable, metadataTokenProvider, type CommercialState } from './commercialRepository.ts';
import { sha256Hex, normalizeCodeInput, type StoredLicenseCode, type StoredDeviceLinkCode } from './licensingStore.ts';

export type CommercialScope = { restaurantId?: string; code?: string; codeId?: string; link?: string; overview?: boolean };
type Doc = { name: string; fields?: { payload?: { stringValue?: string } }; updateTime?: string };
type Write = { update?: Doc; delete?: string; currentDocument?: { exists: boolean } };
type State = CommercialState;
type Records = Map<string, string>;
const ROOT = '_platformCommercialV2';
const KEY = /^[A-Za-z0-9_-]{1,128}$/;
const LIMIT = 450;
function checked(id: string) { if (!KEY.test(id) || ['__proto__','prototype','constructor'].includes(id)) throw new CommercialUnavailable(); return id; }
function serialize(value: unknown): string {
  const json = JSON.stringify(value);
  if (!json || Buffer.byteLength(json) > 600000) throw new CommercialUnavailable();
  return json;
}
function parse(value: string): any {
  return JSON.parse(value, (key, item) => {
    if (['__proto__','prototype','constructor'].includes(key)) throw new CommercialUnavailable();
    return item;
  });
}
const configPath = ROOT + '/config';
const entry = (kind: string, id: string) => ROOT + '/config/' + kind + '/' + checked(id);
const linkId = (raw: string) => sha256Hex(normalizeCodeInput(raw));
function pack(state: State): Records {
  const out: Records = new Map([[configPath, serialize({ version: 2, commercialConfig: state.store.commercialConfig })]]);
  const put = (kind: string, id: string, value: unknown) => {
    const key = entry(kind, id);
    if (out.has(key)) throw new CommercialUnavailable();
    out.set(key, serialize(value));
  };
  for (const [id, r] of Object.entries(state.store.restaurants)) put('restaurants', id, r);
  for (const [id, c] of Object.entries(state.store.licenseCodes)) {
    if (id !== c.id || !/^[a-f0-9]{64}$/.test(c.codeHash)) throw new CommercialUnavailable();
    put('codes', id, c);
    put('codeHashes', c.codeHash, { id });
  }
  for (const [raw, link] of Object.entries(state.store.deviceLinkCodes)) {
    if (raw !== link.linkCode) throw new CommercialUnavailable();
    put('links', linkId(raw), link);
  }
  for (const [id, record] of Object.entries(state.legacy)) put('legacy', id, record);
  for (const payment of state.store.payments) put('payments', payment.id, payment);
  for (const event of state.store.auditLog) put('audit', event.id, event);
  return out;
}
function empty(config: any): State {
  if (config?.version !== 2 || !config.commercialConfig) throw new CommercialUnavailable();
  return { store: { version: 1, commercialConfig: config.commercialConfig, restaurants: Object.create(null), licenseCodes: Object.create(null), deviceLinkCodes: Object.create(null), payments: [], auditLog: [] }, legacy: Object.create(null) };
}
function unpack(records: Records): State {
  const raw = records.get(configPath);
  if (!raw) throw new CommercialUnavailable();
  const state = empty(parse(raw));
  for (const [key, value] of records) {
    if (key === configPath) continue;
    const [, , kind, id] = key.split('/');
    const record = parse(value);
    switch (kind) {
      case 'restaurants': if (record.restaurantId !== id) throw new CommercialUnavailable(); state.store.restaurants[id] = record; break;
      case 'codes': if (record.id !== id) throw new CommercialUnavailable(); state.store.licenseCodes[id] = record; break;
      case 'links': if (linkId(record.linkCode) !== id) throw new CommercialUnavailable(); state.store.deviceLinkCodes[record.linkCode] = record; break;
      case 'legacy': if (record.restaurantId !== id) throw new CommercialUnavailable(); state.legacy[id] = record; break;
      case 'payments': if (record.id !== id) throw new CommercialUnavailable(); state.store.payments.push(record); break;
      case 'audit': if (record.id !== id) throw new CommercialUnavailable(); state.store.auditLog.push(record); break;
    }
  }
  state.store.payments.sort((a,b) => b.createdAtMs - a.createdAtMs);
  state.store.auditLog.sort((a,b) => b.createdAtMs - a.createdAtMs);
  return state;
}
export interface SplitTransport {
  begin(): Promise<string>;
  get(path: string, transaction: string): Promise<string | null>;
  list(kind: string, transaction: string): Promise<Records>;
  commit(transaction: string | null, changes: Array<{ path: string; payload: string | null; create: boolean }>): Promise<boolean>;
  rollback(transaction: string): Promise<void>;
}
export class SplitCommercialRepository {
  constructor(private transport: SplitTransport) {}
  private async load(scope: CommercialScope, tx: string): Promise<Records> {
    const records: Records = new Map();
    const read = async (p: string) => {
      if (records.has(p)) return records.get(p)!;
      const raw = await this.transport.get(p, tx);
      if (raw !== null) records.set(p, raw);
      return raw;
    };
    if (!(await read(configPath))) throw new CommercialUnavailable();
    if (scope.overview) {
      for (const kind of ['restaurants','codes','payments','audit']) {
        for (const [key, value] of await this.transport.list(kind, tx)) records.set(key, value);
      }
      return records;
    }
    let restaurantId = scope.restaurantId;
    let codeId = scope.codeId;
    let hash: string | undefined;
    if (scope.code) {
      hash = sha256Hex(normalizeCodeInput(scope.code));
      const raw = await read(entry('codeHashes', hash));
      if (raw) codeId = checked(parse(raw).id);
    }
    if (codeId) {
      const raw = await read(entry('codes', codeId));
      if (raw) {
        const code = parse(raw) as StoredLicenseCode;
        if (hash && code.codeHash !== hash) throw new CommercialUnavailable();
        const pointer = await read(entry('codeHashes', code.codeHash));
        if (!pointer || parse(pointer).id !== codeId) throw new CommercialUnavailable();
      } else if (hash && records.has(entry('codeHashes', hash))) throw new CommercialUnavailable();
    }
    if (scope.link) {
      const raw = await read(entry('links', linkId(scope.link)));
      if (raw) restaurantId = (parse(raw) as StoredDeviceLinkCode).restaurantId;
    }
    if (restaurantId) {
      await read(entry('restaurants', restaurantId));
      await read(entry('legacy', restaurantId));
    }
    return records;
  }
  async read(scope: CommercialScope = {}): Promise<State> {
    const tx = await this.transport.begin();
    try { return unpack(await this.load(scope, tx)); }
    finally { await this.transport.rollback(tx); }
  }
  async mutate<T>(fn: (state: State, save: () => void) => T, scope: CommercialScope = {}): Promise<T> {
    if (scope.overview) throw new CommercialUnavailable();
    for (let attempt = 0; attempt < 6; attempt++) {
      const tx = await this.transport.begin();
      try {
        const before = await this.load(scope, tx);
        const state = unpack(before);
        const original = pack(state);
        let dirty = false;
        const result = fn(state, () => { dirty = true; });
        if (!dirty) return result;
        const next = pack(state);
        const changes: Array<{ path: string; payload: string | null; create: boolean }> = [];
        // Only write actual differences, not merely serialization changes or unread records.
        for (const [key, value] of next) {
          if (original.get(key) !== value) changes.push({ path: key, payload: value, create: !before.has(key) });
        }
        for (const key of original.keys()) {
          if (!next.has(key) && before.has(key)) changes.push({ path: key, payload: null, create: false });
        }
        if (!changes.length) return result;
        if (changes.length > LIMIT) throw new CommercialUnavailable();
        if (await this.transport.commit(tx, changes)) return result;
      } finally { await this.transport.rollback(tx); }
      await new Promise(resolve => setTimeout(resolve, 30 * (attempt + 1) + Math.random() * 50));
    }
    throw new CommercialUnavailable();
  }
  async initialize(state: State): Promise<void> {
    const records = pack(state);
    if (records.size > LIMIT) throw new Error('Importación inicial supera 450 documentos; requiere importador por lotes con bloqueo de activación.');
    if (!(await this.transport.commit(null, [...records].map(([path,payload]) => ({path,payload,create:true}))))) throw new Error('El destino existe; no se sobrescribirá.');
  }
}
export function splitFirestoreTransport(project: string, database: string, token = metadataTokenProvider(), request: typeof fetch = fetch): SplitTransport {
  if (!/^[a-z][a-z0-9-]+$/.test(project) || !/^(\(default\)|[a-zA-Z0-9_-]+)$/.test(database)) throw new CommercialUnavailable();
  const prefix = 'projects/' + project + '/databases/' + database + '/documents';
  const root = 'https://firestore.googleapis.com/v1/' + prefix;
  const call = async (url: string, body?: unknown): Promise<Response> => {
    try { return await request(url, { method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(20000) }); }
    catch { throw new CommercialUnavailable(); }
  };
  const json = async (res: Response) => { if (!res.ok) throw new CommercialUnavailable(); return res.json(); };
  const payload = (doc: Doc, expected: string) => {
    if (doc.name !== prefix + '/' + expected || typeof doc.fields?.payload?.stringValue !== 'string') throw new CommercialUnavailable();
    return doc.fields.payload.stringValue;
  };
  return {
    async begin() {
      const data = await json(await call(root + ':beginTransaction', { options: { readWrite: {} } }));
      if (!data.transaction) throw new CommercialUnavailable();
      return data.transaction;
    },
    async get(path, tx) {
      const res = await call(root + '/' + path + '?transaction=' + encodeURIComponent(tx));
      if (res.status === 404) return null;
      return payload(await json(res), path);
    },
    async list(kind, tx) {
      const records: Records = new Map();
      let page = '';
      do {
        const qs = new URLSearchParams({ pageSize: '100', transaction: tx });
        if (page) qs.set('pageToken', page);
        const data = await json(await call(root + '/' + ROOT + '/config/' + checked(kind) + '?' + qs.toString()));
        for (const doc of (data.documents || []) as Doc[]) {
          const id = checked(doc.name.split('/').at(-1)!);
          const p = entry(kind,id);
          records.set(p,payload(doc,p));
        }
        page = data.nextPageToken || '';
      } while (page);
      return records;
    },
    async commit(tx, changes) {
      const writes: Write[] = changes.map(c => c.payload === null ? { delete: prefix + '/' + c.path } : {
        update: { name: prefix + '/' + c.path, fields: { payload: { stringValue: c.payload } } },
        ...(c.create ? { currentDocument: { exists: false } } : {}),
      });
      if (Buffer.byteLength(JSON.stringify(writes)) > 8_000_000) throw new CommercialUnavailable();
      const res = await call(root + ':commit', { writes, ...(tx ? { transaction: tx } : {}) });
      if (res.ok) return true;
      const err = await res.json().catch(() => ({}));
      if (['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status)) return false;
      throw new CommercialUnavailable();
    },
    async rollback(tx) { try { await call(root + ':rollback', { transaction: tx }); } catch { /* transaction expires */ } },
  };
}
