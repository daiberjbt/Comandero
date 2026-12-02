import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { APP_CONFIG } from '../config/appConfig';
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
    indexes: { 'by-created': number };
  };
  conflicts: {
    key: string;
    value: SyncConflict;
  };
}

let dbPromise: Promise<IDBPDatabase<ComanderoDBSchema>> | null = null;

export function getDb(): Promise<IDBPDatabase<ComanderoDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<ComanderoDBSchema>(APP_CONFIG.dbName, APP_CONFIG.dbVersion, {
      upgrade(db) {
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
        }
        if (!db.objectStoreNames.contains('conflicts')) {
          db.createObjectStore('conflicts', { keyPath: 'id' });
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
  localRole: UserRole;
  localUserName: string;
  theme: ThemeMode;
  kitchenSoundEnabled: boolean;
  nextOrderNumber: number;
}

export async function ensureSeededAndLoad(): Promise<LocalSnapshot> {
  const db = await getDb();
  let activeRestaurantId = await getMeta<string>('activeRestaurantId', LOCAL_RESTAURANT_ID);
  let restaurant = await db.get('restaurant', activeRestaurantId);

  if (!restaurant) {
    const allRests = await db.getAll('restaurant');
    if (allRests.length > 0) {
      restaurant = allRests[0];
      activeRestaurantId = restaurant.id;
      await setMeta('activeRestaurantId', activeRestaurantId);
    } else {
      restaurant = createDefaultRestaurant(LOCAL_RESTAURANT_ID);
      const defaultTables = createDefaultTables(LOCAL_RESTAURANT_ID);
      const defaultProducts = createDefaultProducts(LOCAL_RESTAURANT_ID);
      const tx = db.transaction(['restaurant', 'tables', 'products', 'meta'], 'readwrite');
      await tx.objectStore('restaurant').put(restaurant);
      for (const t of defaultTables) {
        await tx.objectStore('tables').put(t);
      }
      for (const p of defaultProducts) {
        await tx.objectStore('products').put(p);
      }
      await tx.objectStore('meta').put({ key: 'activeRestaurantId', value: LOCAL_RESTAURANT_ID });
      await tx.objectStore('meta').put({ key: 'nextOrderNumber', value: 1 });
      await tx.done;
      activeRestaurantId = LOCAL_RESTAURANT_ID;
    }
  }

  const [
    tables,
    products,
    orders,
    cashSessions,
    members,
    invitations,
    outbox,
    conflicts,
    localRole,
    localUserName,
    theme,
    kitchenSoundEnabled,
    nextOrderNumber,
  ] = await Promise.all([
    db.getAllFromIndex('tables', 'by-restaurant', activeRestaurantId),
    db.getAllFromIndex('products', 'by-restaurant', activeRestaurantId),
    db.getAllFromIndex('orders', 'by-restaurant', activeRestaurantId),
    db.getAllFromIndex('cashSessions', 'by-restaurant', activeRestaurantId),
    db.getAll('members'),
    db.getAll('invitations'),
    db.getAllFromIndex('outbox', 'by-created'),
    db.getAll('conflicts'),
    getMeta<UserRole>('localRole', 'admin'),
    getMeta<string>('localUserName', 'Administrador'),
    getMeta<ThemeMode>('theme', 'light'),
    getMeta<boolean>('kitchenSoundEnabled', true),
    getMeta<number>('nextOrderNumber', 1),
  ]);

  return {
    restaurant,
    tables: tables.filter((t) => !t.deleted),
    products: products.filter((p) => !p.deleted),
    orders: orders.sort((a, b) => b.openedAtMs - a.openedAtMs),
    cashSessions: cashSessions.sort((a, b) => b.openedAtMs - a.openedAtMs),
    members: members.filter((m) => m.restaurantId === activeRestaurantId),
    invitations: invitations.filter((i) => i.restaurantId === activeRestaurantId),
    outbox,
    conflicts,
    activeRestaurantId,
    localRole,
    localUserName,
    theme,
    kitchenSoundEnabled,
    nextOrderNumber,
  };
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
  const db = await getDb();
  // Coalesce pending ops for the same entity if they are normal priority (not closed/paid orders)
  const existing = await db.getAll('outbox');
  const duplicate = existing.find(
    (item) => item.entityType === op.entityType && item.entityId === op.entityId && item.action === op.action
  );
  if (duplicate) {
    await db.put('outbox', {
      ...op,
      id: duplicate.id,
      baseVersion: duplicate.baseVersion,
      retryCount: 0,
      nextRetryAt: Date.now(),
    });
  } else {
    await db.put('outbox', op);
  }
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

export async function clearOutboxAndSwitchRestaurant(newRestaurantId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['outbox', 'conflicts', 'meta'], 'readwrite');
  await tx.objectStore('outbox').clear();
  await tx.objectStore('conflicts').clear();
  await tx.objectStore('meta').put({ key: 'activeRestaurantId', value: newRestaurantId });
  await tx.done;
}

export async function exportFullBackupJson(restaurantId: string): Promise<string> {
  const db = await getDb();
  const [restaurant, tables, products, orders, cashSessions] = await Promise.all([
    db.get('restaurant', restaurantId),
    db.getAllFromIndex('tables', 'by-restaurant', restaurantId),
    db.getAllFromIndex('products', 'by-restaurant', restaurantId),
    db.getAllFromIndex('orders', 'by-restaurant', restaurantId),
    db.getAllFromIndex('cashSessions', 'by-restaurant', restaurantId),
  ]);

  return JSON.stringify(
    {
      schemaVersion: 1,
      app: APP_CONFIG.appName,
      exportedAtMs: Date.now(),
      restaurant,
      tables,
      products,
      orders,
      cashSessions,
    },
    null,
    2
  );
}
