import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { APP_CONFIG } from '../config/appConfig';
import {
  enqueueOutboxOp,
  getDb,
  putCashSessionLocal,
  putConflictLocal,
  putOrderLocal,
  putProductLocal,
  putRestaurantLocal,
  putTableLocal,
  removeOutboxOp,
  setMeta,
  updateOutboxOp,
} from '../db/indexedDb';
import type {
  CashSession,
  MenuProduct,
  OrderItem,
  OrderPayment,
  OrderRecord,
  OutboxOp,
  RestaurantConfig,
  RestaurantInvitation,
  RestaurantMember,
  TableNode,
  UserRole,
} from '../types/models';
import { calculateOrderTotals, generateLocalId } from '../utils/currency';
import { auth, db, handleFirestoreError, OperationType } from './firebaseClient';

function toMillis(val: unknown, fallback = Date.now()): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    return Number((val as { seconds: number }).seconds) * 1000;
  }
  return fallback;
}

/**
 * Strips local-only Base64 image fields before sending documents to Firestore,
 * guaranteeing zero Base64 blobs are stored in cloud documents.
 */
function sanitizeRestaurantForCloud(r: RestaurantConfig) {
  return {
    id: r.id,
    ownerId: r.ownerId,
    name: r.name.slice(0, 120),
    nit: (r.nit || '').slice(0, 40),
    address: (r.address || '').slice(0, 200),
    phone: (r.phone || '').slice(0, 40),
    currency: (r.currency || 'COP').slice(0, 10),
    taxRate: Number(r.taxRate || 0),
    incRate: Number(r.incRate || 0),
    suggestedTipRate: Number(r.suggestedTipRate || 0),
    printFormat: r.printFormat,
    plan: r.plan,
    zones: r.zones.slice(0, 20),
    paymentMethods: r.paymentMethods.slice(0, 15),
    categories: r.categories.slice(0, 30),
    version: Number(r.version || 1),
  };
}

function sanitizeTableForCloud(t: TableNode) {
  return {
    id: t.id,
    restaurantId: t.restaurantId,
    zoneId: t.zoneId.slice(0, 128),
    name: t.name.slice(0, 60),
    ...(t.number ? { number: t.number.slice(0, 20) } : {}),
    kind: t.kind,
    shape: t.shape,
    x: Number(t.x),
    y: Number(t.y),
    width: Math.min(1200, Math.max(20, Number(t.width))),
    height: Math.min(1200, Math.max(20, Number(t.height))),
    rotation: Number(t.rotation || 0),
    capacity: Math.min(50, Math.max(0, Number(t.capacity || 0))),
    status: t.status,
    ...(t.currentOrderId ? { currentOrderId: t.currentOrderId.slice(0, 128) } : {}),
    ...(typeof t.guestCount === 'number' ? { guestCount: t.guestCount } : {}),
    ...(typeof t.occupiedAt === 'number' ? { occupiedAt: t.occupiedAt } : {}),
    deleted: Boolean(t.deleted),
    version: Number(t.version || 1),
  };
}

function sanitizeProductForCloud(p: MenuProduct) {
  return {
    id: p.id,
    restaurantId: p.restaurantId,
    name: p.name.slice(0, 100),
    ...(p.description ? { description: p.description.slice(0, 300) } : {}),
    categoryId: p.categoryId.slice(0, 64),
    price: Math.max(0, Math.round(p.price)),
    available: Boolean(p.available),
    favorite: Boolean(p.favorite),
    variants: (p.variants || []).slice(0, 20),
    addons: (p.addons || []).slice(0, 30),
    ...(p.imageUrl && p.imageUrl.startsWith('https://') ? { imageUrl: p.imageUrl.slice(0, 400) } : {}),
    deleted: Boolean(p.deleted),
    version: Number(p.version || 1),
  };
}

function sanitizeOrderForCloud(o: OrderRecord) {
  return {
    id: o.id,
    restaurantId: o.restaurantId,
    orderNumber: Number(o.orderNumber),
    ...(o.tableId ? { tableId: o.tableId.slice(0, 128) } : {}),
    ...(o.tableName ? { tableName: o.tableName.slice(0, 80) } : {}),
    orderType: o.orderType,
    status: o.status,
    items: (o.items || []).slice(0, 100),
    subtotal: Math.max(0, Math.round(o.subtotal)),
    discount: Math.max(0, Math.round(o.discount)),
    tax: Math.max(0, Math.round(o.tax)),
    tip: Math.max(0, Math.round(o.tip)),
    total: Math.max(0, Math.round(o.total)),
    paidAmount: Math.max(0, Math.round(o.paidAmount)),
    payments: (o.payments || []).slice(0, 20),
    waiterId: o.waiterId.slice(0, 128),
    waiterName: o.waiterName.slice(0, 100),
    ...(typeof o.guestCount === 'number' ? { guestCount: o.guestCount } : {}),
    openedAtMs: Number(o.openedAtMs),
    ...(typeof o.closedAtMs === 'number' ? { closedAtMs: o.closedAtMs } : {}),
    version: Number(o.version || 1),
  };
}

function sanitizeCashSessionForCloud(s: CashSession) {
  return {
    id: s.id,
    restaurantId: s.restaurantId,
    status: s.status,
    openedBy: s.openedBy.slice(0, 128),
    openedByName: s.openedByName.slice(0, 100),
    openedAtMs: Number(s.openedAtMs),
    initialBase: Math.max(0, Math.round(s.initialBase)),
    movements: (s.movements || []).slice(0, 150),
    expectedCash: Math.round(s.expectedCash),
    ...(typeof s.countedCash === 'number' ? { countedCash: Math.round(s.countedCash) } : {}),
    ...(typeof s.difference === 'number' ? { difference: Math.round(s.difference) } : {}),
    totalSales: Math.max(0, Math.round(s.totalSales)),
    ...(s.closedBy ? { closedBy: s.closedBy.slice(0, 128) } : {}),
    ...(s.closedByName ? { closedByName: s.closedByName.slice(0, 100) } : {}),
    ...(typeof s.closedAtMs === 'number' ? { closedAtMs: s.closedAtMs } : {}),
    version: Number(s.version || 1),
  };
}

/**
 * Merges two concurrent OrderRecords without losing items added by two waiters simultaneously,
 * and preserves idempotent payment records by paymentId.
 */
export function mergeOrderRecords(
  localOrder: OrderRecord,
  remoteOrder: OrderRecord,
  taxRate: number,
  incRate: number
): OrderRecord {
  const itemMap = new Map<string, OrderItem>();
  for (const rItem of remoteOrder.items) {
    itemMap.set(rItem.itemId, rItem);
  }
  for (const lItem of localOrder.items) {
    const existing = itemMap.get(lItem.itemId);
    if (!existing) {
      itemMap.set(lItem.itemId, lItem);
    } else {
      // Keep cancelled or most advanced kitchen state
      const rank: Record<string, number> = {
        draft: 1,
        pending: 2,
        preparing: 3,
        ready: 4,
        delivered: 5,
        cancelled: 6,
      };
      const picked =
        (rank[lItem.kitchenStatus] || 0) >= (rank[existing.kitchenStatus] || 0)
          ? lItem
          : existing;
      itemMap.set(lItem.itemId, picked);
    }
  }

  const payMap = new Map<string, OrderPayment>();
  for (const rp of remoteOrder.payments) payMap.set(rp.paymentId, rp);
  for (const lp of localOrder.payments) {
    if (!payMap.has(lp.paymentId)) payMap.set(lp.paymentId, lp);
  }

  const mergedItems = Array.from(itemMap.values());
  const mergedPayments = Array.from(payMap.values());
  const paidAmount = mergedPayments.reduce((s, p) => s + p.amount, 0);
  const totals = calculateOrderTotals({
    items: mergedItems,
    discount: Math.max(localOrder.discount, remoteOrder.discount),
    taxRate,
    incRate,
    tipAmount: Math.max(localOrder.tip, remoteOrder.tip),
  });

  return {
    ...remoteOrder,
    items: mergedItems,
    payments: mergedPayments,
    paidAmount,
    ...totals,
    version: Math.max(localOrder.version, remoteOrder.version) + 1,
    updatedAtMs: Date.now(),
  };
}

export async function ensureUserAccountDoc(uid: string, displayName: string, email: string) {
  const userRef = doc(db, 'users', uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName: (displayName || 'Usuario').slice(0, 100),
        restaurantId: '',
        role: 'none',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'users', uid, 'private', 'info'), {
        uid,
        email: (email || '').slice(0, 200),
        updatedAt: serverTimestamp(),
      });
      return { restaurantId: '', role: 'none' as const };
    }
    const data = snap.data();
    return {
      restaurantId: String(data.restaurantId || ''),
      role: (data.role || 'none') as UserRole | 'none',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }
}

export async function createCloudRestaurantAndMigrate(params: {
  uid: string;
  displayName: string;
  localRestaurant: RestaurantConfig;
  localTables: TableNode[];
  localProducts: MenuProduct[];
  localOrders: OrderRecord[];
  localCashSessions: CashSession[];
}): Promise<string> {
  const newRestId = generateLocalId('rest');
  const batch = writeBatch(db);

  const cloudRestaurant: RestaurantConfig = {
    ...params.localRestaurant,
    id: newRestId,
    ownerId: params.uid,
    version: 1,
    updatedAtMs: Date.now(),
  };

  batch.set(doc(db, 'restaurants', newRestId), {
    ...sanitizeRestaurantForCloud(cloudRestaurant),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'restaurants', newRestId, 'members', params.uid), {
    uid: params.uid,
    restaurantId: newRestId,
    displayName: (params.displayName || 'Administrador').slice(0, 100),
    role: 'admin',
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'users', params.uid), {
    restaurantId: newRestId,
    role: 'admin',
    updatedAt: serverTimestamp(),
  });

  // Migrate local tables, products, and active/recent orders
  const migratedTables = params.localTables.map((t) => ({
    ...t,
    restaurantId: newRestId,
    version: 1,
    updatedAtMs: Date.now(),
  }));
  for (const t of migratedTables) {
    batch.set(doc(db, 'restaurants', newRestId, 'tables', t.id), {
      ...sanitizeTableForCloud(t),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const migratedProducts = params.localProducts.map((p) => ({
    ...p,
    restaurantId: newRestId,
    version: 1,
    updatedAtMs: Date.now(),
  }));
  for (const p of migratedProducts) {
    batch.set(doc(db, 'restaurants', newRestId, 'products', p.id), {
      ...sanitizeProductForCloud(p),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // Only push up to 100 most recent orders in initial migration batch
  const migratedOrders = params.localOrders.slice(0, 100).map((o) => ({
    ...o,
    restaurantId: newRestId,
    waiterId: o.waiterId === 'local_user' ? params.uid : o.waiterId,
    version: 1,
    updatedAtMs: Date.now(),
  }));
  for (const o of migratedOrders) {
    batch.set(doc(db, 'restaurants', newRestId, 'orders', o.id), {
      ...sanitizeOrderForCloud(o),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `restaurants/${newRestId}`);
  }

  // Update local IndexedDB to point to the new cloud restaurant ID
  const idb = await getDb();
  const tx = idb.transaction(
    ['restaurant', 'tables', 'products', 'orders', 'cashSessions', 'meta', 'outbox'],
    'readwrite'
  );
  await tx.objectStore('restaurant').put(cloudRestaurant);
  for (const t of migratedTables) await tx.objectStore('tables').put(t);
  for (const p of migratedProducts) await tx.objectStore('products').put(p);
  for (const o of migratedOrders) await tx.objectStore('orders').put(o);
  for (const s of params.localCashSessions) {
    await tx.objectStore('cashSessions').put({
      ...s,
      restaurantId: newRestId,
      openedBy: s.openedBy === 'local_user' ? params.uid : s.openedBy,
    });
  }
  await tx.objectStore('outbox').clear();
  await tx.objectStore('meta').put({ key: 'activeRestaurantId', value: newRestId });
  await tx.done;

  return newRestId;
}

export async function createCloudInvitation(params: {
  restaurantId: string;
  restaurantName: string;
  role: UserRole;
  createdBy: string;
}): Promise<RestaurantInvitation> {
  const code = `INV_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const path = `restaurants/${params.restaurantId}/invitations/${code}`;
  try {
    await setDoc(doc(db, 'restaurants', params.restaurantId, 'invitations', code), {
      code,
      restaurantId: params.restaurantId,
      restaurantName: params.restaurantName.slice(0, 120),
      role: params.role,
      createdBy: params.createdBy,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
  return {
    code,
    restaurantId: params.restaurantId,
    restaurantName: params.restaurantName,
    role: params.role,
    createdBy: params.createdBy,
    status: 'pending',
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
  };
}

export async function acceptCloudInvitation(params: {
  uid: string;
  displayName: string;
  restaurantId: string;
  inviteCode: string;
}): Promise<{ role: UserRole; restaurantName: string }> {
  const invRef = doc(db, 'restaurants', params.restaurantId, 'invitations', params.inviteCode);
  let invData: Record<string, unknown> | undefined;
  try {
    const snap = await getDoc(invRef);
    if (!snap.exists()) {
      throw new Error('El código de invitación no existe para ese restaurante.');
    }
    invData = snap.data();
  } catch (err) {
    if (err instanceof Error && err.message.includes('código')) throw err;
    handleFirestoreError(err, OperationType.GET, `restaurants/${params.restaurantId}/invitations/${params.inviteCode}`);
  }

  if (!invData || invData.status !== 'pending') {
    throw new Error('Esta invitación ya fue utilizada o revocada.');
  }

  const role = invData.role as UserRole;
  const batch = writeBatch(db);
  batch.set(doc(db, 'restaurants', params.restaurantId, 'members', params.uid), {
    uid: params.uid,
    restaurantId: params.restaurantId,
    displayName: (params.displayName || 'Empleado').slice(0, 100),
    role,
    status: 'active',
    inviteCode: params.inviteCode,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(invRef, {
    status: 'accepted',
    acceptedBy: params.uid,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'users', params.uid), {
    restaurantId: params.restaurantId,
    role,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `restaurants/${params.restaurantId}/members/${params.uid}`);
  }

  await setMeta('activeRestaurantId', params.restaurantId);
  return { role, restaurantName: String(invData.restaurantName || 'Restaurante') };
}

export async function fetchRestaurantMembers(restaurantId: string): Promise<RestaurantMember[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'restaurants', restaurantId, 'members'), where('restaurantId', '==', restaurantId))
    );
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        uid: String(data.uid),
        restaurantId: String(data.restaurantId),
        displayName: String(data.displayName),
        role: data.role as UserRole,
        status: data.status as 'active' | 'revoked',
        inviteCode: data.inviteCode ? String(data.inviteCode) : undefined,
        updatedAtMs: toMillis(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/members`);
  }
}

export async function updateCloudMemberRole(
  restaurantId: string,
  memberId: string,
  role: UserRole,
  status: 'active' | 'revoked'
) {
  try {
    await updateDoc(doc(db, 'restaurants', restaurantId, 'members', memberId), {
      role,
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/members/${memberId}`);
  }
}

export async function fetchHistoricalOrdersFromCloud(
  restaurantId: string,
  startMs: number,
  endMs: number,
  pageSize = APP_CONFIG.sync.historyPageSize
): Promise<OrderRecord[]> {
  try {
    const q = query(
      collection(db, 'restaurants', restaurantId, 'orders'),
      where('restaurantId', '==', restaurantId),
      where('openedAtMs', '>=', startMs),
      where('openedAtMs', '<=', endMs),
      orderBy('openedAtMs', 'desc'),
      limit(pageSize)
    );
    const snap = await getDocs(q);
    const results: OrderRecord[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      const order: OrderRecord = {
        id: String(data.id),
        restaurantId: String(data.restaurantId),
        orderNumber: Number(data.orderNumber),
        tableId: data.tableId ? String(data.tableId) : undefined,
        tableName: data.tableName ? String(data.tableName) : undefined,
        orderType: data.orderType,
        status: data.status,
        items: (data.items || []) as OrderItem[],
        subtotal: Number(data.subtotal || 0),
        discount: Number(data.discount || 0),
        tax: Number(data.tax || 0),
        tip: Number(data.tip || 0),
        total: Number(data.total || 0),
        paidAmount: Number(data.paidAmount || 0),
        payments: (data.payments || []) as OrderPayment[],
        waiterId: String(data.waiterId),
        waiterName: String(data.waiterName),
        guestCount: typeof data.guestCount === 'number' ? data.guestCount : undefined,
        openedAtMs: Number(data.openedAtMs),
        closedAtMs: typeof data.closedAtMs === 'number' ? data.closedAtMs : undefined,
        version: Number(data.version || 1),
        updatedAtMs: toMillis(data.updatedAt),
      };
      await putOrderLocal(order);
      results.push(order);
    }
    return results;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/orders`);
  }
}

/**
 * Processes pending outbox mutations in FIFO order with exponential backoff and conflict detection.
 */
export async function processOutboxQueue(
  restaurantId: string,
  taxRate: number,
  incRate: number,
  onReloadLocal: () => Promise<void>
): Promise<{ processed: number; conflicts: number; failed: number }> {
  if (!auth.currentUser || !auth.currentUser.emailVerified || !navigator.onLine) {
    return { processed: 0, conflicts: 0, failed: 0 };
  }
  if (restaurantId.startsWith('local_')) {
    return { processed: 0, conflicts: 0, failed: 0 };
  }

  const idb = await getDb();
  const ops = await idb.getAllFromIndex('outbox', 'by-created');
  const now = Date.now();
  let processed = 0;
  let conflicts = 0;
  let failed = 0;

  // Sort high priority (orders, kitchen, cash) first
  const readyOps = ops
    .filter((o) => o.nextRetryAt <= now)
    .sort((a, b) => (a.priority === 'high' && b.priority !== 'high' ? -1 : 1));

  for (const op of readyOps) {
    try {
      const result = await syncSingleOutboxOp(op, restaurantId, taxRate, incRate);
      if (result === 'conflict') {
        conflicts++;
      } else {
        processed++;
      }
      await removeOutboxOp(op.id);
    } catch (err) {
      failed++;
      const retryCount = op.retryCount + 1;
      const delay = Math.min(
        APP_CONFIG.sync.maxBackoffMs,
        APP_CONFIG.sync.initialBackoffMs * Math.pow(2, retryCount - 1)
      );
      await updateOutboxOp({
        ...op,
        retryCount,
        nextRetryAt: Date.now() + delay,
        lastError: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (processed > 0 || conflicts > 0) {
    await onReloadLocal();
  }

  return { processed, conflicts, failed };
}

async function syncSingleOutboxOp(
  op: OutboxOp,
  restaurantId: string,
  taxRate: number,
  incRate: number
): Promise<'ok' | 'conflict'> {
  if (op.entityType === 'restaurant') {
    const local = op.payload as RestaurantConfig;
    const ref = doc(db, 'restaurants', restaurantId);
    const snap = await getDoc(ref);
    const clean = sanitizeRestaurantForCloud(local);
    if (!snap.exists()) {
      await setDoc(ref, { ...clean, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    } else {
      await updateDoc(ref, { ...clean, updatedAt: serverTimestamp() });
    }
    return 'ok';
  }

  if (op.entityType === 'table') {
    const local = op.payload as TableNode;
    const ref = doc(db, 'restaurants', restaurantId, 'tables', local.id);
    const snap = await getDoc(ref);
    const clean = sanitizeTableForCloud(local);
    if (!snap.exists()) {
      await setDoc(ref, { ...clean, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    } else {
      await updateDoc(ref, { ...clean, updatedAt: serverTimestamp() });
    }
    return 'ok';
  }

  if (op.entityType === 'product') {
    const local = op.payload as MenuProduct;
    const ref = doc(db, 'restaurants', restaurantId, 'products', local.id);
    const snap = await getDoc(ref);
    const clean = sanitizeProductForCloud(local);
    if (!snap.exists()) {
      await setDoc(ref, { ...clean, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    } else {
      await updateDoc(ref, { ...clean, updatedAt: serverTimestamp() });
    }
    return 'ok';
  }

  if (op.entityType === 'order') {
    const local = op.payload as OrderRecord;
    const ref = doc(db, 'restaurants', restaurantId, 'orders', local.id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...sanitizeOrderForCloud(local),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return 'ok';
    }

    const remoteData = snap.data();
    const remoteOrder: OrderRecord = {
      id: String(remoteData.id),
      restaurantId: String(remoteData.restaurantId),
      orderNumber: Number(remoteData.orderNumber),
      tableId: remoteData.tableId ? String(remoteData.tableId) : undefined,
      tableName: remoteData.tableName ? String(remoteData.tableName) : undefined,
      orderType: remoteData.orderType,
      status: remoteData.status,
      items: (remoteData.items || []) as OrderItem[],
      subtotal: Number(remoteData.subtotal || 0),
      discount: Number(remoteData.discount || 0),
      tax: Number(remoteData.tax || 0),
      tip: Number(remoteData.tip || 0),
      total: Number(remoteData.total || 0),
      paidAmount: Number(remoteData.paidAmount || 0),
      payments: (remoteData.payments || []) as OrderPayment[],
      waiterId: String(remoteData.waiterId),
      waiterName: String(remoteData.waiterName),
      guestCount: typeof remoteData.guestCount === 'number' ? remoteData.guestCount : undefined,
      openedAtMs: Number(remoteData.openedAtMs),
      closedAtMs: typeof remoteData.closedAtMs === 'number' ? remoteData.closedAtMs : undefined,
      version: Number(remoteData.version || 1),
      updatedAtMs: toMillis(remoteData.updatedAt),
    };

    // Conflict guard: terminal order closed remotely while edited offline
    if (
      (remoteOrder.status === 'paid' || remoteOrder.status === 'cancelled') &&
      local.version <= remoteOrder.version &&
      local.items.length !== remoteOrder.items.length
    ) {
      await putConflictLocal({
        id: generateLocalId('conf'),
        entityType: 'order',
        entityId: local.id,
        title: `Conflicto en Pedido #${local.orderNumber}`,
        description: `El pedido fue marcado como "${remoteOrder.status}" en otro dispositivo mientras tenía cambios sin conexión.`,
        localSnapshot: local,
        remoteSnapshot: remoteOrder,
        createdAtMs: Date.now(),
      });
      await putOrderLocal(remoteOrder);
      return 'conflict';
    }

    // Concurrent edit resolution: merge items and idempotent payments safely
    const finalOrder =
      remoteOrder.version > op.baseVersion
        ? mergeOrderRecords(local, remoteOrder, taxRate, incRate)
        : local;

    await updateDoc(ref, {
      ...sanitizeOrderForCloud(finalOrder),
      updatedAt: serverTimestamp(),
    });
    await putOrderLocal(finalOrder);
    return 'ok';
  }

  if (op.entityType === 'cashSession') {
    const local = op.payload as CashSession;
    const ref = doc(db, 'restaurants', restaurantId, 'cashSessions', local.id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...sanitizeCashSessionForCloud(local),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return 'ok';
    }
    const remoteData = snap.data();
    if (remoteData.status === 'closed') {
      await putConflictLocal({
        id: generateLocalId('conf'),
        entityType: 'cashSession',
        entityId: local.id,
        title: 'Conflicto en Cierre de Caja',
        description: 'Esta caja ya fue cerrada desde otro dispositivo. Se conservó el cierre remoto para evitar duplicación.',
        localSnapshot: local,
        remoteSnapshot: remoteData,
        createdAtMs: Date.now(),
      });
      return 'conflict';
    }
    await updateDoc(ref, {
      ...sanitizeCashSessionForCloud(local),
      updatedAt: serverTimestamp(),
    });
    return 'ok';
  }

  return 'ok';
}

/**
 * Attaches centralized, minimal Firestore listeners for active operational data only.
 */
export function attachActiveRestaurantListeners(
  restaurantId: string,
  onLocalUpdated: () => Promise<void>
): Unsubscribe {
  if (!auth.currentUser || !auth.currentUser.emailVerified || restaurantId.startsWith('local_')) {
    return () => {};
  }

  const unsubs: Unsubscribe[] = [];

  // 1. Restaurant settings
  unsubs.push(
    onSnapshot(
      doc(db, 'restaurants', restaurantId),
      async (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        const idb = await getDb();
        const existingLocal = await idb.get('restaurant', restaurantId);
        const merged: RestaurantConfig = {
          id: String(data.id),
          ownerId: String(data.ownerId),
          name: String(data.name),
          nit: data.nit ? String(data.nit) : undefined,
          address: data.address ? String(data.address) : undefined,
          phone: data.phone ? String(data.phone) : undefined,
          logoDataUrl: existingLocal?.logoDataUrl, // Preserve local logo
          currency: String(data.currency || 'COP'),
          taxRate: Number(data.taxRate || 0),
          incRate: Number(data.incRate || 0),
          suggestedTipRate: Number(data.suggestedTipRate || 0),
          printFormat: data.printFormat,
          plan: data.plan,
          zones: data.zones || APP_CONFIG.defaultZones,
          paymentMethods: data.paymentMethods || APP_CONFIG.defaultPaymentMethods,
          categories: data.categories || APP_CONFIG.defaultCategories,
          version: Number(data.version || 1),
          updatedAtMs: toMillis(data.updatedAt),
        };
        await putRestaurantLocal(merged);
        await onLocalUpdated();
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `restaurants/${restaurantId}`);
      }
    )
  );

  // 2. Floor plan tables
  unsubs.push(
    onSnapshot(
      query(collection(db, 'restaurants', restaurantId, 'tables'), where('restaurantId', '==', restaurantId)),
      async (snap) => {
        if (snap.empty) return;
        for (const d of snap.docs) {
          const data = d.data();
          await putTableLocal({
            id: String(data.id),
            restaurantId: String(data.restaurantId),
            zoneId: String(data.zoneId),
            name: String(data.name),
            number: data.number ? String(data.number) : undefined,
            kind: data.kind,
            shape: data.shape,
            x: Number(data.x),
            y: Number(data.y),
            width: Number(data.width),
            height: Number(data.height),
            rotation: Number(data.rotation || 0),
            capacity: Number(data.capacity || 0),
            status: data.status,
            currentOrderId: data.currentOrderId ? String(data.currentOrderId) : undefined,
            guestCount: typeof data.guestCount === 'number' ? data.guestCount : undefined,
            occupiedAt: typeof data.occupiedAt === 'number' ? data.occupiedAt : undefined,
            deleted: Boolean(data.deleted),
            version: Number(data.version || 1),
            updatedAtMs: toMillis(data.updatedAt),
          });
        }
        await onLocalUpdated();
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/tables`);
      }
    )
  );

  // 3. Menu products
  unsubs.push(
    onSnapshot(
      query(collection(db, 'restaurants', restaurantId, 'products'), where('restaurantId', '==', restaurantId)),
      async (snap) => {
        if (snap.empty) return;
        const idb = await getDb();
        for (const d of snap.docs) {
          const data = d.data();
          const existingLocal = await idb.get('products', String(data.id));
          await putProductLocal({
            id: String(data.id),
            restaurantId: String(data.restaurantId),
            name: String(data.name),
            description: data.description ? String(data.description) : undefined,
            categoryId: String(data.categoryId),
            price: Number(data.price),
            available: Boolean(data.available),
            favorite: Boolean(data.favorite),
            variants: data.variants || [],
            addons: data.addons || [],
            imageUrl: data.imageUrl ? String(data.imageUrl) : undefined,
            localImageDataUrl: existingLocal?.localImageDataUrl,
            deleted: Boolean(data.deleted),
            version: Number(data.version || 1),
            updatedAtMs: toMillis(data.updatedAt),
          });
        }
        await onLocalUpdated();
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/products`);
      }
    )
  );

  // 4. Active orders ONLY (never downloads closed sales history on boot!)
  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'restaurants', restaurantId, 'orders'),
        where('restaurantId', '==', restaurantId),
        where('status', 'in', ['open', 'pending', 'preparing', 'ready', 'delivered'])
      ),
      async (snap) => {
        for (const d of snap.docs) {
          const data = d.data();
          await putOrderLocal({
            id: String(data.id),
            restaurantId: String(data.restaurantId),
            orderNumber: Number(data.orderNumber),
            tableId: data.tableId ? String(data.tableId) : undefined,
            tableName: data.tableName ? String(data.tableName) : undefined,
            orderType: data.orderType,
            status: data.status,
            items: (data.items || []) as OrderItem[],
            subtotal: Number(data.subtotal || 0),
            discount: Number(data.discount || 0),
            tax: Number(data.tax || 0),
            tip: Number(data.tip || 0),
            total: Number(data.total || 0),
            paidAmount: Number(data.paidAmount || 0),
            payments: (data.payments || []) as OrderPayment[],
            waiterId: String(data.waiterId),
            waiterName: String(data.waiterName),
            guestCount: typeof data.guestCount === 'number' ? data.guestCount : undefined,
            openedAtMs: Number(data.openedAtMs),
            closedAtMs: typeof data.closedAtMs === 'number' ? data.closedAtMs : undefined,
            version: Number(data.version || 1),
            updatedAtMs: toMillis(data.updatedAt),
          });
        }
        await onLocalUpdated();
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/orders`);
      }
    )
  );

  // 5. Open cash register sessions ONLY
  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'restaurants', restaurantId, 'cashSessions'),
        where('restaurantId', '==', restaurantId),
        where('status', '==', 'open')
      ),
      async (snap) => {
        for (const d of snap.docs) {
          const data = d.data();
          await putCashSessionLocal({
            id: String(data.id),
            restaurantId: String(data.restaurantId),
            status: data.status,
            openedBy: String(data.openedBy),
            openedByName: String(data.openedByName),
            openedAtMs: Number(data.openedAtMs),
            initialBase: Number(data.initialBase || 0),
            movements: data.movements || [],
            expectedCash: Number(data.expectedCash || 0),
            countedCash: typeof data.countedCash === 'number' ? data.countedCash : undefined,
            difference: typeof data.difference === 'number' ? data.difference : undefined,
            totalSales: Number(data.totalSales || 0),
            closedBy: data.closedBy ? String(data.closedBy) : undefined,
            closedByName: data.closedByName ? String(data.closedByName) : undefined,
            closedAtMs: typeof data.closedAtMs === 'number' ? data.closedAtMs : undefined,
            version: Number(data.version || 1),
            updatedAtMs: toMillis(data.updatedAt),
          });
        }
        await onLocalUpdated();
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/cashSessions`);
      }
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

export async function queueSyncOp(op: Omit<OutboxOp, 'id' | 'retryCount' | 'nextRetryAt' | 'createdAtMs'>) {
  await enqueueOutboxOp({
    ...op,
    id: generateLocalId('op'),
    retryCount: 0,
    nextRetryAt: Date.now(),
    createdAtMs: Date.now(),
  });
}
