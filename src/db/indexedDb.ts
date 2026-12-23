import {reconcileOrderOfferResponse} from '../utils/menuOffers';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { APP_CONFIG } from '../config/appConfig';
import { accountDatabaseName, boundAccountScope, localRestaurantIdForUser } from './accountScope';
import { recordOutboxCoalesced } from '../services/firebaseMetrics';
import type {
  CashSession,
  MenuProduct,
  OrderRecord,
  OutboxOp,
  RestaurantConfig,
  RestaurantInvitation,
  RestaurantMember,
  SyncConflict,
  TableNode,
  ThemeMode,
  UserRole,
} from '../types/models';
import { generateLocalId } from '../utils/currency';
import {
  createDefaultProducts,
  createDefaultRestaurant,
  createDefaultTables,
  LOCAL_RESTAURANT_ID,
} from './seedData';

interface MetaRecord {
  key: string;
  value: unknown;
}

interface ComanderoDBSchema extends DBSchema {
  meta: {
    key: string;
    value: MetaRecord;
  };
  restaurant: {
    key: string;
    value: RestaurantConfig;
  };
  tables: {
    key: string;
    value: TableNode;
    indexes: { 'by-restaurant': string };
  };
  products: {
    key: string;
    value: MenuProduct;
    indexes: { 'by-restaurant': string };
  };
  orders: {
    key: string;
    value: OrderRecord;
    indexes: { 'by-restaurant': string; 'by-status': string };
  };
  cashSessions: {
    key: string;
    value: CashSession;
    indexes: { 'by-restaurant': string };
  };
  members: {
    key: string;
    value: RestaurantMember;
  };
  invitations: {
    key: string;
    value: RestaurantInvitation;
  };
  outbox: {
    key: string;
    value: OutboxOp;
    indexes: { 'by-created': number; 'by-tenant': string };
  };
  conflicts: {
    key: string;
    value: SyncConflict;
    indexes: { 'by-tenant': string };
  };
}

export function makeTenantKey(restaurantId: string, uid?: string | null): string {
  const cleanRest = restaurantId || LOCAL_RESTAURANT_ID;
  const cleanUid = uid && uid.trim() ? uid.trim() : 'local';
  return `${cleanRest}::${cleanUid}`;
}

export function orderSeqMetaKey(tenantKey: string): string {
  return `nextOrderSeq::${tenantKey}`;
}

export function cloudSyncPausedMetaKey(uid: string): string {
  return `cloudSyncPaused::${uid}`;
}

export function cloudKnownUnlinkedMetaKey(uid: string): string {
  return `cloudKnownUnlinked::${uid}`;
}

export function onboardingCompletedMetaKey(uid: string): string {
  return `onboardingCompleted::${uid}`;
}

export function canCoalesceOutboxOp(existing: OutboxOp, incoming: OutboxOp): boolean {
  if (existing.failedPermanent || incoming.failedPermanent || existing.claimId) return false;
  if (existing.entityType !== incoming.entityType || existing.entityId !== incoming.entityId) {
    return false;
  }
  if (existing.action !== incoming.action) return false;

  // Standard upsert/delete coalescing for same entity without special atomic lock kind
  if (!existing.meta?.kind && !incoming.meta?.kind) {
    return true;
  }

  // Coalesce subsequent draft/order updates onto an unsent open_table_order op while preserving lock meta
  if (
    existing.entityType === 'order' &&
    existing.meta?.kind === 'open_table_order' &&
    !['cancelled','paid'].includes((incoming.payload as {status?:string})?.status || '') &&
    incoming.action === 'upsert' &&
    !incoming.meta?.kind
  ) {
    return true;
  }

  return false;
}

export function mergeCoalescedOutboxOp(existing: OutboxOp, incoming: OutboxOp): OutboxOp {
  return {
    ...incoming,
    id: existing.id,
    operationId: existing.operationId || incoming.operationId,
    meta: existing.meta?.kind === 'open_table_order' ? existing.meta : incoming.meta,
    baseVersion: existing.baseVersion,
    createdAtMs: existing.createdAtMs,
    retryCount: 0,
    nextRetryAt: incoming.nextRetryAt,
    lastError: undefined,
    failedPermanent: undefined,
    permanentReason: undefined,
  };
}

let dbPromise: Promise<IDBPDatabase<ComanderoDBSchema>> | null = null;

export function getDb(): Promise<IDBPDatabase<ComanderoDBSchema>> {
  const scope = boundAccountScope();
  if (!dbPromise) {
    dbPromise = openDB<ComanderoDBSchema>(accountDatabaseName(APP_CONFIG.dbName, scope), APP_CONFIG.dbVersion, {
      async upgrade(db, oldVersion, _newVersion, tx) {
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('restaurant')) {
          db.createObjectStore('restaurant', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('tables')) {
          const store = db.createObjectStore('tables', { keyPath: 'id' });
          store.createIndex('by-restaurant', 'restaurantId');
        }
        if (!db.objectStoreNames.contains('products')) {
          const store = db.createObjectStore('products', { keyPath: 'id' });
          store.createIndex('by-restaurant', 'restaurantId');
        }
        if (!db.objectStoreNames.contains('orders')) {
          const store = db.createObjectStore('orders', { keyPath: 'id' });
          store.createIndex('by-restaurant', 'restaurantId');
          store.createIndex('by-status', 'status');
        }
        if (!db.objectStoreNames.contains('cashSessions')) {
          const store = db.createObjectStore('cashSessions', { keyPath: 'id' });
          store.createIndex('by-restaurant', 'restaurantId');
        }
        if (!db.objectStoreNames.contains('members')) {
          db.createObjectStore('members', { keyPath: 'uid' });
        }
        if (!db.objectStoreNames.contains('invitations')) {
          db.createObjectStore('invitations', { keyPath: 'code' });
        }

        if (!db.objectStoreNames.contains('outbox')) {
          const store = db.createObjectStore('outbox', { keyPath: 'id' });
          store.createIndex('by-created', 'createdAtMs');
          store.createIndex('by-tenant', 'tenantKey');
        } else if (oldVersion < 2) {
          const store = tx.objectStore('outbox');
          if (!store.indexNames.contains('by-tenant')) {
            store.createIndex('by-tenant', 'tenantKey');
          }
          let cursor = await store.openCursor();
          while (cursor) {
            const val = cursor.value as Partial<OutboxOp> & { payload?: { restaurantId?: string } };
            if (!val.tenantKey) {
              const rId = val.restaurantId || val.payload?.restaurantId || LOCAL_RESTAURANT_ID;
              const uId = val.uid || 'local';
              await cursor.update({
                ...(val as OutboxOp),
                restaurantId: rId,
                uid: uId,
                tenantKey: makeTenantKey(rId, uId),
              });
            }
            cursor = await cursor.continue();
          }
        }

        if (!db.objectStoreNames.contains('conflicts')) {
          const store = db.createObjectStore('conflicts', { keyPath: 'id' });
          store.createIndex('by-tenant', 'tenantKey');
        } else if (oldVersion < 2) {
          const store = tx.objectStore('conflicts');
          if (!store.indexNames.contains('by-tenant')) {
            store.createIndex('by-tenant', 'tenantKey');
          }
          let cursor = await store.openCursor();
          while (cursor) {
            const val = cursor.value as Partial<SyncConflict> & {
              localSnapshot?: { restaurantId?: string };
            };
            if (!val.tenantKey) {
              const rId =
                val.restaurantId || val.localSnapshot?.restaurantId || LOCAL_RESTAURANT_ID;
              const uId = val.uid || 'local';
              await cursor.update({
                ...(val as SyncConflict),
                restaurantId: rId,
                uid: uId,
                tenantKey: makeTenantKey(rId, uId),
              });
            }
            cursor = await cursor.continue();
          }
        }
      },
    });
  }
  return dbPromise;
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  return false;
}

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const db = await getDb();
  const row = await db.get('meta', key);
  return row ? (row.value as T) : fallback;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await getDb();
  await db.put('meta', { key, value });
}

export interface LocalSnapshot {
  restaurant: RestaurantConfig;
  tables: TableNode[];
  products: MenuProduct[];
  orders: OrderRecord[];
  cashSessions: CashSession[];
  members: RestaurantMember[];
  invitations: RestaurantInvitation[];
  outbox: OutboxOp[];
  conflicts: SyncConflict[];
  activeRestaurantId: string;
  tenantKey: string;
  localRole: UserRole;
  localUserName: string;
  theme: ThemeMode;
  kitchenSoundEnabled: boolean;
  nextOrderNumber: number;
}

export interface LocalDeltaPayload {
  restaurant?: RestaurantConfig;
  tables?: TableNode[];
  products?: MenuProduct[];
  orders?: OrderRecord[];
  cashSessions?: CashSession[];
  removeCashSessionIds?: string[];
  conflicts?: SyncConflict[];
  removeConflictIds?: string[];
  outbox?: OutboxOp[];
  outboxUpdatedForTenant?: boolean;
  nextOrderNumber?: number;
}

export async function getOutboxForTenant(
  restaurantId: string,
  uid?: string | null
): Promise<OutboxOp[]> {
  const db = await getDb();
  const tenantKey = makeTenantKey(restaurantId, uid);
  const rows = await db.getAllFromIndex('outbox', 'by-tenant', tenantKey);
  return rows.sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export async function retryPermanentOutboxOpsForTenant(
  restaurantId: string,
  uid?: string | null
): Promise<OutboxOp[]> {
  const db = await getDb();
  const tenantKey = makeTenantKey(restaurantId, uid);
  const tx = db.transaction('outbox', 'readwrite');
  const rows = await tx.store.index('by-tenant').getAll(tenantKey);
  const now = Date.now();
  const updated: OutboxOp[] = [];
  for (const op of rows) {
    if (op.failedPermanent) {
      const next: OutboxOp = {
        ...op,
        retryCount: 0,
        nextRetryAt: now,
        failedPermanent: false,
        permanentReason: undefined,
        lastError: undefined,
      };
      await tx.store.put(next);
      updated.push(next);
    } else {
      updated.push(op);
    }
  }
  await tx.done;
  return updated.sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export async function ensureSeededAndLoad(
  explicitRestaurantId?: string,
  uid?: string | null
): Promise<LocalSnapshot> {
  const db = await getDb();
  const scope = boundAccountScope();
  if (scope !== null && uid !== scope) throw new Error('Cuenta local no autorizada.');
  const ownLocalId = localRestaurantIdForUser(scope);
  let activeRestaurantId = explicitRestaurantId || ownLocalId;
  if (activeRestaurantId.startsWith('local_')) activeRestaurantId = ownLocalId;

  let restaurant = await db.get('restaurant', activeRestaurantId);

  if (!restaurant) {
    if (activeRestaurantId && !activeRestaurantId.startsWith('local_')) {
      restaurant = createDefaultRestaurant(activeRestaurantId);
    } else {
      const targetLocalId = activeRestaurantId || LOCAL_RESTAURANT_ID;
      restaurant = createDefaultRestaurant(targetLocalId, scope || 'local_owner');
      const defaultTables = createDefaultTables(targetLocalId);
      const defaultProducts = createDefaultProducts(targetLocalId);
      const tx = db.transaction(['restaurant', 'tables', 'products', 'meta'], 'readwrite');
      await tx.objectStore('restaurant').put(restaurant);
      for (const t of defaultTables) {
        await tx.objectStore('tables').put(t);
      }
      for (const p of defaultProducts) {
        await tx.objectStore('products').put(p);
      }
      await tx.objectStore('meta').put({ key: 'activeRestaurantId', value: targetLocalId });
      await tx.done;
      activeRestaurantId = targetLocalId;
    }
  }

  const tenantKey = makeTenantKey(activeRestaurantId, uid);
  const seqMeta = await db.get('meta', orderSeqMetaKey(tenantKey));
  const legacySeqMeta = await db.get('meta', 'nextOrderNumber');
  const nextOrderNumber =
    typeof seqMeta?.value === 'number' && seqMeta.value >= 1
      ? seqMeta.value
      : typeof legacySeqMeta?.value === 'number' && legacySeqMeta.value >= 1
      ? legacySeqMeta.value
      : 1;

  const [
    tables,
    products,
    orders,
    cashSessions,
    members,
    invitations,
    outboxRaw,
    conflictsRaw,
    localRole,
    localUserName,
    theme,
    kitchenSoundEnabled,
  ] = await Promise.all([
    db.getAllFromIndex('tables', 'by-restaurant', activeRestaurantId),
    db.getAllFromIndex('products', 'by-restaurant', activeRestaurantId),
    db.getAllFromIndex('orders', 'by-restaurant', activeRestaurantId),
    db.getAllFromIndex('cashSessions', 'by-restaurant', activeRestaurantId),
    db.getAll('members'),
    db.getAll('invitations'),
    db.getAllFromIndex('outbox', 'by-tenant', tenantKey),
    db.getAllFromIndex('conflicts', 'by-tenant', tenantKey),
    getMeta<UserRole>('localRole', 'admin'),
    getMeta<string>('localUserName', 'Administrador'),
    getMeta<ThemeMode>('theme', 'light'),
    getMeta<boolean>('kitchenSoundEnabled', true),
  ]);

  return {
    restaurant,
    tables: tables.filter((t) => !t.deleted),
    products: products.filter((p) => !p.deleted),
    orders: orders.sort((a, b) => b.openedAtMs - a.openedAtMs),
    cashSessions: cashSessions.sort((a, b) => b.openedAtMs - a.openedAtMs),
    members: members.filter((m) => m.restaurantId === activeRestaurantId),
    invitations: invitations.filter((i) => i.restaurantId === activeRestaurantId),
    outbox: outboxRaw.sort((a, b) => a.createdAtMs - b.createdAtMs),
    conflicts: conflictsRaw.sort((a, b) => b.createdAtMs - a.createdAtMs),
    activeRestaurantId,
    tenantKey,
    localRole,
    localUserName,
    theme,
    kitchenSoundEnabled,
    nextOrderNumber,
  };
}

export interface AtomicMutationParams {
  expectedPromotionPaymentVersion?: number;
  remoteAcknowledgement?: boolean;
  restaurant?: RestaurantConfig;
  tables?: TableNode[];
  products?: MenuProduct[];
  orders?: OrderRecord[];
  cashSessions?: CashSession[];
  removeCashSessionIds?: string[];
  outboxOps?: Array<Omit<OutboxOp, 'id' | 'retryCount' | 'nextRetryAt' | 'createdAtMs'> & { id?: string }>;
  removeOutboxIds?: string[];
  conflicts?: SyncConflict[];
  removeConflictIds?: string[];
  meta?: Array<{ key: string; value: unknown }>;
}

/**
 * Performs entity saves, outbox queueing (with coalescing), conflict updates, and metadata updates
 * inside ONE single atomic IndexedDB readwrite transaction, returning the resulting delta & tenant outbox.
 */
export async function commitLocalMutation(params: AtomicMutationParams): Promise<{
  tenantOutbox?: OutboxOp[];
}> {
  const db = await getDb();
  const tx = db.transaction(
    ['restaurant', 'tables', 'products', 'orders', 'cashSessions', 'outbox', 'conflicts', 'meta'],
    'readwrite'
  );

  // Checkout journals also fence local writes while the remote outcome is unknown.
  const checkoutRows=await tx.objectStore('meta').getAll();
  const checkoutAttempts=checkoutRows.filter(row=>row.key.startsWith('checkoutPending::')).map(row=>row.value as CheckoutAttempt);
  const releaseLocks=checkoutRows.filter(row=>row.key.startsWith('checkoutRelease::')||row.key.startsWith('checkoutRecovery::')).map(row=>row.value as CheckoutReleaseJournal);
  for(const j of releaseLocks)if(j?.inspection)checkoutAttempts.push({restaurantId:j.restaurantId,orderId:j.orderId,cashSessionId:j.inspection.cashSessionId} as CheckoutAttempt);
  if(!params.remoteAcknowledgement&&checkoutAttempts.some(a=>a&&(
    (params.orders??[]).some(o=>o.restaurantId===a.restaurantId&&o.id===a.orderId)||
    (params.tables??[]).some(t=>t.restaurantId===a.restaurantId&&t.currentOrderId===a.orderId)||
    (params.cashSessions??[]).some(c=>c.restaurantId===a.restaurantId&&c.id===a.cashSessionId&&c.status!=='open')||
    (params.outboxOps??[]).some(o=>o.restaurantId===a.restaurantId&&(o.entityId===a.orderId||o.meta?.relatedOrderId===a.orderId))
  ))){await tx.done;throw new Error('Hay un cobro pendiente de conciliación.');}
  if(!params.remoteAcknowledgement){
    for(const t of params.tables??[]){
      const previous=await tx.objectStore('tables').get(t.id);
      if(previous&&checkoutAttempts.some(a=>a?.restaurantId===t.restaurantId&&a.orderId===previous.currentOrderId)){await tx.done;throw new Error('La mesa tiene un cobro pendiente.');}
    }
  }

  // Check within the same transaction as the financial mutation; a separate
  // preflight alone leaves a race with a promotion journal reserved in another tab.
  for(const order of params.orders??[]){
    if((await tx.objectStore('meta').get(promotionJournalKey(order.restaurantId,order.id)))?.value&&!params.remoteAcknowledgement){
      await tx.done;
      throw new Error('Hay una promoción sin confirmar. Recupera la cuenta antes de modificarla.');
    }
  }
  // Prevent two tabs from recording a promotional payment against the same local version.
  if(params.expectedPromotionPaymentVersion!==undefined){
    const order=params.orders?.[0],current=order?await tx.objectStore('orders').get(order.id):undefined;
    if(!order||params.orders?.length!==1||!current||current.restaurantId!==order.restaurantId||current.version!==params.expectedPromotionPaymentVersion||!current.appliedMenuOffer||JSON.stringify(current.appliedMenuOffer)!==JSON.stringify(order.appliedMenuOffer)||['paid','cancelled'].includes(current.status)){
      await tx.done;throw new Error('La cuenta promocional cambió en este dispositivo. Verifica el saldo antes de cobrar.');
    }
  }
  // Queue-only operations must not bypass the order journal guard.
  for(const op of params.outboxOps??[]){
    const ids=[...(op.entityType==='order'?[op.entityId]:[]),...(op.meta?.relatedOrderId?[op.meta.relatedOrderId]:[])];
    for(const id of ids)if((await tx.objectStore('meta').get(promotionJournalKey(op.restaurantId,id)))?.value){
      await tx.done;throw new Error('Hay una promoción pendiente de confirmar.');
    }
  }
  if (params.restaurant) {
    await tx.objectStore('restaurant').put(params.restaurant);
  }
  if (params.tables) {
    for (const t of params.tables) {
      await tx.objectStore('tables').put(t);
    }
  }
  if (params.products) {
    for (const p of params.products) {
      await tx.objectStore('products').put(p);
    }
  }
  if (params.orders) {
    for (const o of params.orders) {
      if(params.remoteAcknowledgement&&(await tx.objectStore('meta').get(promotionJournalKey(o.restaurantId,o.id)))?.value){
        const current=await tx.objectStore('orders').get(o.id);
        if(current&&current.version>o.version)continue;
      }
      await tx.objectStore('orders').put(o);
    }
  }
  if (params.cashSessions) {
    for (const s of params.cashSessions) {
      await tx.objectStore('cashSessions').put(s);
    }
  }
  if (params.removeCashSessionIds) {
    for (const id of params.removeCashSessionIds) {
      await tx.objectStore('cashSessions').delete(id);
    }
  }
  if (params.removeOutboxIds) {
    for (const id of params.removeOutboxIds) {
      await tx.objectStore('outbox').delete(id);
    }
  }

  let touchedTenantKey: string | undefined;
  let coalescedCount = 0;

  if (params.outboxOps && params.outboxOps.length > 0) {
    const outboxStore = tx.objectStore('outbox');
    const now = Date.now();
    const cachedTenantOps = new Map<string, OutboxOp[]>();

    for (const rawOp of params.outboxOps) {
      touchedTenantKey = rawOp.tenantKey;
      const op: OutboxOp = {
        ...rawOp,
        id: rawOp.id || generateLocalId('op'),
        retryCount: 0,
        nextRetryAt: now,
        createdAtMs: now,
      };
      let existingForTenant = cachedTenantOps.get(op.tenantKey);
      if (!existingForTenant) {
        existingForTenant = await outboxStore.index('by-tenant').getAll(op.tenantKey);
        cachedTenantOps.set(op.tenantKey, existingForTenant);
      }

      const matchIdx = existingForTenant.findIndex((item) => canCoalesceOutboxOp(item, op));
      if (matchIdx >= 0) {
        const merged = mergeCoalescedOutboxOp(existingForTenant[matchIdx], op);
        await outboxStore.put(merged);
        existingForTenant[matchIdx] = merged;
        coalescedCount += 1;
      } else {
        await outboxStore.put(op);
        existingForTenant.push(op);
      }
    }
  }

  if (params.removeConflictIds) {
    for (const id of params.removeConflictIds) {
      await tx.objectStore('conflicts').delete(id);
    }
  }
  if (params.conflicts) {
    for (const c of params.conflicts) {
      await tx.objectStore('conflicts').put(c);
    }
  }
  if (params.meta) {
    for (const m of params.meta) {
      await tx.objectStore('meta').put(m);
    }
  }

  let tenantOutbox: OutboxOp[] | undefined;
  if (touchedTenantKey) {
    const rows = await tx.objectStore('outbox').index('by-tenant').getAll(touchedTenantKey);
    tenantOutbox = rows.sort((a, b) => a.createdAtMs - b.createdAtMs);
  }

  await tx.done;

  if (coalescedCount > 0) {
    recordOutboxCoalesced(coalescedCount);
  }

  return { tenantOutbox };
}

export async function putRestaurantLocal(r: RestaurantConfig): Promise<void> {
  const db = await getDb();
  await db.put('restaurant', r);
}

export async function putTableLocal(t: TableNode): Promise<void> {
  const db = await getDb();
  await db.put('tables', t);
}

export async function putTablesBatchLocal(list: TableNode[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('tables', 'readwrite');
  for (const t of list) {
    await tx.store.put(t);
  }
  await tx.done;
}

export async function putProductLocal(p: MenuProduct): Promise<void> {
  const db = await getDb();
  await db.put('products', p);
}

export async function putOrderLocal(o: OrderRecord): Promise<void> {
  const db = await getDb();
  await db.put('orders', o);
}

export async function putCashSessionLocal(s: CashSession): Promise<void> {
  const db = await getDb();
  await db.put('cashSessions', s);
}

export async function putMemberLocal(m: RestaurantMember): Promise<void> {
  const db = await getDb();
  await db.put('members', m);
}

export async function putInvitationLocal(i: RestaurantInvitation): Promise<void> {
  const db = await getDb();
  await db.put('invitations', i);
}

export async function enqueueOutboxOp(op: OutboxOp): Promise<void> {
  await commitLocalMutation({ outboxOps: [op] });
}

export async function claimOutboxOp(id: string, claimId: string, now = Date.now()): Promise<OutboxOp | undefined> {
  const db = await getDb();
  const tx = db.transaction('outbox', 'readwrite');
  const op = await tx.store.get(id);
  if (!op || op.failedPermanent || op.nextRetryAt > now || (op.claimedUntilMs || 0) > now) {
    await tx.done; return undefined;
  }
  const claimed = {...op, claimId, claimedUntilMs:now+120000};
  await tx.store.put(claimed); await tx.done; return claimed;
}

export async function finishClaimedOutboxOp(op: OutboxOp, replacement?: OutboxOp): Promise<boolean> {
  const db = await getDb();
  const tx = db.transaction('outbox','readwrite');
  const current = await tx.store.get(op.id);
  if (!current || current.claimId !== op.claimId) { await tx.done; return false; }
  if (replacement) {
    await tx.store.put({...replacement,claimId:undefined,claimedUntilMs:undefined});
  } else {
    await tx.store.delete(op.id);
  }
  await tx.done; return true;
}

export async function removeOutboxOp(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('outbox', id);
}

export async function updateOutboxOp(op: OutboxOp): Promise<void> {
  const db = await getDb();
  await db.put('outbox', op);
}

export async function putConflictLocal(c: SyncConflict): Promise<void> {
  const db = await getDb();
  await db.put('conflicts', c);
}

export async function removeConflictLocal(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('conflicts', id);
}

export async function getPendingOutboxCountForTenant(
  restaurantId: string,
  uid?: string | null
): Promise<number> {
  const db = await getDb();
  const tenantKey = makeTenantKey(restaurantId, uid);
  return db.countFromIndex('outbox', 'by-tenant', tenantKey);
}

export async function getAllPendingOutboxCount(): Promise<number> {
  const db = await getDb();
  return db.count('outbox');
}

export async function getOrCreateDeviceId(): Promise<string> {
  const existing = await getMeta<string>('deviceId', '');
  if (existing && /^[a-zA-Z0-9_-]{8,128}$/.test(existing)) {
    return existing;
  }
  const created = generateLocalId('dev');
  await setMeta('deviceId', created);
  return created;
}

export async function switchActiveTenantContext(newRestaurantId: string): Promise<void> {
  await setMeta('activeRestaurantId', newRestaurantId);
}

export async function deactivateRevokedTenant(revokedRestaurantId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(
    ['restaurant', 'tables', 'products', 'orders', 'cashSessions', 'members', 'invitations', 'meta'],
    'readwrite'
  );

  if (revokedRestaurantId && !revokedRestaurantId.startsWith('local_')) {
    await tx.objectStore('restaurant').delete(revokedRestaurantId);

    const tableKeys = await tx.objectStore('tables').index('by-restaurant').getAllKeys(revokedRestaurantId);
    for (const k of tableKeys) await tx.objectStore('tables').delete(k);

    const prodKeys = await tx.objectStore('products').index('by-restaurant').getAllKeys(revokedRestaurantId);
    for (const k of prodKeys) await tx.objectStore('products').delete(k);

    const ordKeys = await tx.objectStore('orders').index('by-restaurant').getAllKeys(revokedRestaurantId);
    for (const k of ordKeys) await tx.objectStore('orders').delete(k);

    const csKeys = await tx.objectStore('cashSessions').index('by-restaurant').getAllKeys(revokedRestaurantId);
    for (const k of csKeys) await tx.objectStore('cashSessions').delete(k);
  }

  await tx.objectStore('members').clear();
  await tx.objectStore('invitations').clear();
  await tx.objectStore('meta').put({ key: 'activeRestaurantId', value: localRestaurantIdForUser(boundAccountScope()) });
  await tx.objectStore('meta').put({ key: 'localRole', value: 'mesero' });
  await tx.done;
}

export async function exportFullBackupJson(restaurantId: string): Promise<string> {
  const db = await getDb();
  const tx=db.transaction(['restaurant','tables','products','orders','cashSessions'],'readonly');
  const [restaurant,tables,products,orders,cashSessions]=await Promise.all([
    tx.objectStore('restaurant').get(restaurantId),
    tx.objectStore('tables').index('by-restaurant').getAll(restaurantId),
    tx.objectStore('products').index('by-restaurant').getAll(restaurantId),
    tx.objectStore('orders').index('by-restaurant').getAll(restaurantId),
    tx.objectStore('cashSessions').index('by-restaurant').getAll(restaurantId),
  ]);
  await tx.done;
  if(!restaurant)throw new Error('No se encontró la configuración del restaurante.');

  return JSON.stringify(
    {
      schemaVersion: 1,
      app: APP_CONFIG.appName,
      exportedAtMs: Date.now(),
      restaurant,
      tables:tables.filter(t=>!t.deleted),
      products:products.filter(p=>!p.deleted),
      orders,
      cashSessions,
    },
  );
}

/** Transactional local reconciliation; called only after a confirmed server change.
 * Do not add an outbox entry for a server-originated mutation. */
export async function reconcileLocalOrderOffer(params:{uid:string;restaurantId:string;orderId:string;expectedVersion:number;response:unknown}):Promise<OrderRecord|null>{
 if(boundAccountScope()!==params.uid)return null;
 const db=await getDb();
 if(boundAccountScope()!==params.uid)return null;
 const tx=db.transaction(['orders','outbox','conflicts'],'readwrite');
 const tenantKey=makeTenantKey(params.restaurantId,params.uid);
 const [order,ops,conflicts]=await Promise.all([
  tx.objectStore('orders').get(params.orderId),
  tx.objectStore('outbox').index('by-tenant').getAll(tenantKey),
  tx.objectStore('conflicts').index('by-tenant').getAll(tenantKey)
 ]);
 if(boundAccountScope()!==params.uid||!order||order.restaurantId!==params.restaurantId||
 ops.some(op=>op.entityId===order.id||op.meta?.relatedOrderId===order.id||!!order.tableId&&(op.entityId===order.tableId||op.meta?.tableId===order.tableId||op.meta?.targetTableId===order.tableId))||
 conflicts.some(c=>c.entityId===order.id||!!order.tableId&&c.entityId===order.tableId)){await tx.done;return null;}
 const updated=reconcileOrderOfferResponse(order,params.expectedVersion,params.response);
 if(updated&&updated!==order)await tx.objectStore('orders').put(updated);
 await tx.done;return updated;
}

export const promotionJournalKey=(restaurantId:string,orderId:string)=>'promotionPending::'+restaurantId+'::'+orderId;
export async function assertNoPendingPromotion(restaurantId:string,orderId:string){
 const db=await getDb();
 if((await db.get('meta',promotionJournalKey(restaurantId,orderId)))?.value||(await db.get('meta',checkoutAttemptKey(restaurantId,orderId)))||(await db.get('meta',checkoutReleaseKey(restaurantId,orderId)))||(await db.get('meta',checkoutRecoveryKey(restaurantId,orderId))))throw new Error('Hay una promoción sin confirmar. Revisa la cuenta antes de modificarla o cobrarla.');
}

/** Clear the exact journal and reconcile a fresh server snapshot in the same transaction.
 * Any pending local mutation, conflict or newer local version retains the journal. */
export async function completePromotionRecovery(params:{uid:string;restaurantId:string;order:OrderRecord;minimumVersion:number;pending:unknown}):Promise<OrderRecord|null>{
 if(boundAccountScope()!==params.uid||params.order.restaurantId!==params.restaurantId||!Number.isSafeInteger(params.minimumVersion)||params.order.version<params.minimumVersion)return null;
 const db=await getDb();if(boundAccountScope()!==params.uid)return null;
 const tx=db.transaction(['orders','outbox','conflicts','meta'],'readwrite'),tenantKey=makeTenantKey(params.restaurantId,params.uid),key=promotionJournalKey(params.restaurantId,params.order.id);
 const [local,ops,conflicts,journal]=await Promise.all([tx.objectStore('orders').get(params.order.id),tx.objectStore('outbox').index('by-tenant').getAll(tenantKey),tx.objectStore('conflicts').index('by-tenant').getAll(tenantKey),tx.objectStore('meta').get(key)]);
 const ids=new Set([params.order.id,params.order.tableId,local?.tableId].filter(Boolean));
 if(boundAccountScope()!==params.uid||!local||local.restaurantId!==params.restaurantId||local.version>params.order.version||!journal||JSON.stringify(journal.value)!==JSON.stringify(params.pending)||ops.some(o=>ids.has(o.entityId)||ids.has(o.meta?.relatedOrderId)||ids.has(o.meta?.tableId)||ids.has(o.meta?.targetTableId))||conflicts.some(c=>ids.has(c.entityId))){await tx.done;return null;}
 // A changed payment/table relationship requires ordinary sync reconciliation first.
 // Never clear the journal on an isolated order snapshot that would leave cash or
 // the floor plan inconsistent with the persisted local records.
 if(local.tableId!==params.order.tableId||local.paidAmount!==params.order.paidAmount||JSON.stringify(local.payments)!==JSON.stringify(params.order.payments)||(['paid','cancelled'].includes(local.status)!==['paid','cancelled'].includes(params.order.status))){await tx.done;return null;}
 await tx.objectStore('orders').put(params.order);await tx.objectStore('meta').delete(key);await tx.done;return params.order;
}

/** Reserve an exact promotion attempt only if the persisted order still matches
 * its quoted version and no local operation or conflict arrived during authorization. */
export async function reserveOrderPromotion(params:{uid:string;restaurantId:string;orderId:string;expectedVersion:number;pending:unknown}):Promise<boolean>{
 if(boundAccountScope()!==params.uid)return false;
 const db=await getDb();if(boundAccountScope()!==params.uid)return false;
 const tx=db.transaction(['orders','meta','outbox','conflicts'],'readwrite');
 const key=promotionJournalKey(params.restaurantId,params.orderId),tenantKey=makeTenantKey(params.restaurantId,params.uid);
 const [order,journal,checkout,release,recovery,ops,conflicts]=await Promise.all([tx.objectStore('orders').get(params.orderId),tx.objectStore('meta').get(key),tx.objectStore('meta').get(checkoutAttemptKey(params.restaurantId,params.orderId)),tx.objectStore('meta').get(checkoutReleaseKey(params.restaurantId,params.orderId)),tx.objectStore('meta').get(checkoutRecoveryKey(params.restaurantId,params.orderId)),tx.objectStore('outbox').index('by-tenant').getAll(tenantKey),tx.objectStore('conflicts').index('by-tenant').getAll(tenantKey)]);
 const ids=new Set<string>([params.orderId,...(order?.tableId?[order.tableId]:[])]);
 if(boundAccountScope()!==params.uid||!order||order.restaurantId!==params.restaurantId||order.version!==params.expectedVersion||order.paidAmount!==0||order.payments.length||['paid','cancelled'].includes(order.status)||journal||checkout||release||recovery||ops.some(o=>ids.has(o.entityId)||ids.has(o.meta?.relatedOrderId??'')||ids.has(o.meta?.tableId??'')||ids.has(o.meta?.targetTableId??''))||conflicts.some(c=>ids.has(c.entityId))){await tx.done;return false;}
 await tx.objectStore('meta').put({key,value:params.pending});await tx.done;return true;
}


// A checkout attempt must be durable before requesting authorization. A lost
// response is ambiguous: retain the exact attempt, never generate a replacement.
export interface CheckoutAttempt {
 uid:string; restaurantId:string; orderId:string; orderVersion:number;
 cashSessionId:string; deviceId:string; generation:number; attemptId:string;
}
export const checkoutAttemptKey=(restaurantId:string,orderId:string)=>'checkoutPending::'+restaurantId+'::'+orderId;
const validCheckoutAttempt=(a:CheckoutAttempt)=>[a.uid,a.restaurantId,a.orderId,a.cashSessionId,a.deviceId,a.attemptId].every(v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v))&&Number.isSafeInteger(a.orderVersion)&&a.orderVersion>0&&Number.isSafeInteger(a.generation)&&a.generation>0;
const sameCheckoutAttempt=(a:CheckoutAttempt,b:CheckoutAttempt)=>a.uid===b.uid&&a.restaurantId===b.restaurantId&&a.orderId===b.orderId&&a.orderVersion===b.orderVersion&&a.cashSessionId===b.cashSessionId&&a.deviceId===b.deviceId&&a.generation===b.generation&&a.attemptId===b.attemptId;
export async function reserveCheckoutAttempt(input:CheckoutAttempt):Promise<boolean>{
 if(!validCheckoutAttempt(input)||boundAccountScope()!==input.uid)return false;
 const db=await getDb();if(boundAccountScope()!==input.uid)return false;
 const tx=db.transaction(['orders','cashSessions','meta','outbox','conflicts'],'readwrite');
 const key=checkoutAttemptKey(input.restaurantId,input.orderId),tenant=makeTenantKey(input.restaurantId,input.uid);
 const [order,cash,journal,promotion,release,recovery,ops,conflicts]=await Promise.all([
  tx.objectStore('orders').get(input.orderId),tx.objectStore('cashSessions').get(input.cashSessionId),tx.objectStore('meta').get(key),tx.objectStore('meta').get(promotionJournalKey(input.restaurantId,input.orderId)),tx.objectStore('meta').get(checkoutReleaseKey(input.restaurantId,input.orderId)),tx.objectStore('meta').get(checkoutRecoveryKey(input.restaurantId,input.orderId)),tx.objectStore('outbox').index('by-tenant').getAll(tenant),tx.objectStore('conflicts').index('by-tenant').getAll(tenant)]);
 if(boundAccountScope()!==input.uid||release||recovery){await tx.done;return false;}
 if(journal){const saved=journal.value as CheckoutAttempt;await tx.done;return !!saved&&validCheckoutAttempt(saved)&&sameCheckoutAttempt(saved,input);}
 const ids=new Set([input.orderId,input.cashSessionId,order?.tableId].filter(Boolean));
 if(!order||order.restaurantId!==input.restaurantId||order.version!==input.orderVersion||!order.appliedMenuOffer||!['open','delivered'].includes(order.status)||order.total<=order.paidAmount||!cash||cash.restaurantId!==input.restaurantId||cash.status!=='open'||promotion||ops.some(o=>ids.has(o.entityId)||ids.has(o.meta?.relatedOrderId)||ids.has(o.meta?.tableId)||ids.has(o.meta?.targetTableId))||conflicts.some(c=>ids.has(c.entityId))){await tx.done;return false;}
 await tx.objectStore('meta').put({key,value:{...input}});await tx.done;return true;
}
export async function readCheckoutAttempt(uid:string,restaurantId:string,orderId:string):Promise<CheckoutAttempt|null>{
 if(boundAccountScope()!==uid)return null;
 const db=await getDb();if(boundAccountScope()!==uid)return null;
 const record=await db.get('meta',checkoutAttemptKey(restaurantId,orderId));
 if(boundAccountScope()!==uid||!record)return null;
 const saved=record.value as CheckoutAttempt;
 if(!saved||!validCheckoutAttempt(saved)||saved.uid!==uid||saved.restaurantId!==restaurantId||saved.orderId!==orderId)throw new Error('Existe una reserva de cobro que requiere revisión.');
 return saved;
}
// Deliberately no generic clear helper: only a future authoritative settlement
// or audited recovery transaction may remove this journal.


// Persist only the exact financial payload and authenticated claim epoch. Never
// store bearer tokens or payment card details. A retry must reuse this payload.
export interface CheckoutSettlementPayment {
 paymentId:string;methodId:string;amount:number;receivedAmount:number;
}
export interface CheckoutSettlementJournal {
 attempt:CheckoutAttempt;authTimeSec:number;tip:number;payments:CheckoutSettlementPayment[];
}
export const checkoutSettlementKey=(restaurantId:string,orderId:string)=>'checkoutSettlement::'+restaurantId+'::'+orderId;
const settlementId=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
const settlementMoney=(v:unknown,max=600000000):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=max;
function canonicalSettlement(raw:CheckoutSettlementJournal):CheckoutSettlementJournal|null{
 if(!raw?.attempt||!validCheckoutAttempt(raw.attempt)||!Number.isSafeInteger(raw.authTimeSec)||raw.authTimeSec<1||!settlementMoney(raw.tip,100000000)||!Array.isArray(raw.payments)||raw.payments.length<1||raw.payments.length>20)return null;
 const ids=new Set<string>(),payments:CheckoutSettlementPayment[]=[];
 for(const p of raw.payments){
  if(!p||!settlementId(p.paymentId)||ids.has(p.paymentId)||!settlementId(p.methodId)||!settlementMoney(p.amount)||p.amount===0||!settlementMoney(p.receivedAmount)||p.receivedAmount<p.amount)return null;
  ids.add(p.paymentId);payments.push({paymentId:p.paymentId,methodId:p.methodId,amount:p.amount,receivedAmount:p.receivedAmount});
 }
 const {uid,restaurantId,orderId,orderVersion,cashSessionId,deviceId,generation,attemptId}=raw.attempt;
 return {attempt:{uid,restaurantId,orderId,orderVersion,cashSessionId,deviceId,generation,attemptId},authTimeSec:raw.authTimeSec,tip:raw.tip,payments};
}
export async function reserveCheckoutSettlement(raw:CheckoutSettlementJournal):Promise<boolean>{
 const input=canonicalSettlement(raw);if(!input||boundAccountScope()!==input.attempt.uid)return false;
 const a=input.attempt,db=await getDb();if(boundAccountScope()!==a.uid)return false;
 const tx=db.transaction(['orders','cashSessions','meta','outbox','conflicts'],'readwrite');
 const meta=tx.objectStore('meta'),key=checkoutSettlementKey(a.restaurantId,a.orderId),tenant=makeTenantKey(a.restaurantId,a.uid);
 const [reservation,saved,order,cash,promotion,release,recovery,ops,conflicts]=await Promise.all([meta.get(checkoutAttemptKey(a.restaurantId,a.orderId)),meta.get(key),tx.objectStore('orders').get(a.orderId),tx.objectStore('cashSessions').get(a.cashSessionId),meta.get(promotionJournalKey(a.restaurantId,a.orderId)),meta.get(checkoutReleaseKey(a.restaurantId,a.orderId)),meta.get(checkoutRecoveryKey(a.restaurantId,a.orderId)),tx.objectStore('outbox').index('by-tenant').getAll(tenant),tx.objectStore('conflicts').index('by-tenant').getAll(tenant)]);
 if(boundAccountScope()!==a.uid||release||recovery||!reservation?.value||!sameCheckoutAttempt(reservation.value as CheckoutAttempt,a)){await tx.done;return false;}
 if(saved){const prior=canonicalSettlement(saved.value as CheckoutSettlementJournal);await tx.done;return !!prior&&JSON.stringify(prior)===JSON.stringify(input);}
 const ids=new Set([a.orderId,a.cashSessionId,order?.tableId].filter(Boolean));
 if(!order||order.restaurantId!==a.restaurantId||order.version!==a.orderVersion||!order.appliedMenuOffer||!['open','delivered'].includes(order.status)||!cash||cash.restaurantId!==a.restaurantId||cash.status!=='open'||promotion||ops.some(o=>ids.has(o.entityId)||ids.has(o.meta?.relatedOrderId)||ids.has(o.meta?.tableId)||ids.has(o.meta?.targetTableId))||conflicts.some(c=>ids.has(c.entityId))){await tx.done;return false;}
 await meta.put({key,value:input});await tx.done;return true;
}
export async function readCheckoutSettlement(uid:string,restaurantId:string,orderId:string):Promise<CheckoutSettlementJournal|null>{
 if(boundAccountScope()!==uid)return null;
 const db=await getDb();if(boundAccountScope()!==uid)return null;
 const record=await db.get('meta',checkoutSettlementKey(restaurantId,orderId));
 if(boundAccountScope()!==uid||!record)return null;
 const saved=canonicalSettlement(record.value as CheckoutSettlementJournal);
 if(!saved||saved.attempt.uid!==uid||saved.attempt.restaurantId!==restaurantId||saved.attempt.orderId!==orderId)throw new Error('Liquidación pendiente requiere conciliación.');
 return saved;
}
// No deletion on timeout, HTTP error, or receipt alone. A subsequent atomic
// reconciliation must confirm order, cash and table before clearing both journals.


/** Reconcile verified server records and remove both journals in one transaction.
 * Caller must obtain snapshots directly from the server after validating receipt.
 * Never replace a newer local version or discard unresolved local operations. */
export async function completeCheckoutSettlement(params:{
 journal:CheckoutSettlementJournal;
 receipt:import('../services/checkoutClaimClient').CheckoutSettlementReceipt;
 order:OrderRecord;cash:CashSession;table:TableNode|null;
}):Promise<boolean>{
 const journal=canonicalSettlement(params.journal);
 if(!journal)return false;
 const a=journal.attempt,{receipt,order,cash,table}=params;
 if(boundAccountScope()!==a.uid)return false;
 // Digest verification uses WebCrypto, outside the IndexedDB transaction.
 const {matchesCheckoutSettlement}=await import('../services/checkoutClaimClient');
 if(!await matchesCheckoutSettlement(journal,receipt)||boundAccountScope()!==a.uid)return false;
 if(order.id!==a.orderId||order.restaurantId!==a.restaurantId||order.status!=='paid'||order.version!==receipt.settledVersion||order.paidAmount!==receipt.paidAmount||order.total!==receipt.paidAmount||order.tip!==journal.tip||!order.appliedMenuOffer||!Array.isArray(order.payments)||order.payments.reduce((sum,p)=>sum+p.amount,0)!==order.paidAmount)return false;
 if(!journal.payments.every(p=>{const matches=order.payments.filter(x=>x.paymentId===p.paymentId);return matches.length===1&&matches[0].methodId===p.methodId&&matches[0].amount===p.amount&&matches[0].receivedAmount===p.receivedAmount&&matches[0].cashierId===a.uid;}))return false;
 if(cash.id!==a.cashSessionId||cash.restaurantId!==a.restaurantId||!Number.isSafeInteger(cash.version)||cash.version<1||!settlementMoney(cash.totalSales,Number.MAX_SAFE_INTEGER)||!settlementMoney(cash.expectedCash,Number.MAX_SAFE_INTEGER)||!Array.isArray(cash.appliedPaymentIds)||!journal.payments.every(p=>cash.appliedPaymentIds!.includes(p.paymentId))||cash.totalSales<journal.payments.reduce((sum,p)=>sum+p.amount,0))return false;
 if(order.tableId?(!table||table.id!==order.tableId||table.restaurantId!==a.restaurantId||table.currentOrderId===order.id||!Number.isSafeInteger(table.version)||table.version<1):table!==null)return false;
 const db=await getDb();if(boundAccountScope()!==a.uid)return false;
 const tx=db.transaction(['orders','cashSessions','tables','meta','outbox','conflicts'],'readwrite');
 const meta=tx.objectStore('meta'),attemptKey=checkoutAttemptKey(a.restaurantId,a.orderId),settlementKey=checkoutSettlementKey(a.restaurantId,a.orderId),tenant=makeTenantKey(a.restaurantId,a.uid);
 const [reservation,saved,localOrder,localCash,localTable,promotion,ops,issues]=await Promise.all([
  meta.get(attemptKey),meta.get(settlementKey),tx.objectStore('orders').get(a.orderId),tx.objectStore('cashSessions').get(a.cashSessionId),table?tx.objectStore('tables').get(table.id):Promise.resolve(undefined),meta.get(promotionJournalKey(a.restaurantId,a.orderId)),tx.objectStore('outbox').index('by-tenant').getAll(tenant),tx.objectStore('conflicts').index('by-tenant').getAll(tenant)]);
 const prior=saved?canonicalSettlement(saved.value as CheckoutSettlementJournal):null;
 const ids=new Set([a.orderId,a.cashSessionId,order.tableId].filter(Boolean));
 if(boundAccountScope()!==a.uid||!reservation?.value||!sameCheckoutAttempt(reservation.value as CheckoutAttempt,a)||!prior||JSON.stringify(prior)!==JSON.stringify(journal)||promotion||
 !localOrder||localOrder.restaurantId!==a.restaurantId||localOrder.tableId!==order.tableId||localOrder.version>order.version||!localCash||localCash.restaurantId!==a.restaurantId||localCash.version>cash.version||
 (table&&(!localTable||localTable.restaurantId!==a.restaurantId||localTable.version>table.version))||
 ops.some(o=>ids.has(o.entityId)||ids.has(o.meta?.relatedOrderId)||ids.has(o.meta?.tableId)||ids.has(o.meta?.targetTableId)||ids.has(o.meta?.cashSessionId))||issues.some(c=>ids.has(c.entityId))){await tx.done;return false;}
 if(localOrder.version===a.orderVersion&&JSON.stringify(localOrder.appliedMenuOffer)!==JSON.stringify(order.appliedMenuOffer)){await tx.done;return false;}
 await tx.objectStore('orders').put(order);await tx.objectStore('cashSessions').put(cash);
 if(table)await tx.objectStore('tables').put(table);
 await meta.delete(attemptKey);await meta.delete(settlementKey);await tx.done;return true;
}


/** Only a validated server audit plus the exact released order version may
 * remove a local checkout reservation. No cash or table writes are made. */
export async function completeCheckoutRelease(params:{
 uid:string;audit:import('../services/checkoutClaimClient').CheckoutReleaseAudit;order:OrderRecord;
}):Promise<boolean>{
 const {uid,audit:a,order}=params;
 if(boundAccountScope()!==uid||!a||a.outcome!=='released_without_payment'||a.ownerUid!==uid||
 ![uid,a.restaurantId,a.orderId,a.attemptId,a.cashSessionId,a.claimedBy].every(settlementId)||
 !Number.isSafeInteger(a.originalVersion)||a.originalVersion<1||!Number.isSafeInteger(a.resolvedVersion)||a.resolvedVersion!==a.originalVersion+1||
 !Number.isSafeInteger(a.resolvedAtMs)||a.resolvedAtMs<1||typeof a.reason!=='string'||a.reason.trim().length<10||a.reason.length>500||
 !settlementMoney(a.previousPaidAmount)||order.id!==a.orderId||order.restaurantId!==a.restaurantId||order.version!==a.resolvedVersion||
 !order.appliedMenuOffer||!['open','delivered'].includes(order.status)||order.paidAmount!==a.previousPaidAmount||
 !Array.isArray(order.payments)||order.payments.reduce((sum,p)=>sum+p.amount,0)!==a.previousPaidAmount||order.total<=order.paidAmount)return false;
 const db=await getDb();if(boundAccountScope()!==uid)return false;
 const tx=db.transaction(['orders','meta','outbox','conflicts'],'readwrite'),meta=tx.objectStore('meta'),tenant=makeTenantKey(a.restaurantId,uid);
 const attemptKey=checkoutAttemptKey(a.restaurantId,a.orderId),settlementKey=checkoutSettlementKey(a.restaurantId,a.orderId);
 const releaseKey=checkoutReleaseKey(a.restaurantId,a.orderId);
 const [reservation,settlement,release,local,promotion,ops,issues]=await Promise.all([meta.get(attemptKey),meta.get(settlementKey),meta.get(releaseKey),tx.objectStore('orders').get(a.orderId),meta.get(promotionJournalKey(a.restaurantId,a.orderId)),tx.objectStore('outbox').index('by-tenant').getAll(tenant),tx.objectStore('conflicts').index('by-tenant').getAll(tenant)]);
 const attempt=reservation?.value as CheckoutAttempt|undefined;
 const ids=new Set([a.orderId,a.cashSessionId,order.tableId].filter(Boolean));
 if(boundAccountScope()!==uid||!local||local.restaurantId!==a.restaurantId||![a.originalVersion,a.resolvedVersion].includes(local.version)||local.tableId!==order.tableId||local.status!==order.status||local.paidAmount!==order.paidAmount||local.total!==order.total||
 JSON.stringify(local.payments)!==JSON.stringify(order.payments)||JSON.stringify(local.appliedMenuOffer)!==JSON.stringify(order.appliedMenuOffer)||promotion||
 ops.some(o=>ids.has(o.entityId)||ids.has(o.meta?.relatedOrderId)||ids.has(o.meta?.tableId)||ids.has(o.meta?.targetTableId)||ids.has(o.meta?.cashSessionId))||issues.some(c=>ids.has(c.entityId))){await tx.done;return false;}
 if(reservation&&(!attempt||!validCheckoutAttempt(attempt)||attempt.uid!==uid||attempt.uid!==a.claimedBy||attempt.restaurantId!==a.restaurantId||attempt.orderId!==a.orderId||attempt.orderVersion!==a.originalVersion||attempt.attemptId!==a.attemptId||attempt.cashSessionId!==a.cashSessionId)){await tx.done;return false;}
 // A financial payload may represent actual money received. Never discard it
 // through the no-money path; leave it for explicit financial reconciliation.
 if(settlement){await tx.done;return false;}
 if(release){const j=canonicalRelease(release.value as CheckoutReleaseJournal);if(!j||j.uid!==uid||j.restaurantId!==a.restaurantId||j.orderId!==a.orderId||j.reason!==a.reason||j.inspection.attemptId!==a.attemptId||j.inspection.orderVersion!==a.originalVersion||j.inspection.cashSessionId!==a.cashSessionId||j.inspection.claimedBy!==a.claimedBy||j.inspection.paidAmount!==a.previousPaidAmount){await tx.done;return false;}}
 await tx.objectStore('orders').put(order);
 if(reservation)await meta.delete(attemptKey);
 if(release)await meta.delete(releaseKey);
 await tx.done;return true;
}


// Persist the owner's exact attestation before the network request. A lost
// response can be retried against the same immutable server audit.
export interface CheckoutReleaseJournal{
 uid:string;restaurantId:string;orderId:string;inspection:Extract<import('../services/checkoutClaimClient').CheckoutRecoveryInspection,{outcome:'pending_review'}>;reason:string;noMoneyReceived:true;
}
export const checkoutReleaseKey=(restaurantId:string,orderId:string)=>'checkoutRelease::'+restaurantId+'::'+orderId;
function canonicalRelease(j:CheckoutReleaseJournal):CheckoutReleaseJournal|null{
 const p=j?.inspection;
 if(!j||!p||p.outcome!=='pending_review'||j.noMoneyReceived!==true||![j.uid,j.restaurantId,j.orderId,p.attemptId,p.cashSessionId,p.claimedBy].every(settlementId)||!Number.isSafeInteger(p.orderVersion)||p.orderVersion<1||!settlementMoney(p.createdAtMs,Number.MAX_SAFE_INTEGER)||!settlementMoney(p.paidAmount)||!settlementMoney(p.total)||p.total<=p.paidAmount||typeof j.reason!=='string'||j.reason.trim().length<10||j.reason.trim().length>500)return null;
 return {uid:j.uid,restaurantId:j.restaurantId,orderId:j.orderId,inspection:{outcome:'pending_review',attemptId:p.attemptId,orderVersion:p.orderVersion,cashSessionId:p.cashSessionId,claimedBy:p.claimedBy,createdAtMs:p.createdAtMs,paidAmount:p.paidAmount,total:p.total},reason:j.reason.trim(),noMoneyReceived:true};
}
export async function reserveCheckoutRelease(raw:CheckoutReleaseJournal):Promise<boolean>{
 const j=canonicalRelease(raw);if(!j||boundAccountScope()!==j.uid)return false;
 const db=await getDb();if(boundAccountScope()!==j.uid)return false;
 const tx=db.transaction(['meta','orders','outbox','conflicts'],'readwrite'),m=tx.objectStore('meta'),p=j.inspection,key=checkoutReleaseKey(j.restaurantId,j.orderId),tenant=makeTenantKey(j.restaurantId,j.uid);
 const [saved,attempt,settlement,recovery,order,promotion,ops,issues]=await Promise.all([m.get(key),m.get(checkoutAttemptKey(j.restaurantId,j.orderId)),m.get(checkoutSettlementKey(j.restaurantId,j.orderId)),m.get(checkoutRecoveryKey(j.restaurantId,j.orderId)),tx.objectStore('orders').get(j.orderId),m.get(promotionJournalKey(j.restaurantId,j.orderId)),tx.objectStore('outbox').index('by-tenant').getAll(tenant),tx.objectStore('conflicts').index('by-tenant').getAll(tenant)]);
 if(boundAccountScope()!==j.uid||settlement||recovery){await tx.done;return false;}
 if(saved){const prior=canonicalRelease(saved.value as CheckoutReleaseJournal);await tx.done;return !!prior&&JSON.stringify(prior)===JSON.stringify(j);}
 const a=attempt?.value as CheckoutAttempt|undefined,ids=new Set([j.orderId,p.cashSessionId,order?.tableId].filter(Boolean));
 if(!order||order.restaurantId!==j.restaurantId||order.version!==p.orderVersion||order.paidAmount!==p.paidAmount||order.total!==p.total||!order.appliedMenuOffer||!['open','delivered'].includes(order.status)||promotion||(attempt&&(!a||!validCheckoutAttempt(a)||a.uid!==j.uid||a.uid!==p.claimedBy||a.attemptId!==p.attemptId||a.restaurantId!==j.restaurantId||a.orderId!==j.orderId||a.cashSessionId!==p.cashSessionId||a.orderVersion!==p.orderVersion))||ops.some(o=>ids.has(o.entityId)||ids.has(o.meta?.relatedOrderId)||ids.has(o.meta?.tableId)||ids.has(o.meta?.targetTableId)||ids.has(o.meta?.cashSessionId))||issues.some(c=>ids.has(c.entityId))){await tx.done;return false;}
 await m.put({key,value:j});await tx.done;return true;
}
export async function readCheckoutRelease(uid:string,restaurantId:string,orderId:string):Promise<CheckoutReleaseJournal|null>{
 if(boundAccountScope()!==uid)return null;
 const db=await getDb();if(boundAccountScope()!==uid)return null;
 const row=await db.get('meta',checkoutReleaseKey(restaurantId,orderId));
 if(boundAccountScope()!==uid||!row)return null;
 const j=canonicalRelease(row.value as CheckoutReleaseJournal);
 if(!j||j.uid!==uid||j.restaurantId!==restaurantId||j.orderId!==orderId)throw new Error('Liberación pendiente requiere revisión.');
 return j;
}


// Owner recovery has its own durable payload: it may resolve a claim created by
// a different cashier or device. Preserve any original payment journal.
export interface CheckoutRecoveryJournal {
 uid:string;restaurantId:string;orderId:string;
 inspection:CheckoutReleaseJournal['inspection'];reason:string;moneyReceived:true;
 tip:number;payments:CheckoutSettlementPayment[];
}
export const checkoutRecoveryKey=(restaurantId:string,orderId:string)=>'checkoutRecovery::'+restaurantId+'::'+orderId;
function canonicalRecovery(j:CheckoutRecoveryJournal):CheckoutRecoveryJournal|null{
 if(!j||j.moneyReceived!==true)return null;
 const base=canonicalRelease({uid:j.uid,restaurantId:j.restaurantId,orderId:j.orderId,inspection:j.inspection,reason:j.reason,noMoneyReceived:true});
 if(!base||!settlementMoney(j.tip,100000000)||!Array.isArray(j.payments)||j.payments.length<1||j.payments.length>20)return null;
 const ids=new Set<string>(),payments:CheckoutSettlementPayment[]=[];
 for(const p of j.payments){
  if(!p||!settlementId(p.paymentId)||ids.has(p.paymentId)||!settlementId(p.methodId)||!settlementMoney(p.amount)||p.amount===0||!settlementMoney(p.receivedAmount)||p.receivedAmount<p.amount)return null;
  ids.add(p.paymentId);payments.push({paymentId:p.paymentId,methodId:p.methodId,amount:p.amount,receivedAmount:p.receivedAmount});
 }
 return {uid:base.uid,restaurantId:base.restaurantId,orderId:base.orderId,inspection:base.inspection,reason:base.reason,moneyReceived:true,tip:j.tip,payments};
}
export async function reserveCheckoutRecovery(raw:CheckoutRecoveryJournal):Promise<boolean>{
 const j=canonicalRecovery(raw);if(!j||boundAccountScope()!==j.uid)return false;
 const db=await getDb();if(boundAccountScope()!==j.uid)return false;
 const tx=db.transaction(['orders','meta','outbox','conflicts'],'readwrite'),m=tx.objectStore('meta'),p=j.inspection,key=checkoutRecoveryKey(j.restaurantId,j.orderId),tenant=makeTenantKey(j.restaurantId,j.uid);
 const [saved,attempt,settlement,release,order,promotion,ops,issues]=await Promise.all([m.get(key),m.get(checkoutAttemptKey(j.restaurantId,j.orderId)),m.get(checkoutSettlementKey(j.restaurantId,j.orderId)),m.get(checkoutReleaseKey(j.restaurantId,j.orderId)),tx.objectStore('orders').get(j.orderId),m.get(promotionJournalKey(j.restaurantId,j.orderId)),tx.objectStore('outbox').index('by-tenant').getAll(tenant),tx.objectStore('conflicts').index('by-tenant').getAll(tenant)]);
 if(boundAccountScope()!==j.uid||release){await tx.done;return false;}
 if(saved){const prior=canonicalRecovery(saved.value as CheckoutRecoveryJournal);await tx.done;return !!prior&&JSON.stringify(prior)===JSON.stringify(j);}
 const a=attempt?.value as CheckoutAttempt|undefined,prior=settlement?canonicalSettlement(settlement.value as CheckoutSettlementJournal):null;
 const ids=new Set([j.orderId,p.cashSessionId,order?.tableId].filter(Boolean));
 if(!order||order.restaurantId!==j.restaurantId||order.version!==p.orderVersion||order.paidAmount!==p.paidAmount||order.total!==p.total||!order.appliedMenuOffer||!['open','delivered'].includes(order.status)||promotion||
 (attempt&&(!a||!validCheckoutAttempt(a)||a.uid!==j.uid||a.uid!==p.claimedBy||a.attemptId!==p.attemptId||a.restaurantId!==j.restaurantId||a.orderId!==j.orderId||a.cashSessionId!==p.cashSessionId||a.orderVersion!==p.orderVersion))||
 (settlement&&(!prior||!a||!sameCheckoutAttempt(prior.attempt,a)||prior.tip!==j.tip||JSON.stringify(prior.payments)!==JSON.stringify(j.payments)))||
 ops.some(o=>ids.has(o.entityId)||ids.has(o.meta?.relatedOrderId)||ids.has(o.meta?.tableId)||ids.has(o.meta?.targetTableId)||ids.has(o.meta?.cashSessionId))||issues.some(c=>ids.has(c.entityId))){await tx.done;return false;}
 await m.put({key,value:j});await tx.done;return true;
}
export async function readCheckoutRecovery(uid:string,restaurantId:string,orderId:string):Promise<CheckoutRecoveryJournal|null>{
 if(boundAccountScope()!==uid)return null;
 const db=await getDb();if(boundAccountScope()!==uid)return null;
 const row=await db.get('meta',checkoutRecoveryKey(restaurantId,orderId));
 if(boundAccountScope()!==uid||!row)return null;
 const j=canonicalRecovery(row.value as CheckoutRecoveryJournal);
 if(!j||j.uid!==uid||j.restaurantId!==restaurantId||j.orderId!==orderId)throw new Error('Recuperación financiera pendiente requiere revisión.');
 return j;
}


/** Reconcile the owner's received-payment recovery, preserving all original
 * journals until the exact audited receipt and server snapshots agree. */
export async function completeCheckoutRecovery(params:{
 journal:CheckoutRecoveryJournal;receipt:import('../services/checkoutClaimClient').CheckoutRecoveryReceipt;
 order:OrderRecord;cash:CashSession;table:TableNode|null;
}):Promise<boolean>{
 const j=canonicalRecovery(params.journal);
 if(!j||boundAccountScope()!==j.uid)return false;
 const p=j.inspection,{receipt,order,cash,table}=params;
 const {matchesCheckoutRecovery}=await import('../services/checkoutClaimClient');
 if(!await matchesCheckoutRecovery(j,receipt)||boundAccountScope()!==j.uid)return false;
 if(order.id!==j.orderId||order.restaurantId!==j.restaurantId||order.version!==receipt.settledVersion||order.status!=='paid'||order.paidAmount!==receipt.paidAmount||order.total!==receipt.paidAmount||order.tip!==j.tip||!order.appliedMenuOffer||!Array.isArray(order.payments)||order.payments.reduce((sum,x)=>sum+x.amount,0)!==order.paidAmount)return false;
 if(!j.payments.every(x=>{const matches=order.payments.filter(y=>y.paymentId===x.paymentId);return matches.length===1&&matches[0].methodId===x.methodId&&matches[0].amount===x.amount&&matches[0].receivedAmount===x.receivedAmount&&matches[0].cashierId===j.uid;}))return false;
 if(cash.id!==p.cashSessionId||cash.restaurantId!==j.restaurantId||!Number.isSafeInteger(cash.version)||cash.version<1||!settlementMoney(cash.totalSales,Number.MAX_SAFE_INTEGER)||!settlementMoney(cash.expectedCash,Number.MAX_SAFE_INTEGER)||!Array.isArray(cash.appliedPaymentIds)||!j.payments.every(x=>cash.appliedPaymentIds!.includes(x.paymentId))||cash.totalSales<j.payments.reduce((sum,x)=>sum+x.amount,0))return false;
 if(order.tableId?(!table||table.id!==order.tableId||table.restaurantId!==j.restaurantId||table.currentOrderId===order.id||!Number.isSafeInteger(table.version)||table.version<1):table!==null)return false;
 const db=await getDb();if(boundAccountScope()!==j.uid)return false;
 const tx=db.transaction(['orders','cashSessions','tables','meta','outbox','conflicts'],'readwrite'),m=tx.objectStore('meta'),tenant=makeTenantKey(j.restaurantId,j.uid);
 const key=checkoutRecoveryKey(j.restaurantId,j.orderId),attemptKey=checkoutAttemptKey(j.restaurantId,j.orderId),settlementKey=checkoutSettlementKey(j.restaurantId,j.orderId);
 const [saved,reservation,settlement,release,local,localCash,localTable,promotion,ops,issues]=await Promise.all([
  m.get(key),m.get(attemptKey),m.get(settlementKey),m.get(checkoutReleaseKey(j.restaurantId,j.orderId)),tx.objectStore('orders').get(j.orderId),tx.objectStore('cashSessions').get(p.cashSessionId),table?tx.objectStore('tables').get(table.id):Promise.resolve(undefined),m.get(promotionJournalKey(j.restaurantId,j.orderId)),tx.objectStore('outbox').index('by-tenant').getAll(tenant),tx.objectStore('conflicts').index('by-tenant').getAll(tenant)]);
 const prior=saved?canonicalRecovery(saved.value as CheckoutRecoveryJournal):null,a=reservation?.value as CheckoutAttempt|undefined,original=settlement?canonicalSettlement(settlement.value as CheckoutSettlementJournal):null;
 const ids=new Set([j.orderId,p.cashSessionId,order.tableId].filter(Boolean));
 if(boundAccountScope()!==j.uid||!prior||JSON.stringify(prior)!==JSON.stringify(j)||release||promotion||
 !local||local.restaurantId!==j.restaurantId||local.tableId!==order.tableId||![p.orderVersion,receipt.settledVersion].includes(local.version)||
 !localCash||localCash.restaurantId!==j.restaurantId||localCash.version>cash.version||
 (table&&(!localTable||localTable.restaurantId!==j.restaurantId||localTable.version>table.version))||
 (reservation&&(!a||!validCheckoutAttempt(a)||a.uid!==j.uid||a.uid!==receipt.uid||a.restaurantId!==j.restaurantId||a.orderId!==j.orderId||a.orderVersion!==p.orderVersion||a.cashSessionId!==p.cashSessionId||a.attemptId!==p.attemptId||a.deviceId!==receipt.deviceId||a.generation!==receipt.generation))||
 (settlement&&(!original||!a||!sameCheckoutAttempt(original.attempt,a)||original.authTimeSec!==receipt.authTimeSec||original.tip!==j.tip||JSON.stringify(original.payments)!==JSON.stringify(j.payments)))||
 ops.some(o=>ids.has(o.entityId)||ids.has(o.meta?.relatedOrderId)||ids.has(o.meta?.tableId)||ids.has(o.meta?.targetTableId)||ids.has(o.meta?.cashSessionId))||issues.some(c=>ids.has(c.entityId))){await tx.done;return false;}
 if(local.version===p.orderVersion&&(local.paidAmount!==p.paidAmount||JSON.stringify(local.appliedMenuOffer)!==JSON.stringify(order.appliedMenuOffer))){await tx.done;return false;}
 await tx.objectStore('orders').put(order);await tx.objectStore('cashSessions').put(cash);
 if(table)await tx.objectStore('tables').put(table);
 await m.delete(key);if(reservation)await m.delete(attemptKey);if(settlement)await m.delete(settlementKey);
 await tx.done;return true;
}


/** Apply a completed server resolution to the original cashier's device.
 * This operation does not submit payments, create outbox entries, or alter totals. */
export async function completeOriginCheckout(params:{
 attempt:CheckoutAttempt;
 resolution:{kind:'released';audit:import('../services/checkoutClaimClient').CheckoutReleaseAudit&{claimDeviceId?:string};order:OrderRecord}|
 {kind:'settled';receipt:import('../services/checkoutClaimClient').CheckoutSettlementReceipt&{recoveredBy?:string};order:OrderRecord;cash:CashSession;table:TableNode|null};
}):Promise<boolean>{
 const a=params.attempt,r=params.resolution,order=r.order;
 if(!validCheckoutAttempt(a)||boundAccountScope()!==a.uid||order.restaurantId!==a.restaurantId||order.id!==a.orderId||order.version!==a.orderVersion+1||!order.appliedMenuOffer||!Array.isArray(order.payments)||order.payments.reduce((sum,p)=>sum+p.amount,0)!==order.paidAmount)return false;
 let paymentIds:string[]=[];
 if(r.kind==='released'){
  const proof=r.audit;
  if(proof.outcome!=='released_without_payment'||proof.restaurantId!==a.restaurantId||proof.orderId!==a.orderId||proof.attemptId!==a.attemptId||proof.originalVersion!==a.orderVersion||proof.resolvedVersion!==order.version||proof.cashSessionId!==a.cashSessionId||proof.claimedBy!==a.uid||proof.claimDeviceId!==a.deviceId||proof.previousPaidAmount!==order.paidAmount||!['open','delivered'].includes(order.status)||order.total<=order.paidAmount)return false;
 }else{
  const proof=r.receipt,{cash,table}=r;
  if(!Array.isArray(proof.paymentIds)||!proof.paymentIds.length||new Set(proof.paymentIds).size!==proof.paymentIds.length||!proof.paymentIds.every(settlementId)||!Number.isSafeInteger(proof.authTimeSec)||proof.authTimeSec<1||!Number.isSafeInteger(proof.settledAtMs)||proof.settledAtMs<1||proof.settledVersion!==order.version||proof.paidAmount!==order.paidAmount||order.paidAmount!==order.total||order.status!=='paid')return false;
  paymentIds=proof.paymentIds;
  const payments=paymentIds.map(id=>order.payments.filter(p=>p.paymentId===id));
  if(payments.some(p=>p.length!==1||p[0].cashierId!==(proof.recoveredBy??a.uid)))return false;
  const reconstructed=canonicalSettlement({attempt:a,authTimeSec:proof.authTimeSec,tip:order.tip,payments:payments.map(([p])=>({paymentId:p.paymentId,methodId:p.methodId,amount:p.amount,receivedAmount:p.receivedAmount}))});
  const {matchesCheckoutSettlement}=await import('../services/checkoutClaimClient');
  if(!reconstructed||!await matchesCheckoutSettlement(reconstructed,proof)||boundAccountScope()!==a.uid)return false;
  if(cash.id!==a.cashSessionId||cash.restaurantId!==a.restaurantId||!Number.isSafeInteger(cash.version)||cash.version<1||!settlementMoney(cash.totalSales,Number.MAX_SAFE_INTEGER)||!settlementMoney(cash.expectedCash,Number.MAX_SAFE_INTEGER)||!Array.isArray(cash.appliedPaymentIds)||!paymentIds.every(id=>cash.appliedPaymentIds!.includes(id))||cash.totalSales<reconstructed.payments.reduce((sum,p)=>sum+p.amount,0))return false;
  if(order.tableId?(!table||table.id!==order.tableId||table.restaurantId!==a.restaurantId||table.currentOrderId===order.id||!Number.isSafeInteger(table.version)||table.version<1):table!==null)return false;
 }
 const db=await getDb();if(boundAccountScope()!==a.uid)return false;
 const tx=db.transaction(['orders','cashSessions','tables','meta','outbox','conflicts'],'readwrite'),m=tx.objectStore('meta'),tenant=makeTenantKey(a.restaurantId,a.uid);
 const attemptKey=checkoutAttemptKey(a.restaurantId,a.orderId),settlementKey=checkoutSettlementKey(a.restaurantId,a.orderId);
 const [reservation,settlement,release,recovery,local,cash,table,promotion,ops,issues]=await Promise.all([m.get(attemptKey),m.get(settlementKey),m.get(checkoutReleaseKey(a.restaurantId,a.orderId)),m.get(checkoutRecoveryKey(a.restaurantId,a.orderId)),tx.objectStore('orders').get(a.orderId),r.kind==='settled'?tx.objectStore('cashSessions').get(a.cashSessionId):Promise.resolve(undefined),r.kind==='settled'&&r.table?tx.objectStore('tables').get(r.table.id):Promise.resolve(undefined),m.get(promotionJournalKey(a.restaurantId,a.orderId)),tx.objectStore('outbox').index('by-tenant').getAll(tenant),tx.objectStore('conflicts').index('by-tenant').getAll(tenant)]);
 const ids=new Set([a.orderId,a.cashSessionId,order.tableId].filter(Boolean));
 if(boundAccountScope()!==a.uid||!reservation?.value||!sameCheckoutAttempt(reservation.value as CheckoutAttempt,a)||release||recovery||promotion||!local||local.restaurantId!==a.restaurantId||local.tableId!==order.tableId||![a.orderVersion,order.version].includes(local.version)||JSON.stringify(local.appliedMenuOffer)!==JSON.stringify(order.appliedMenuOffer)||ops.some(o=>ids.has(o.entityId)||ids.has(o.meta?.relatedOrderId)||ids.has(o.meta?.tableId)||ids.has(o.meta?.targetTableId)||ids.has(o.meta?.cashSessionId))||issues.some(c=>ids.has(c.entityId))){await tx.done;return false;}
 if(r.kind==='released'){
  if(settlement||local.paidAmount!==order.paidAmount||local.total!==order.total||local.status!==order.status||JSON.stringify(local.payments)!==JSON.stringify(order.payments)){await tx.done;return false;}
 }else{
  if(!cash||cash.restaurantId!==a.restaurantId||cash.version>r.cash.version||(r.table&&(!table||table.restaurantId!==a.restaurantId||table.version>r.table.version))){await tx.done;return false;}
  if(settlement){
   const j=canonicalSettlement(settlement.value as CheckoutSettlementJournal);
   if(!j||!sameCheckoutAttempt(j.attempt,a)||j.authTimeSec!==r.receipt.authTimeSec||j.tip!==order.tip||JSON.stringify(j.payments.map(p=>p.paymentId))!==JSON.stringify(paymentIds)||!j.payments.every(p=>order.payments.some(x=>x.paymentId===p.paymentId&&x.methodId===p.methodId&&x.amount===p.amount&&x.receivedAmount===p.receivedAmount))){await tx.done;return false;}
  }
  await tx.objectStore('cashSessions').put(r.cash);if(r.table)await tx.objectStore('tables').put(r.table);
 }
 await tx.objectStore('orders').put(order);await m.delete(attemptKey);if(settlement)await m.delete(settlementKey);await tx.done;return true;
}
