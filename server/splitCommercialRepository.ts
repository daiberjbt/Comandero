import { CommercialUnavailable, runtimeTokenProvider, type CommercialState } from './commercialRepository.ts';
import { sha256Hex, normalizeCodeInput, type StoredLicenseCode, type StoredDeviceLinkCode } from './licensingStore.ts';

class TransactionConflict extends Error {}
export type CommercialScope = { restaurantId?: string; accountId?: string; code?: string; codeId?: string; link?: string; overview?: boolean };
type Doc = { name: string; fields?: { generation?: { integerValue: string }; authTimeSec?: { integerValue: string }; sessionAuthTimeSec?: { integerValue: string }; sessionExpiresAtMs?: { integerValue: string }; authorizedDevices?: { mapValue: { fields: Record<string,{stringValue:string}> } }; payload?: { stringValue?: string }; sortMs?: { integerValue: string }; expiresAtMs?: { integerValue: string }; proExpiresAtMs?: { integerValue: string }; proRevoked?: { booleanValue: boolean } }; updateTime?: string };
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
export type AdminKind = 'restaurants' | 'codes' | 'payments' | 'audit';
export type Page = { records: Records; next: string | null };
export interface SplitTransport {
  page?(kind: AdminKind, limit: number, cursor: string | null, tx: string): Promise<Page>;
  expiredLinks?(before: number, limit: number, tx: string): Promise<Records>;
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
    if (scope.accountId) {
      const raw = await read(entry('restaurants', scope.accountId));
      const previousRestaurant = raw ? (parse(raw).accountSession?.restaurantId as string | undefined) : undefined;
      if (previousRestaurant && previousRestaurant !== restaurantId && previousRestaurant !== scope.accountId) {
        await read(entry('restaurants', previousRestaurant));
      }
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
    return this.mutateWithRetry(fn, scope);
  }
  private async mutateWithRetry<T>(fn: (state: State, save: () => void) => T, scope: CommercialScope): Promise<T> {
    if (scope.overview) throw new CommercialUnavailable();
    for (let attempt = 0; attempt < 6; attempt++) {
      let tx: string | undefined;
      try {
        tx = await this.transport.begin();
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
      } catch (error) { if (!(error instanceof TransactionConflict)) throw error; }
      finally { if (tx) await this.transport.rollback(tx); }
      await new Promise(resolve => setTimeout(resolve, 30 * (attempt + 1) + Math.random() * 50));
    }
    throw new CommercialUnavailable();
  }
  async adminPage(kind: AdminKind | 'pricing', limit: number, cursor: string | null): Promise<{state: State; next: string | null}> {
    const tx = await this.transport.begin();
    try {
      const records = await this.load({}, tx);
      if (kind === 'pricing') return { state: unpack(records), next: null };
      if (!this.transport.page) throw new CommercialUnavailable();
      const page = await this.transport.page(kind, limit, cursor, tx);
      for (const [key, value] of page.records) records.set(key, value);
      return { state: unpack(records), next: page.next };
    } finally { await this.transport.rollback(tx); }
  }
  async pruneExpiredLinks(now: number, limit = 50): Promise<number> {
    if (!this.transport.expiredLinks) throw new CommercialUnavailable();
    const tx = await this.transport.begin();
    try {
      const cutoff = now - 24 * 60 * 60 * 1000;
      const records = await this.transport.expiredLinks(cutoff, Math.min(100, Math.max(1, limit)), tx);
      const changes: Array<{path:string;payload:null;create:boolean}> = [];
      for (const [key, raw] of records) {
        const link = parse(raw) as StoredDeviceLinkCode;
        if (key !== entry('links', linkId(link.linkCode)) || !Number.isFinite(link.expiresAtMs)) throw new CommercialUnavailable();
        if (link.expiresAtMs < cutoff) changes.push({path:key,payload:null,create:false});
      }
      if (!changes.length) return 0;
      if (!(await this.transport.commit(tx,changes))) throw new CommercialUnavailable();
      return changes.length;
    } finally { await this.transport.rollback(tx); }
  }
  async initialize(state: State): Promise<void> {
    const records = pack(state);
    if (records.size > LIMIT) throw new Error('Importación inicial supera 450 documentos; requiere importador por lotes con bloqueo de activación.');
    if (!(await this.transport.commit(null, [...records].map(([path,payload]) => ({path,payload,create:true}))))) throw new Error('El destino existe; no se sobrescribirá.');
  }
}
export function splitFirestoreTransport(project: string, database: string, token = runtimeTokenProvider(project,database), request: typeof fetch = fetch): SplitTransport {
  if (!/^[a-z][a-z0-9-]+$/.test(project) || !/^(\(default\)|[a-zA-Z0-9_-]+)$/.test(database)) throw new CommercialUnavailable();
  const prefix = 'projects/' + project + '/databases/' + database + '/documents';
  const root = 'https://firestore.googleapis.com/v1/' + prefix;
  const call = async (url: string, body?: unknown): Promise<Response> => {
    try { return await request(url, { method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(35000) }); }
    catch { throw new CommercialUnavailable(); }
  };
  const json = async (res: Response) => { if (!res.ok) { const error = await res.json().catch(() => ({})); if (error?.error?.status === 'ABORTED') throw new TransactionConflict(); throw new CommercialUnavailable(); } return res.json(); };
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
      const name = prefix + '/' + path;
      const rows = await json(await call(root + ':batchGet', { documents: [name], transaction: tx }));
      if (!Array.isArray(rows)) throw new CommercialUnavailable();
      for (const row of rows) {
        if (row.found) return payload(row.found, path);
        if (row.missing === name) return null;
      }
      throw new CommercialUnavailable();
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
    async page(kind, limit, cursor, tx) {
      const size = Math.max(1, Math.min(50, Math.trunc(limit)));
      const query: any = { from: [{ collectionId: kind }], orderBy: [{field:{fieldPath:'__name__'},direction:'ASCENDING'}], limit: size + 1 };
      if (cursor) query.startAt = { values: [{referenceValue: prefix + '/' + entry(kind, cursor)}], before:false };
      const rows = await json(await call(root + '/' + ROOT + '/config:runQuery', { structuredQuery:query, transaction:tx }));
      if (!Array.isArray(rows)) throw new CommercialUnavailable();
      const docs = rows.flatMap((row:any) => row.document ? [row.document as Doc] : []);
      const records: Records = new Map();
      for (const doc of docs.slice(0,size)) { const p = entry(kind,checked(doc.name.split('/').at(-1)!)); records.set(p,payload(doc,p)); }
      return { records, next: docs.length > size ? checked(docs[size-1].name.split('/').at(-1)!) : null };
    },
    async expiredLinks(before, limit, tx) {
      const rows = await json(await call(root + '/' + ROOT + '/config:runQuery', { transaction:tx, structuredQuery:{
        from:[{collectionId:'links'}], where:{fieldFilter:{field:{fieldPath:'expiresAtMs'},op:'LESS_THAN',value:{integerValue:String(Math.trunc(before))}}},
        orderBy:[{field:{fieldPath:'expiresAtMs'},direction:'ASCENDING'}], limit,
      }}));
      if (!Array.isArray(rows)) throw new CommercialUnavailable();
      const records: Records = new Map();
      for (const row of rows) if(row.document) { const doc = row.document as Doc; const p = entry('links',checked(doc.name.split('/').at(-1)!)); records.set(p,payload(doc,p)); }
      return records;
    },
    async commit(tx, changes) {
      const writes: Write[] = changes.map(c => c.payload === null ? { delete: prefix + '/' + c.path } : {
        update: { name: prefix + '/' + c.path, fields: { payload: { stringValue: c.payload }, ...(c.path.includes('/links/') ? { expiresAtMs: { integerValue: String(Math.trunc(parse(c.payload).expiresAtMs)) } } : {}), ...(c.path.startsWith(ROOT + '/config/restaurants/') ? { proExpiresAtMs: { integerValue: String(Math.max(0, Math.trunc(parse(c.payload).proExpiresAtMs || 0))) }, proRevoked: { booleanValue: parse(c.payload).proRevoked === true }, ...(Number.isSafeInteger(parse(c.payload).accountSession?.authTimeSec) ? {sessionAuthTimeSec:{integerValue:String(parse(c.payload).accountSession.authTimeSec)},sessionExpiresAtMs:{integerValue:String(parse(c.payload).accountSession.expiresAtMs)}} : {}), authorizedDevices: { mapValue: { fields: Object.fromEntries(Object.entries(parse(c.payload).devices || {}).filter(([,d]:[string,any]) => d.status === 'active').map(([id,d]:[string,any]) => [id,{stringValue:String(d.uid)}])) } } } : {}) } },
        ...(c.create ? { currentDocument: { exists: false } } : {}),
      });
      // Minimal owner-only notification projection; committed atomically with the private account record.
      for (const change of changes) {
        if (!change.path.startsWith(ROOT + '/config/restaurants/acct_') || change.payload === null) continue;
        const session = parse(change.payload).accountSession;
        if (!session || !Number.isSafeInteger(session.authTimeSec)) continue;
        if (change.path !== entry('restaurants','acct_'+session.uid)) throw new CommercialUnavailable();
        writes.push({update:{name:prefix+'/accountSessions/'+checked(session.uid),fields:{
          generation:{integerValue:String(session.generation)},
          authTimeSec:{integerValue:String(session.authTimeSec)},
          expiresAtMs:{integerValue:String(session.expiresAtMs)},
        }}});
      }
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
