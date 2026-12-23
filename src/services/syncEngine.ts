import { describeOrderWriteDiagnostic } from '../utils/orderWriteDiagnostic';
import {normalizeQrThumbnailJpeg} from '../utils/qrThumbnail';
import { parseAppliedMenuOffer,promotionalCheckoutConflict } from '../utils/menuOffers';
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { omitUndefinedFields } from '../utils/firestorePayload';
import { selectReadyOutboxOps, shouldApplyRemoteRecord } from '../utils/realtimeSync';
import { APP_CONFIG } from '../config/appConfig';
import {
  commitLocalMutation,
  claimOutboxOp,
  finishClaimedOutboxOp,
  getDb,
  makeTenantKey,
  removeOutboxOp,
  setMeta,
  updateOutboxOp,
  type LocalDeltaPayload,
} from '../db/indexedDb';
import { LOCAL_RESTAURANT_ID } from '../db/seedData';
import type {
  CashSession,
  CashSessionAdjustment,
  CashSessionAdjustmentType,
  DeviceSession,
  MenuProduct,
  OrderAdjustment,
  OrderAdjustmentType,
  OrderItem,
  OrderPayment,
  OrderRecord,
  OutboxOp,
  RestaurantConfig,
  RestaurantInvitation,
  RestaurantMember,
  SyncConflict,
  TableNode,
  TableStatus,
  UserRole,
} from '../types/models';
import {
  calculateOrderTotals,
  generateLocalId,
  generateSecureCode,
  isSafeHttpUrl,
  roundCOP,
} from '../utils/currency';
import {
  assertOrderPaymentLimit,
  assertCashSessionLimits,
  applyPaymentsToCashSessionIdempotent,
  selectPaymentsForCashSessionSync,
  mergeDraftItemsIntoRemoteOrder,
  mergeOrderItemsConcurrent,
  mergeOrderPaymentsIdempotent,
  mergeOrderRecords,
  mergeOrValidateCashSession,
} from '../utils/syncMerge';
import {
  assertNoHeavyBlobPayload,
  buildHistoricalPageResult,
  classifySyncError,
  getRoleSubscriptionPlan,
  isSameEntityVersion,
  type HistoricalOrdersPageResult,
} from '../utils/syncPolicy';
import { auth, db, handleFirestoreError, OperationType } from './firebaseClient';
import {
  recordDocsSkipped,
  recordHistoryQuery,
  recordOutboxRetry,
  recordPermanentError,
  recordQueryExecuted,
  recordSkippedPreRead,
  recordSyncRunDuration,
  recordWriteExecuted,
  setActiveListenerSummary,
} from './firebaseMetrics';

export {
  assertNoHeavyBlobPayload,
  buildHistoricalPageResult,
  classifySyncError,
  getRoleSubscriptionPlan,
  isSameEntityVersion,
  mergeOrderRecords,
  type HistoricalOrdersPageResult,
};

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const DEFAULT_INVITE_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours

let outboxProcessingPromise: Promise<{
  processed: number;
  conflicts: number;
  failed: number;
}> | null = null;

function toMillis(val: unknown, fallback = Date.now()): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    return Number((val as { seconds: number }).seconds) * 1000;
  }
  return fallback;
}

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  const msg = err instanceof Error ? err.message : String(err);
  return code.includes('permission-denied') || msg.toLowerCase().includes('insufficient permissions');
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code || '').toLowerCase() : '';
  return code === 'not-found' || code === 'firestore/not-found';
}

export function getDefaultDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Dispositivo web';
  const ua = navigator.userAgent || '';
  const isMobile = /Android|iPhone|iPad|Mobile/i.test(ua);
  const browser = /Edg/i.test(ua)
    ? 'Edge'
    : /Chrome/i.test(ua)
    ? 'Chrome'
    : /Firefox/i.test(ua)
    ? 'Firefox'
    : /Safari/i.test(ua)
    ? 'Safari'
    : 'Navegador';
  return `${isMobile ? 'Móvil/Tablet' : 'Escritorio'} · ${browser}`.slice(0, 80);
}

export function mapFirestoreTable(data: Record<string, unknown>): TableNode {
  return {
    id: String(data.id),
    restaurantId: String(data.restaurantId),
    zoneId: String(data.zoneId),
    name: String(data.name),
    number: data.number ? String(data.number) : undefined,
    kind: data.kind as TableNode['kind'],
    shape: data.shape as TableNode['shape'],
    x: Number(data.x),
    y: Number(data.y),
    width: Number(data.width),
    height: Number(data.height),
    rotation: Number(data.rotation || 0),
    capacity: Number(data.capacity || 0),
    status: data.status as TableNode['status'],
    currentOrderId: data.currentOrderId ? String(data.currentOrderId) : undefined,
    guestCount: typeof data.guestCount === 'number' ? data.guestCount : undefined,
    occupiedAt: typeof data.occupiedAt === 'number' ? data.occupiedAt : undefined,
    deleted: Boolean(data.deleted),
    version: Number(data.version || 1),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

export function mapFirestoreOrder(data: Record<string, unknown>): OrderRecord {
  return {
    id: String(data.id),
    restaurantId: String(data.restaurantId),
    orderNumber: Number(data.orderNumber),
    tableId: data.tableId ? String(data.tableId) : undefined,
    tableName: data.tableName ? String(data.tableName) : undefined,
    orderType: data.orderType as OrderRecord['orderType'],
    status: data.status as OrderRecord['status'],
    items: (data.items || []) as OrderItem[],
    subtotal: Number(data.subtotal || 0),
    discount: Number(data.discount || 0),
    ...(data.appliedMenuOffer!==undefined?{appliedMenuOffer:parseAppliedMenuOffer(data.appliedMenuOffer)}:{}),
    ...(typeof data.ivaTax === 'number' ? { ivaTax: Number(data.ivaTax) } : {}),
    ...(typeof data.incTax === 'number' ? { incTax: Number(data.incTax) } : {}),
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
}

export function mapFirestoreCashSession(data: Record<string, unknown>): CashSession {
  return {
    id: String(data.id),
    restaurantId: String(data.restaurantId),
    status: data.status as CashSession['status'],
    openedBy: String(data.openedBy),
    openedByName: String(data.openedByName),
    openedAtMs: Number(data.openedAtMs),
    initialBase: Number(data.initialBase || 0),
    movements: (data.movements || []) as CashSession['movements'],
    expectedCash: Number(data.expectedCash || 0),
    countedCash: typeof data.countedCash === 'number' ? data.countedCash : undefined,
    difference: typeof data.difference === 'number' ? data.difference : undefined,
    totalSales: Number(data.totalSales || 0),
    salesByMethod:
      data.salesByMethod && typeof data.salesByMethod === 'object'
        ? (data.salesByMethod as Record<string, number>)
        : undefined,
    appliedPaymentIds: Array.isArray(data.appliedPaymentIds)
      ? (data.appliedPaymentIds as string[])
      : undefined,
    closedBy: data.closedBy ? String(data.closedBy) : undefined,
    closedByName: data.closedByName ? String(data.closedByName) : undefined,
    closedAtMs: typeof data.closedAtMs === 'number' ? data.closedAtMs : undefined,
    version: Number(data.version || 1),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

function mapFirestoreRestaurant(
  data: Record<string, unknown>,
  existingLocalLogo?: string
): RestaurantConfig {
  return {
    id: String(data.id),
    ownerId: String(data.ownerId),
    name: String(data.name),
    nit: data.nit ? String(data.nit) : undefined,
    address: data.address ? String(data.address) : undefined,
    phone: data.phone ? String(data.phone) : undefined,
    logoDataUrl: existingLocalLogo,
    currency: String(data.currency || 'COP'),
    taxRate: Number(data.taxRate || 0),
    incRate: Number(data.incRate || 0),
    suggestedTipRate: Number(data.suggestedTipRate || 0),
    printFormat: data.printFormat as RestaurantConfig['printFormat'],
    plan: data.plan as RestaurantConfig['plan'],
    zones: (data.zones as RestaurantConfig['zones']) || APP_CONFIG.defaultZones,
    paymentMethods:
      (data.paymentMethods as RestaurantConfig['paymentMethods']) ||
      APP_CONFIG.defaultPaymentMethods,
    categories:
      (data.categories as RestaurantConfig['categories']) || APP_CONFIG.defaultCategories,
    version: Number(data.version || 1),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

function sanitizeRestaurantForCloud(r: RestaurantConfig, isCreate: boolean) {
  const base = {
    name: r.name.slice(0, 120),
    nit: (r.nit || '').slice(0, 40),
    address: (r.address || '').slice(0, 200),
    phone: (r.phone || '').slice(0, 40),
    currency: (r.currency || 'COP').slice(0, 10),
    taxRate: Math.max(0, Math.min(100, Number(r.taxRate || 0))),
    incRate: Math.max(0, Math.min(100, Number(r.incRate || 0))),
    suggestedTipRate: Math.max(0, Math.min(100, Number(r.suggestedTipRate || 0))),
    printFormat: r.printFormat,
    zones: omitUndefinedFields(r.zones.slice(0, 20)),
    paymentMethods: omitUndefinedFields(r.paymentMethods.slice(0, 15)),
    categories: omitUndefinedFields(r.categories.slice(0, 30)),
    version: Math.max(1, Number(r.version || 1)),
  };

  assertNoHeavyBlobPayload(base, 'restaurant');

  if (isCreate) {
    return omitUndefinedFields({
      id: r.id,
      ownerId: r.ownerId,
      plan: 'free' as const,
      ...base,
    });
  }

  return omitUndefinedFields(base);
}

function sanitizeTableForCloud(t: TableNode, isCreate: boolean) {
  const base = {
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
    deleted: Boolean(t.deleted),
    version: Math.max(1, Number(t.version || 1)),
  };

  assertNoHeavyBlobPayload(base, 'table');

  if (isCreate) {
    return omitUndefinedFields({
      id: t.id,
      restaurantId: t.restaurantId,
      ...base,
      ...(t.currentOrderId ? { currentOrderId: t.currentOrderId.slice(0, 128) } : {}),
      ...(typeof t.guestCount === 'number' ? { guestCount: t.guestCount } : {}),
      ...(typeof t.occupiedAt === 'number' ? { occupiedAt: t.occupiedAt } : {}),
    });
  }

  return {
    ...base,
    currentOrderId: t.currentOrderId ? t.currentOrderId.slice(0, 128) : deleteField(),
    guestCount: typeof t.guestCount === 'number' ? t.guestCount : deleteField(),
    occupiedAt: typeof t.occupiedAt === 'number' ? t.occupiedAt : deleteField(),
  };
}

function sanitizeProductForCloud(p: MenuProduct, isCreate: boolean) {
  const safeImageUrl = isSafeHttpUrl(p.imageUrl) ? p.imageUrl!.trim().slice(0, 400) : undefined;
  const qrThumbnailJpeg=normalizeQrThumbnailJpeg(p.qrThumbnailJpeg);
  const base = {
    name: p.name.slice(0, 100),
    ...(p.description ? { description: p.description.slice(0, 300) } : {}),
    categoryId: p.categoryId.slice(0, 64),
    price: Math.max(0, roundCOP(p.price)),
    available: Boolean(p.available),
    favorite: Boolean(p.favorite),
    variants: omitUndefinedFields((p.variants || []).slice(0, 20)),
    addons: omitUndefinedFields((p.addons || []).slice(0, 30)),
    ...(safeImageUrl ? { imageUrl: safeImageUrl } : {}),
    ...(qrThumbnailJpeg!==undefined?{qrThumbnailJpeg}:{}),
    deleted: Boolean(p.deleted),
    version: Math.max(1, Number(p.version || 1)),
  };

  assertNoHeavyBlobPayload(base, 'product');

  if (isCreate) {
    return omitUndefinedFields({
      id: p.id,
      restaurantId: p.restaurantId,
      ...base,
    });
  }

  return omitUndefinedFields(base);
}

function sanitizeOrderForCloud(o: OrderRecord, isCreate: boolean) {
  assertOrderPaymentLimit(o.payments || []);
  const base = {
    ...(o.tableId ? { tableId: o.tableId.slice(0, 128) } : {}),
    ...(o.tableName ? { tableName: o.tableName.slice(0, 80) } : {}),
    status: o.status,
    items: omitUndefinedFields((o.items || []).slice(0, 100)),
    subtotal: Math.max(0, roundCOP(o.subtotal)),
    discount: Math.max(0, roundCOP(o.discount)),
    ...(typeof o.ivaTax === 'number' ? { ivaTax: Math.max(0, roundCOP(o.ivaTax)) } : {}),
    ...(typeof o.incTax === 'number' ? { incTax: Math.max(0, roundCOP(o.incTax)) } : {}),
    tax: Math.max(0, roundCOP(o.tax)),
    tip: Math.max(0, roundCOP(o.tip)),
    total: Math.max(0, roundCOP(o.total)),
    paidAmount: Math.max(0, roundCOP(o.paidAmount)),
    payments: omitUndefinedFields(o.payments || []),
    ...(typeof o.guestCount === 'number' ? { guestCount: o.guestCount } : {}),
    ...(typeof o.closedAtMs === 'number' ? { closedAtMs: o.closedAtMs } : {}),
    version: Math.max(1, Number(o.version || 1)),
  };

  assertNoHeavyBlobPayload(base, 'order');

  if (isCreate) {
    return omitUndefinedFields({
      id: o.id,
      restaurantId: o.restaurantId,
      orderNumber: Math.max(1, Math.min(999_999_999, Math.round(Number(o.orderNumber)))),
      orderType: o.orderType,
      waiterId: o.waiterId.slice(0, 128),
      waiterName: o.waiterName.slice(0, 100),
      openedAtMs: Number(o.openedAtMs),
      ...base,
    });
  }

  return omitUndefinedFields(base);
}

function sanitizeCashSessionForCloud(s: CashSession, isCreate: boolean) {
  // Validate bounded Firestore fields instead of silently dropping financial history.
  assertCashSessionLimits(s);
  const cleanSalesByMethod = s.salesByMethod
    ? Object.fromEntries(
        Object.entries(s.salesByMethod)
          .map(([k, v]) => [k, Math.max(0, roundCOP(Number(v || 0)))])
      )
    : undefined;

  const base = {
    status: s.status,
    movements: omitUndefinedFields(s.movements || []),
    expectedCash: roundCOP(s.expectedCash),
    ...(typeof s.countedCash === 'number' ? { countedCash: roundCOP(s.countedCash) } : {}),
    ...(typeof s.difference === 'number' ? { difference: roundCOP(s.difference) } : {}),
    totalSales: Math.max(0, roundCOP(s.totalSales)),
    ...(cleanSalesByMethod ? { salesByMethod: cleanSalesByMethod } : {}),
    ...(s.appliedPaymentIds
      ? { appliedPaymentIds: s.appliedPaymentIds.slice(-300) }
      : {}),
    ...(s.closedBy ? { closedBy: s.closedBy.slice(0, 128) } : {}),
    ...(s.closedByName ? { closedByName: s.closedByName.slice(0, 100) } : {}),
    ...(typeof s.closedAtMs === 'number' ? { closedAtMs: s.closedAtMs } : {}),
    version: Math.max(1, Number(s.version || 1)),
  };

  assertNoHeavyBlobPayload(base, 'cashSession');

  if (isCreate) {
    return omitUndefinedFields({
      id: s.id,
      restaurantId: s.restaurantId,
      openedBy: s.openedBy.slice(0, 128),
      openedByName: s.openedByName.slice(0, 100),
      openedAtMs: Number(s.openedAtMs),
      initialBase: Math.max(0, roundCOP(s.initialBase)),
      ...base,
    });
  }

  return omitUndefinedFields(base);
}

function buildRoleOrderUpdatePayload(finalOrder: OrderRecord, activeRole: UserRole) {
  assertOrderPaymentLimit(finalOrder.payments || []);
  if (activeRole === 'cajero') {
    const payload = {
      status: finalOrder.status,
      discount: Math.max(0, roundCOP(finalOrder.discount)),
      ...(typeof finalOrder.ivaTax === 'number'
        ? { ivaTax: Math.max(0, roundCOP(finalOrder.ivaTax)) }
        : {}),
      ...(typeof finalOrder.incTax === 'number'
        ? { incTax: Math.max(0, roundCOP(finalOrder.incTax)) }
        : {}),
      tax: Math.max(0, roundCOP(finalOrder.tax)),
      tip: Math.max(0, roundCOP(finalOrder.tip)),
      total: Math.max(0, roundCOP(finalOrder.total)),
      paidAmount: Math.max(0, roundCOP(finalOrder.paidAmount)),
      payments: omitUndefinedFields(finalOrder.payments || []),
      ...(typeof finalOrder.closedAtMs === 'number' ? { closedAtMs: finalOrder.closedAtMs } : {}),
      version: Math.max(1, Number(finalOrder.version || 1)),
      updatedAt: serverTimestamp(),
    };
    assertNoHeavyBlobPayload(payload, 'order.cajero');
    return payload;
  }
  if (activeRole === 'mesero') {
    const payload = {
      ...(finalOrder.tableId ? { tableId: finalOrder.tableId.slice(0, 128) } : {}),
      ...(finalOrder.tableName ? { tableName: finalOrder.tableName.slice(0, 80) } : {}),
      status: finalOrder.status,
      items: omitUndefinedFields((finalOrder.items || []).slice(0, 100)),
      subtotal: Math.max(0, roundCOP(finalOrder.subtotal)),
      ...(typeof finalOrder.ivaTax === 'number'
        ? { ivaTax: Math.max(0, roundCOP(finalOrder.ivaTax)) }
        : {}),
      ...(typeof finalOrder.incTax === 'number'
        ? { incTax: Math.max(0, roundCOP(finalOrder.incTax)) }
        : {}),
      tax: Math.max(0, roundCOP(finalOrder.tax)),
      total: Math.max(0, roundCOP(finalOrder.total)),
      ...(typeof finalOrder.guestCount === 'number' ? { guestCount: finalOrder.guestCount } : {}),
      ...(typeof finalOrder.closedAtMs === 'number' ? { closedAtMs: finalOrder.closedAtMs } : {}),
      version: Math.max(1, Number(finalOrder.version || 1)),
      updatedAt: serverTimestamp(),
    };
    assertNoHeavyBlobPayload(payload, 'order.mesero');
    return payload;
  }
  return {
    ...sanitizeOrderForCloud(finalOrder, false),
    updatedAt: serverTimestamp(),
  };
}

/**
 * Read-only lookup for an existing cloud restaurant link.
 * Creates ZERO Firestore documents when a user stays in local-only mode.
 */
export async function fetchUserCloudLink(uid: string): Promise<{
  exists: boolean;
  restaurantId: string;
  role: UserRole | 'none';
}> {
  if (!uid || !VALID_ID_REGEX.test(uid)) {
    return { exists: false, restaurantId: '', role: 'none' };
  }
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    recordQueryExecuted(snap.exists() ? 1 : 0);
    if (!snap.exists()) {
      return { exists: false, restaurantId: '', role: 'none' };
    }
    const data = snap.data();
    return {
      exists: true,
      restaurantId: String(data.restaurantId || ''),
      role: (data.role || 'none') as UserRole | 'none',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }
}

export async function ensureUserAccountDoc(uid: string, displayName: string, email: string) {
  const userRef = doc(db, 'users', uid);
  try {
    const snap = await getDoc(userRef);
    recordQueryExecuted(snap.exists() ? 1 : 0);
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
      recordWriteExecuted(2);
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

export async function resolveVerifiedMembership(
  uid: string,
  candidateRestaurantId: string,
  deviceId: string
): Promise<{
  active: boolean;
  role: UserRole | null;
  reason?: 'member_revoked' | 'device_revoked' | 'not_member' | 'access_unverified';
}> {
  if (!candidateRestaurantId || !VALID_ID_REGEX.test(candidateRestaurantId) || !VALID_ID_REGEX.test(uid)) {
    return { active: false, role: null, reason: 'not_member' };
  }

  try {
    const memberSnap = await getDoc(doc(db, 'restaurants', candidateRestaurantId, 'members', uid));
    recordQueryExecuted(memberSnap.exists() ? 1 : 0);
    if (!memberSnap.exists()) {
      return { active: false, role: null, reason: 'not_member' };
    }
    const memberData = memberSnap.data();
    if (memberData.status !== 'active') {
      return { active: false, role: null, reason: 'member_revoked' };
    }

    if (deviceId && VALID_ID_REGEX.test(deviceId)) {
      const devSnap = await getDoc(doc(db, 'restaurants', candidateRestaurantId, 'devices', deviceId)).catch(err => { if (isPermissionDeniedError(err)) return null; throw err; });
      recordQueryExecuted(devSnap?.exists() ? 1 : 0);
      if (devSnap?.exists() && devSnap.data().status === 'revoked') {
        return { active: false, role: null, reason: 'device_revoked' };
      }
    }

    const verifiedRole = memberData.role as UserRole;
    if (!['admin', 'mesero', 'cocina', 'cajero'].includes(verifiedRole)) {
      return { active: false, role: null, reason: 'not_member' };
    }
    return { active: true, role: verifiedRole };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      return { active: false, role: null, reason: 'access_unverified' };
    }
    handleFirestoreError(err, OperationType.GET, `restaurants/${candidateRestaurantId}/members/${uid}`);
  }
}

export async function clearUserActiveRestaurantLink(uid: string): Promise<void> {
  if (!uid || !VALID_ID_REGEX.test(uid)) return;
  try {
    await updateDoc(doc(db, 'users', uid), {
      restaurantId: '',
      role: 'none',
      updatedAt: serverTimestamp(),
    });
    recordWriteExecuted(1);
  } catch {
    // Best-effort pointer reset on revocation
  }
}

export async function registerOrHeartbeatDevice(params: {
  restaurantId: string;
  deviceId: string;
  uid: string;
  userName: string;
  role?: UserRole;
  deviceLabel?: string;
}): Promise<'active' | 'revoked'> {
  const { restaurantId, deviceId, uid, userName, role } = params;
  if (!VALID_ID_REGEX.test(restaurantId) || !VALID_ID_REGEX.test(deviceId) || !VALID_ID_REGEX.test(uid)) {
    return 'revoked';
  }
  const ref = doc(db, 'restaurants', restaurantId, 'devices', deviceId);
  const label = (params.deviceLabel || getDefaultDeviceLabel()).slice(0, 80);
  const cleanUser = (userName || 'Usuario').slice(0, 100);

  try {
    const snap = await getDoc(ref);
    recordQueryExecuted(snap.exists() ? 1 : 0);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: deviceId,
        restaurantId,
        uid,
        userName: cleanUser,
        ...(role ? { role } : {}),
        deviceLabel: label,
        status: 'active',
        lastSeenAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      recordWriteExecuted(1);
      return 'active';
    }
    const data = snap.data();
    if (data.uid !== uid) return 'revoked';
    const lastSeenMs = toMillis(data.lastSeenAt, 0);
    const sameMeta =
      data.uid === uid &&
      data.userName === cleanUser &&
      data.deviceLabel === label &&
      (!role || data.role === role);
    if (data.uid === uid && (data.status === 'revoked' || !sameMeta || Date.now() - lastSeenMs > 12 * 60 * 60 * 1000)) {
      await updateDoc(ref, {
        userName: cleanUser,
        ...(role ? { role } : {}),
        deviceLabel: label,
        status: 'active',
        lastSeenAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      recordWriteExecuted(1);
    }
    return 'active';
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      return 'revoked';
    }
    handleFirestoreError(err, OperationType.WRITE, `restaurants/${restaurantId}/devices/${deviceId}`);
  }
}

export async function fetchRestaurantDevices(restaurantId: string): Promise<DeviceSession[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'restaurants', restaurantId, 'devices'), where('restaurantId', '==', restaurantId))
    );
    recordQueryExecuted(snap.docs.length);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id),
        restaurantId: String(data.restaurantId),
        uid: String(data.uid),
        userName: String(data.userName),
        role: data.role as UserRole | undefined,
        deviceLabel: String(data.deviceLabel),
        status: data.status as 'active' | 'revoked',
        lastSeenAtMs: toMillis(data.lastSeenAt),
        updatedAtMs: toMillis(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/devices`);
  }
}

export async function fetchIsPlatformAdmin(uid: string): Promise<boolean> {
  if (!uid || !VALID_ID_REGEX.test(uid)) return false;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    if (!snap.exists()) return false;
    const data = snap.data();
    return data.role === 'platform_admin' && data.status === 'active';
  } catch {
    return false;
  }
}

export async function revokeCloudDevice(
  restaurantId: string,
  deviceId: string,
  status: 'active' | 'revoked'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'restaurants', restaurantId, 'devices', deviceId), {
      status,
      updatedAt: serverTimestamp(),
    });
    recordWriteExecuted(1);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/devices/${deviceId}`);
  }
}

export async function createCloudRestaurantAndMigrate(params: {
  uid: string;
  displayName: string;
  email: string;
  localRestaurant: RestaurantConfig;
  localTables: TableNode[];
  localProducts: MenuProduct[];
  localOrders: OrderRecord[];
  localCashSessions: CashSession[];
}): Promise<string> {
  await ensureUserAccountDoc(params.uid, params.displayName, params.email);
  const newRestId = `acct_${params.uid}`;
  const batch = writeBatch(db);
  let writeOpsCount = 0;

  const cloudRestaurant: RestaurantConfig = {
    ...params.localRestaurant,
    id: newRestId,
    ownerId: params.uid,
    plan: 'free',
    version: 1,
    updatedAtMs: Date.now(),
  };

  batch.set(doc(db, 'restaurants', newRestId), {
    ...sanitizeRestaurantForCloud(cloudRestaurant, true),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  writeOpsCount += 1;

  batch.set(doc(db, 'restaurants', newRestId, 'members', params.uid), {
    uid: params.uid,
    restaurantId: newRestId,
    displayName: (params.displayName || 'Administrador').slice(0, 100),
    role: 'admin',
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  writeOpsCount += 1;

  batch.update(doc(db, 'users', params.uid), {
    restaurantId: newRestId,
    role: 'admin',
    updatedAt: serverTimestamp(),
  });
  writeOpsCount += 1;

  const migratedTables = params.localTables.map((t) => ({
    ...t,
    restaurantId: newRestId,
    version: 1,
    updatedAtMs: Date.now(),
  }));
  for (const t of migratedTables) {
    batch.set(doc(db, 'restaurants', newRestId, 'tables', t.id), {
      ...sanitizeTableForCloud(t, true),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    writeOpsCount += 1;
  }

  const migratedProducts = params.localProducts.map((p) => ({
    ...p,
    restaurantId: newRestId,
    version: 1,
    updatedAtMs: Date.now(),
  }));
  for (const p of migratedProducts) {
    batch.set(doc(db, 'restaurants', newRestId, 'products', p.id), {
      ...sanitizeProductForCloud(p, true),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    writeOpsCount += 1;
  }

  const migratedOrders = params.localOrders.slice(0, 100).map((o) => ({
    ...o,
    restaurantId: newRestId,
    waiterId: o.waiterId === 'local_user' ? params.uid : o.waiterId,
    version: 1,
    updatedAtMs: Date.now(),
  }));
  for (const o of migratedOrders) {
    batch.set(doc(db, 'restaurants', newRestId, 'orders', o.id), {
      ...sanitizeOrderForCloud(o, true),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    writeOpsCount += 1;
  }

  try {
    await batch.commit();
    recordWriteExecuted(writeOpsCount);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `restaurants/${newRestId}`);
  }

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
  const outboxStore = tx.objectStore('outbox');
  for (const tKey of [makeTenantKey(params.localRestaurant.id, 'local'), makeTenantKey(params.localRestaurant.id, params.uid)]) {
    const keys = await outboxStore.index('by-tenant').getAllKeys(tKey);
    for (const k of keys) {
      await outboxStore.delete(k);
    }
  }
  await tx.objectStore('meta').put({ key: 'activeRestaurantId', value: newRestId });
  await tx.done;

  return newRestId;
}

async function ensureMembershipQuota(restaurantId:string,inviteCode?:string) {
  const ref=doc(db,'restaurants',restaurantId,'teamPolicy','quota');
  const snap=await getDoc(ref);
  if(snap.exists())return ref;
  const token=await auth.currentUser?.getIdToken();
  if(!token)throw new Error('Inicia sesión para gestionar el equipo.');
  const response=await fetch('/api/licensing/members/init-quota',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId,inviteCode})});
  const data=await response.json();
  if(!response.ok||!data.ok)throw new Error(data.error||'No pudimos preparar los cupos del restaurante.');
  return ref;
}

export async function createCloudInvitation(params: {
  restaurantId: string;
  restaurantName: string;
  role: UserRole;
  createdBy: string;
  ttlMs?: number;
}): Promise<RestaurantInvitation> {
  await ensureMembershipQuota(params.restaurantId);
  const code = generateSecureCode('INV', 12);
  const now = Date.now();
  const ttl = Math.min(14 * 24 * 60 * 60 * 1000, Math.max(60 * 60 * 1000, params.ttlMs ?? DEFAULT_INVITE_TTL_MS));
  const expiresAtMs = now + ttl;
  const path = `restaurants/${params.restaurantId}/invitations/${code}`;

  try {
    await setDoc(doc(db, 'restaurants', params.restaurantId, 'invitations', code), {
      code,
      restaurantId: params.restaurantId,
      restaurantName: params.restaurantName.slice(0, 120),
      role: params.role,
      createdBy: params.createdBy,
      status: 'pending',
      expiresAt: Timestamp.fromMillis(expiresAtMs),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    recordWriteExecuted(1);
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
    expiresAtMs,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

export async function fetchRestaurantInvitations(restaurantId: string): Promise<RestaurantInvitation[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'restaurants', restaurantId, 'invitations'), where('restaurantId', '==', restaurantId))
    );
    recordQueryExecuted(snap.docs.length);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          code: String(data.code),
          restaurantId: String(data.restaurantId),
          restaurantName: String(data.restaurantName),
          role: data.role as UserRole,
          createdBy: String(data.createdBy),
          status: data.status as 'pending' | 'accepted' | 'revoked',
          acceptedBy: data.acceptedBy ? String(data.acceptedBy) : undefined,
          expiresAtMs: toMillis(data.expiresAt, 0),
          createdAtMs: toMillis(data.createdAt),
          updatedAtMs: toMillis(data.updatedAt),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/invitations`);
  }
}

export async function revokeCloudInvitation(restaurantId: string, inviteCode: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'restaurants', restaurantId, 'invitations', inviteCode), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
    recordWriteExecuted(1);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/invitations/${inviteCode}`);
  }
}

export async function acceptCloudInvitation(params: {
  uid: string;
  displayName: string;
  email: string;
  restaurantId: string;
  inviteCode: string;
}): Promise<{ role: UserRole; restaurantName: string }> {
  const cleanRestId = params.restaurantId.trim();
  const cleanCode = params.inviteCode.trim().toUpperCase();

  if (!VALID_ID_REGEX.test(cleanRestId)) {
    throw new Error('El ID del restaurante tiene un formato inválido.');
  }
  if (!/^[A-Z0-9_-]{10,64}$/.test(cleanCode)) {
    throw new Error('El código de invitación tiene un formato inválido.');
  }

  await ensureUserAccountDoc(params.uid, params.displayName, params.email);

  const invRef = doc(db, 'restaurants', cleanRestId, 'invitations', cleanCode);
  let invData: Record<string, unknown> | undefined;
  try {
    const snap = await getDoc(invRef);
    recordQueryExecuted(snap.exists() ? 1 : 0);
    if (!snap.exists()) {
      throw new Error('El código de invitación no existe para ese restaurante.');
    }
    invData = snap.data();
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw new Error('La invitación no existe, ya venció o fue utilizada/revocada.');
    }
    if (err instanceof Error && err.message.includes('invitación')) throw err;
    handleFirestoreError(err, OperationType.GET, `restaurants/${cleanRestId}/invitations/${cleanCode}`);
  }

  if (!invData || invData.status !== 'pending') {
    throw new Error('Esta invitación ya fue utilizada o revocada.');
  }

  const expiresAtMs = toMillis(invData.expiresAt, 0);
  if (expiresAtMs <= Date.now()) {
    throw new Error('Esta invitación ya venció. Solicita un nuevo código al administrador.');
  }

  const role = invData.role as UserRole;
  const memberRef = doc(db,'restaurants',cleanRestId,'members',params.uid);
  const quotaRef=await ensureMembershipQuota(cleanRestId,cleanCode);
  try {
    await runTransaction(db,async tx=>{
      const previous=await tx.get(memberRef);
      const quota=await tx.get(quotaRef);
      const invitation=await tx.get(invRef);
      if(previous.exists()&&previous.data().status==='active')throw new Error('Ya perteneces a este restaurante. Usa Buscar mi negocio.');
      if(!invitation.exists()||invitation.data().status!=='pending')throw new Error('La invitación ya no está disponible.');
      const count=Number(quota.data()?.count);
      if(!Number.isInteger(count)||count<1)throw new Error('No pudimos verificar los cupos.');
      if(count>=5)throw new Error('El restaurante alcanzó el límite de 5 cuentas activas. Solicita liberar un cupo.');
      tx.update(quotaRef,{count:count+1,changedUid:params.uid});
      tx.set(memberRef,{
        uid:params.uid,restaurantId:cleanRestId,displayName:(params.displayName||'Empleado').slice(0,100),
        role,status:'active',inviteCode:cleanCode,createdAt:previous.exists()?previous.data().createdAt:serverTimestamp(),updatedAt:serverTimestamp(),
      });
      tx.update(invRef,{status:'accepted',acceptedBy:params.uid,updatedAt:serverTimestamp()});
      tx.update(doc(db,'users',params.uid),{restaurantId:cleanRestId,role,updatedAt:serverTimestamp()});
    });
    recordWriteExecuted(4);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw new Error('No fue posible aceptar esta invitación (puede haber vencido o haber sido revocada).');
    }
    handleFirestoreError(err, OperationType.WRITE, `restaurants/${cleanRestId}/members/${params.uid}`);
  }

  await setMeta('activeRestaurantId', cleanRestId);
  return { role, restaurantName: String(invData.restaurantName || 'Restaurante') };
}

export async function fetchRestaurantMembers(restaurantId: string): Promise<RestaurantMember[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'restaurants', restaurantId, 'members'), where('restaurantId', '==', restaurantId))
    );
    recordQueryExecuted(snap.docs.length);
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
    const memberRef=doc(db,'restaurants',restaurantId,'members',memberId);
    const slotRef=doc(db,'restaurants',restaurantId,'teamPolicy','delegate');
    const quotaRef=await ensureMembershipQuota(restaurantId);
    await runTransaction(db,async tx=>{
      const member=await tx.get(memberRef);
      if(!member.exists())throw new Error('El empleado no existe.');
      const changesStatus=member.data().status!==status;
      const quota=changesStatus?await tx.get(quotaRef):null;
      if(role==='admin'||member.data().role==='admin'){
        const slot=await tx.get(slotRef);
        const uid=String(slot.data()?.uid||'');
        if(role==='admin'){
          if(uid&&uid!==memberId)throw new Error('Solo puedes tener un administrador delegado.');
          tx.set(slotRef,{uid:memberId});
        }else if(uid===memberId)tx.set(slotRef,{uid:''});
      }
      if(changesStatus){
        const count=Number(quota?.data()?.count);
        if(!Number.isInteger(count)||count<1)throw new Error('No pudimos verificar los cupos.');
        if(status==='active'&&count>=5)throw new Error('El restaurante alcanzó el límite de 5 cuentas activas.');
        tx.update(quotaRef,{count:count+(status==='active'?1:-1),changedUid:memberId});
      }
      tx.update(memberRef,{role,status,updatedAt:serverTimestamp()});
    });
    recordWriteExecuted(1);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurantId}/members/${memberId}`);
  }
}

export async function createOrderAdjustment(params: {
  restaurantId: string;
  orderId: string;
  type: OrderAdjustmentType;
  amountDelta: number;
  reason: string;
  createdBy: string;
  createdByName: string;
}): Promise<OrderAdjustment> {
  const adjId = generateLocalId('oadj');
  const cleanReason = params.reason.trim().slice(0, 300);
  if (cleanReason.length < 3) {
    throw new Error('Ingresa un motivo descriptivo (mínimo 3 caracteres).');
  }
  const cleanDelta = roundCOP(params.amountDelta);
  const path = `restaurants/${params.restaurantId}/orders/${params.orderId}/adjustments/${adjId}`;
  try {
    await setDoc(doc(db, 'restaurants', params.restaurantId, 'orders', params.orderId, 'adjustments', adjId), {
      id: adjId,
      restaurantId: params.restaurantId,
      orderId: params.orderId,
      type: params.type,
      amountDelta: cleanDelta,
      reason: cleanReason,
      createdBy: params.createdBy,
      createdByName: params.createdByName.slice(0, 100),
      createdAt: serverTimestamp(),
    });
    recordWriteExecuted(1);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
  return {
    id: adjId,
    restaurantId: params.restaurantId,
    orderId: params.orderId,
    type: params.type,
    amountDelta: cleanDelta,
    reason: cleanReason,
    createdBy: params.createdBy,
    createdByName: params.createdByName.slice(0, 100),
    createdAtMs: Date.now(),
  };
}

export async function fetchOrderAdjustments(
  restaurantId: string,
  orderId: string
): Promise<OrderAdjustment[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'restaurants', restaurantId, 'orders', orderId, 'adjustments'),
        where('restaurantId', '==', restaurantId),
        where('orderId', '==', orderId)
      )
    );
    recordQueryExecuted(snap.docs.length);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: String(data.id),
          restaurantId: String(data.restaurantId),
          orderId: String(data.orderId),
          type: data.type as OrderAdjustmentType,
          amountDelta: Number(data.amountDelta || 0),
          reason: String(data.reason),
          createdBy: String(data.createdBy),
          createdByName: String(data.createdByName),
          createdAtMs: toMillis(data.createdAt),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/orders/${orderId}/adjustments`);
  }
}

export async function createCashSessionAdjustment(params: {
  restaurantId: string;
  cashSessionId: string;
  type: CashSessionAdjustmentType;
  amountDelta: number;
  reason: string;
  createdBy: string;
  createdByName: string;
}): Promise<CashSessionAdjustment> {
  const adjId = generateLocalId('cadj');
  const cleanReason = params.reason.trim().slice(0, 300);
  if (cleanReason.length < 3) {
    throw new Error('Ingresa un motivo descriptivo (mínimo 3 caracteres).');
  }
  const cleanDelta = roundCOP(params.amountDelta);
  const path = `restaurants/${params.restaurantId}/cashSessions/${params.cashSessionId}/adjustments/${adjId}`;
  try {
    await setDoc(
      doc(db, 'restaurants', params.restaurantId, 'cashSessions', params.cashSessionId, 'adjustments', adjId),
      {
        id: adjId,
        restaurantId: params.restaurantId,
        cashSessionId: params.cashSessionId,
        type: params.type,
        amountDelta: cleanDelta,
        reason: cleanReason,
        createdBy: params.createdBy,
        createdByName: params.createdByName.slice(0, 100),
        createdAt: serverTimestamp(),
      }
    );
    recordWriteExecuted(1);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
  return {
    id: adjId,
    restaurantId: params.restaurantId,
    cashSessionId: params.cashSessionId,
    type: params.type,
    amountDelta: cleanDelta,
    reason: cleanReason,
    createdBy: params.createdBy,
    createdByName: params.createdByName.slice(0, 100),
    createdAtMs: Date.now(),
  };
}

export async function fetchCashSessionAdjustments(
  restaurantId: string,
  cashSessionId: string
): Promise<CashSessionAdjustment[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'restaurants', restaurantId, 'cashSessions', cashSessionId, 'adjustments'),
        where('restaurantId', '==', restaurantId),
        where('cashSessionId', '==', cashSessionId)
      )
    );
    recordQueryExecuted(snap.docs.length);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: String(data.id),
          restaurantId: String(data.restaurantId),
          cashSessionId: String(data.cashSessionId),
          type: data.type as CashSessionAdjustmentType,
          amountDelta: Number(data.amountDelta || 0),
          reason: String(data.reason),
          createdBy: String(data.createdBy),
          createdByName: String(data.createdByName),
          createdAtMs: toMillis(data.createdAt),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.LIST,
      `restaurants/${restaurantId}/cashSessions/${cashSessionId}/adjustments`
    );
  }
}

export async function fetchHistoricalOrdersFromCloud(
  restaurantId: string,
  startMs: number,
  endMs: number,
  pageSize = APP_CONFIG.sync.historyPageSize,
  cursorOpenedAtMs?: number | null
): Promise<HistoricalOrdersPageResult> {
  try {
    const constraints = [
      where('restaurantId', '==', restaurantId),
      where('openedAtMs', '>=', startMs),
      where('openedAtMs', '<=', endMs),
      orderBy('openedAtMs', 'desc'),
      ...(typeof cursorOpenedAtMs === 'number' ? [startAfter(cursorOpenedAtMs)] : []),
      limit(pageSize + 1),
    ];
    const q = query(collection(db, 'restaurants', restaurantId, 'orders'), ...constraints);
    const snap = await getDocs(q);
    recordHistoryQuery(snap.docs.length);

    const mapped = snap.docs.map((d) => mapFirestoreOrder(d.data()));
    const page = buildHistoricalPageResult(mapped, pageSize);
    if (page.orders.length > 0) {
      await commitLocalMutation({ remoteAcknowledgement:true, orders: page.orders });
    }
    return page;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/orders`);
  }
}

async function remapLocalPendingOrderId(
  tenantKey: string,
  oldOrderId: string,
  canonicalOrder: OrderRecord,
  tableId: string,
  updatedTable: TableNode
): Promise<void> {
  const idb = await getDb();
  const tx = idb.transaction(['orders', 'tables', 'outbox'], 'readwrite');
  await tx.objectStore('orders').delete(oldOrderId);
  await tx.objectStore('orders').put(canonicalOrder);
  if (tableId) {
    await tx.objectStore('tables').put(updatedTable);
  }
  const outboxStore = tx.objectStore('outbox');
  const tenantOps = await outboxStore.index('by-tenant').getAll(tenantKey);
  for (const op of tenantOps) {
    if (op.entityType === 'order' && op.entityId === oldOrderId) {
      const oldPayload = op.payload as OrderRecord;
      await outboxStore.put({
        ...op,
        entityId: canonicalOrder.id,
        payload: {
          ...oldPayload,
          id: canonicalOrder.id,
          orderNumber: canonicalOrder.orderNumber,
          waiterId: canonicalOrder.waiterId,
          waiterName: canonicalOrder.waiterName,
          openedAtMs: canonicalOrder.openedAtMs,
        },
      });
    } else if (op.entityType === 'table' && op.entityId === tableId) {
      const tblPayload = op.payload as TableNode;
      if (tblPayload.currentOrderId === oldOrderId) {
        await outboxStore.put({
          ...op,
          payload: { ...tblPayload, currentOrderId: canonicalOrder.id },
        });
      }
    }
  }
  await tx.done;
}

function mergeDelta(target: LocalDeltaPayload, incoming?: LocalDeltaPayload) {
  if (!incoming) return;
  if (incoming.restaurant) target.restaurant = incoming.restaurant;
  if (incoming.tables && incoming.tables.length > 0) {
    target.tables = [...(target.tables || []), ...incoming.tables];
  }
  if (incoming.products && incoming.products.length > 0) {
    target.products = [...(target.products || []), ...incoming.products];
  }
  if (incoming.orders && incoming.orders.length > 0) {
    target.orders = [...(target.orders || []), ...incoming.orders];
  }
  if (incoming.cashSessions && incoming.cashSessions.length > 0) {
    target.cashSessions = [...(target.cashSessions || []), ...incoming.cashSessions];
  }
  if (incoming.removeCashSessionIds && incoming.removeCashSessionIds.length > 0) {
    target.removeCashSessionIds = [...new Set([...(target.removeCashSessionIds || []), ...incoming.removeCashSessionIds])];
  }
  if (incoming.conflicts && incoming.conflicts.length > 0) {
    target.conflicts = [...(target.conflicts || []), ...incoming.conflicts];
  }
}

/**
 * Processes pending outbox mutations for ONLY the active (restaurantId, uid) tenant in FIFO order,
 * preserving permanent failures safely without infinite retries and returning granular deltas.
 */
export async function processOutboxQueue(
  restaurantId: string,
  uid: string,
  taxRate: number,
  incRate: number,
  cashMethodIds: Set<string>,
  activeRole: UserRole,
  onLocalDelta: (delta: LocalDeltaPayload) => Promise<void>,
  canContinue: () => boolean = () => true
): Promise<{ processed: number; conflicts: number; failed: number }> {
  if (!auth.currentUser || auth.currentUser.uid!==uid || !auth.currentUser.emailVerified || !navigator.onLine || !canContinue()) {
    return { processed: 0, conflicts: 0, failed: 0 };
  }
  if (restaurantId.startsWith('local_') || !uid) {
    return { processed: 0, conflicts: 0, failed: 0 };
  }

  if (outboxProcessingPromise) {
    return outboxProcessingPromise;
  }

  const run = async (): Promise<{ processed: number; conflicts: number; failed: number }> => {
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tenantKey = makeTenantKey(restaurantId, uid);
    const idb = await getDb();
    const ops = await idb.getAllFromIndex('outbox', 'by-tenant', tenantKey);
    const now = Date.now();
    let processed = 0;
    let conflicts = 0;
    let failed = 0;
    const accumulatedDelta: LocalDeltaPayload = {};

    const readyOps = selectReadyOutboxOps(ops, now);

    if (readyOps.length === 0) {
      return { processed: 0, conflicts: 0, failed: 0 };
    }

    for (const op of readyOps) {
      if (!canContinue() || !navigator.onLine || auth.currentUser?.uid !== uid) break;
      const freshOp = await claimOutboxOp(op.id, generateLocalId('claim'));
      if (!freshOp) continue;
      if(!canContinue()||auth.currentUser?.uid!==uid||!navigator.onLine){await finishClaimedOutboxOp(freshOp,{...freshOp,nextRetryAt:Date.now()});break;}
      try {
        const res = await syncSingleOutboxOp(
          freshOp,
          restaurantId,
          uid,
          tenantKey,
          taxRate,
          incRate,
          cashMethodIds,
          activeRole
        );
        if (res.outcome === 'conflict') {
          conflicts++;
        } else {
          processed++;
        }
        mergeDelta(accumulatedDelta, res.delta);
        await finishClaimedOutboxOp(freshOp);
      } catch (err) {
        if (!canContinue() || auth.currentUser?.uid !== uid) {
          await finishClaimedOutboxOp(freshOp, {...freshOp,nextRetryAt:Date.now()});
          break;
        }
        failed++;
        const classification = classifySyncError(err);
        const diagnosticStage = err && typeof err === 'object' && 'syncStage' in err ? String(err.syncStage) : (freshOp.meta?.kind || freshOp.entityType);
        const diagnosticCode = classification.code;
        console.warn('[Comandero sync]', {entityType:freshOp.entityType, action:freshOp.action, operation:freshOp.meta?.kind || 'normal', role:activeRole, code:classification.code});
        const retryCount = freshOp.retryCount + 1;
        const reachedCap = retryCount >= APP_CONFIG.sync.maxOutboxRetries;

        if (classification.permanent || reachedCap) {
          recordPermanentError();
          await finishClaimedOutboxOp(freshOp, {
            ...freshOp,
            retryCount,
            failedPermanent: true,
            permanentReason: classification.reason,
            diagnosticStage,
            diagnosticCode,
            lastError: classification.reason,
          });
        } else {
          recordOutboxRetry();
          const delay = Math.min(
            APP_CONFIG.sync.maxBackoffMs,
            APP_CONFIG.sync.initialBackoffMs * Math.pow(2, retryCount - 1)
          );
          await finishClaimedOutboxOp(freshOp, {
            ...freshOp,
            retryCount,
            nextRetryAt: Date.now() + delay,
            lastError: classification.reason,
          });
        }
      }
    }

    const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    recordSyncRunDuration(endMs - startMs);

    if (canContinue()&&auth.currentUser?.uid===uid&&(processed > 0 || conflicts > 0 || failed > 0)) {
      await onLocalDelta({
        ...accumulatedDelta,
        outboxUpdatedForTenant: true,
      });
    }

    return { processed, conflicts, failed };
  };

  outboxProcessingPromise = run().finally(() => {
    outboxProcessingPromise = null;
  });

  return outboxProcessingPromise;
}

async function syncSingleOutboxOp(
  op: OutboxOp,
  restaurantId: string,
  uid: string,
  tenantKey: string,
  taxRate: number,
  incRate: number,
  cashMethodIds: Set<string>,
  activeRole: UserRole
): Promise<{ outcome: 'ok' | 'conflict'; delta?: LocalDeltaPayload }> {
  if (op.entityType === 'restaurant') {
    const local = op.payload as RestaurantConfig;
    const ref = doc(db, 'restaurants', restaurantId);
    if(op.meta?.backupRestore){
      await runTransaction(db,async tx=>{
        const snap=await tx.get(ref);recordQueryExecuted(snap.exists()?1:0);
        if(!snap.exists())throw new Error('El restaurante debe existir antes de restaurar su configuración.');
        tx.update(ref,{...sanitizeRestaurantForCloud({...local,version:Math.max(local.version,Number(snap.data().version||0)+1)},false),updatedAt:serverTimestamp()});
      });
      recordWriteExecuted(1);return {outcome:'ok'};
    }
    if (op.baseVersion >= 1) {
      recordSkippedPreRead(1);
      try {
        await updateDoc(ref, {
          ...sanitizeRestaurantForCloud(local, false),
          updatedAt: serverTimestamp(),
        });
        recordWriteExecuted(1);
        return { outcome: 'ok' };
      } catch (err) {
        if (!isNotFoundError(err)) throw err;
      }
    }
    await setDoc(ref, {
      ...sanitizeRestaurantForCloud(local, true),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    recordWriteExecuted(1);
    return { outcome: 'ok' };
  }

  if (op.entityType === 'table') {
    const local = op.payload as TableNode;
    const ref = doc(db, 'restaurants', restaurantId, 'tables', local.id);

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      recordQueryExecuted(snap.exists() ? 1 : 0);
      if (!snap.exists()) {
        tx.set(ref, {
          ...sanitizeTableForCloud(local, true),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return;
      }
      const remoteVersion = Number(snap.data().version || 1);
      const remote = mapFirestoreTable(snap.data());
      const nextVersion = Math.max(remoteVersion + 1, Number(local.version || 1));
      if(op.meta?.backupRestore&&activeRole==='admin'){
        const {status,currentOrderId,guestCount,occupiedAt,...layout}=sanitizeTableForCloud({...local,deleted:false,version:nextVersion},false) as Record<string,unknown>;
        if(remote.deleted&&!remote.currentOrderId)tx.update(ref,{...layout,status:local.status,currentOrderId:deleteField(),guestCount:deleteField(),occupiedAt:deleteField(),updatedAt:serverTimestamp()});
        else tx.update(ref,{...layout,updatedAt:serverTimestamp()});
        return;
      }
      if (remote.currentOrderId && remote.currentOrderId !== local.currentOrderId) {
        if (activeRole === 'admin' && !local.currentOrderId && local.status === 'available') {
          const {status,currentOrderId,guestCount,occupiedAt,...layout} = sanitizeTableForCloud({...local,version:nextVersion},false) as Record<string,unknown>;
          tx.update(ref,{...layout,updatedAt:serverTimestamp()});
        }
        return;
      }
      // A stale kitchen or layout change must not undo the customer's request for a bill.
      if (remote.status === 'pending_payment' && ['preparing','ready','occupied'].includes(local.status) && remote.currentOrderId === local.currentOrderId) return;
      if (activeRole === 'cocina' && remote.status === 'pending_payment') return;
      if (activeRole === 'cocina') {
        tx.update(ref, {
          status: local.status,
          version: nextVersion,
          updatedAt: serverTimestamp(),
        });
      } else if (activeRole === 'mesero' || activeRole === 'cajero') {
        tx.update(ref, {
          status: local.status,
          currentOrderId: local.currentOrderId ? local.currentOrderId.slice(0, 128) : deleteField(),
          guestCount: typeof local.guestCount === 'number' ? local.guestCount : deleteField(),
          occupiedAt: typeof local.occupiedAt === 'number' ? local.occupiedAt : deleteField(),
          version: nextVersion,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(ref, {
          ...sanitizeTableForCloud({ ...local, version: nextVersion }, false),
          updatedAt: serverTimestamp(),
        });
      }
    });
    recordWriteExecuted(1);
    return { outcome: 'ok' };
  }

  if (op.entityType === 'product') {
    const local = op.payload as MenuProduct;
    const ref = doc(db, 'restaurants', restaurantId, 'products', local.id);
    if(op.meta?.backupRestore){
      const restored=await runTransaction(db,async tx=>{
        const snap=await tx.get(ref);
        recordQueryExecuted(snap.exists()?1:0);
        const value={...local,deleted:false,version:Math.max(local.version,Number(snap.data()?.version||0)+1),updatedAtMs:Date.now()};
        if(snap.exists())tx.update(ref,{...sanitizeProductForCloud(value,false),description:value.description||deleteField(),imageUrl:value.imageUrl||deleteField(),updatedAt:serverTimestamp()});
        else tx.set(ref,{...sanitizeProductForCloud(value,true),createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
        return value;
      });
      recordWriteExecuted(1);
      // Acknowledge the restored version only if a newer local edit has not superseded it.
      const idb=await getDb();const latest=await idb.get('products',local.id);
      if(latest&&latest.version===local.version&&latest.updatedAtMs===local.updatedAtMs){
        await commitLocalMutation({ remoteAcknowledgement:true,products:[restored]});return {outcome:'ok',delta:{products:[restored]}};
      }
      return {outcome:'ok'};
    }
    // Distinguish read authorization failures from create/update rule failures.
    // This diagnostic does not expose product contents or weaken Firestore rules.
    let syncStage = 'product:read';
    try {
      await runTransaction(db, async (tx) => {
        syncStage = 'product:read';
        const snap = await tx.get(ref);
        recordQueryExecuted(snap.exists() ? 1 : 0);
        if (snap.exists()) {
          syncStage = 'product:write_update';
          tx.update(ref, {
            ...sanitizeProductForCloud(local, false),
            updatedAt: serverTimestamp(),
          });
          return;
        }
        syncStage = 'product:write_create';
        tx.set(ref, {
          ...sanitizeProductForCloud(local, true),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    } catch (err) {
      const diagnosticError = new Error(err instanceof Error ? err.message : String(err));
      const originalCode = err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
      Object.assign(diagnosticError, {
        ...(originalCode ? { code: originalCode } : {}),
        syncStage,
        cause: err,
      });
      throw diagnosticError;
    }
    recordWriteExecuted(1);
    return { outcome: 'ok' };
  }

  if (op.entityType === 'order') {
    const local = op.payload as OrderRecord;

    // 1) Atomic Table-Order Lock
    if (op.meta?.kind === 'open_table_order' && local.tableId) {
      const tableRef = doc(db, 'restaurants', restaurantId, 'tables', local.tableId);
      const localOrderRef = doc(db, 'restaurants', restaurantId, 'orders', local.id);

      let syncStage = 'open_table_order:read_table';
      const lockOutcome = await runTransaction(db, async (tx) => {
        syncStage = 'open_table_order:read_table';
        const tableSnap = await tx.get(tableRef);
        syncStage = 'open_table_order:read_order';
        const localOrderSnap = await tx.get(localOrderRef);
        syncStage = 'open_table_order:commit';
        recordQueryExecuted((tableSnap.exists() ? 1 : 0) + (localOrderSnap.exists() ? 1 : 0));

        if (tableSnap.exists()) {
          const tableData = tableSnap.data();
          const remoteCurrentOrderId = tableData.currentOrderId ? String(tableData.currentOrderId) : '';
          if (remoteCurrentOrderId && remoteCurrentOrderId !== local.id) {
            const existingOrderRef = doc(db, 'restaurants', restaurantId, 'orders', remoteCurrentOrderId);
            const existingOrderSnap = await tx.get(existingOrderRef);
            recordQueryExecuted(existingOrderSnap.exists() ? 1 : 0);
            if (existingOrderSnap.exists()) {
              const existingRemoteOrder = mapFirestoreOrder(existingOrderSnap.data());
              if (
                existingRemoteOrder.status !== 'paid' &&
                existingRemoteOrder.status !== 'cancelled'
              ) {
                const mergedOrder = mergeDraftItemsIntoRemoteOrder(
                  local,
                  existingRemoteOrder,
                  taxRate,
                  incRate
                );
                if (local.items.length > 0 && activeRole !== 'cocina') {
                  syncStage = 'open_table_order:merge_existing:' + mergedOrder.status;
                  tx.update(existingOrderRef, buildRoleOrderUpdatePayload(mergedOrder, activeRole));
                }
                const canonicalTable = mapFirestoreTable(tableData);
                return {
                  reusedRemote: true as const,
                  canonicalOrder: mergedOrder,
                  canonicalTable,
                };
              }
            }
          }
        }

        if (!tableSnap.exists()) throw new Error('La mesa ya no existe en la nube. Solicita al administrador revisar el plano.');
        if (!localOrderSnap.exists()) {
          syncStage = 'open_table_order:create:' + local.status;
          tx.set(localOrderRef, {
            ...sanitizeOrderForCloud(local, true),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        if (tableSnap.exists() && activeRole !== 'cocina' && local.status !== 'cancelled' && local.status !== 'paid') {
          const tableData = tableSnap.data();
          const remoteVer = Number(tableData.version || 1);
          const tableStatus = tableData.currentOrderId === local.id && tableData.status === 'pending_payment' ? 'pending_payment' : local.status === 'preparing' ? 'preparing' : local.status === 'ready' ? 'ready' : 'occupied';
          syncStage += ':table:' + tableStatus;
          tx.update(tableRef, {
            status: tableStatus,
            currentOrderId: local.id,
            guestCount: local.guestCount || 2,
            occupiedAt: local.openedAtMs,
            version: remoteVer + 1,
            updatedAt: serverTimestamp(),
          });
        }
        return { reusedRemote: false as const };
      }).catch(err => { if(err && typeof err === 'object') Object.assign(err,{syncStage}); throw err; });
      recordWriteExecuted(2);

      if (lockOutcome.reusedRemote) {
        await remapLocalPendingOrderId(
          tenantKey,
          local.id,
          lockOutcome.canonicalOrder,
          local.tableId,
          lockOutcome.canonicalTable
        );
        return {
          outcome: 'ok',
          delta: {
            orders: [lockOutcome.canonicalOrder],
            tables: [lockOutcome.canonicalTable],
          },
        };
      }
      return { outcome: 'ok' };
    }

    // 1b) Atomic Table Transfer
    if (op.meta?.kind === 'table_transfer' && op.meta.tableId && op.meta.targetTableId) {
      const orderRef = doc(db, 'restaurants', restaurantId, 'orders', local.id);
      const fromTableRef = doc(db, 'restaurants', restaurantId, 'tables', op.meta.tableId);
      const toTableRef = doc(db, 'restaurants', restaurantId, 'tables', op.meta.targetTableId);

      type TransferResult =
        | { status: 'ok'; order: OrderRecord; fromTable: TableNode; toTable: TableNode }
        | { status: 'conflict'; conflict: SyncConflict; remoteOrder?: OrderRecord };

      const transferOutcome = await runTransaction<TransferResult>(db, async (tx) => {
        const orderSnap = await tx.get(orderRef);
        const fromSnap = await tx.get(fromTableRef);
        const toSnap = await tx.get(toTableRef);
        recordQueryExecuted(
          (orderSnap.exists() ? 1 : 0) + (fromSnap.exists() ? 1 : 0) + (toSnap.exists() ? 1 : 0)
        );

        if (!orderSnap.exists() || !fromSnap.exists() || !toSnap.exists()) {
          return { status: 'ok', order: local, fromTable: {} as TableNode, toTable: {} as TableNode };
        }
        const remoteOrder = mapFirestoreOrder(orderSnap.data());
        const remoteFrom = mapFirestoreTable(fromSnap.data());
        const remoteTo = mapFirestoreTable(toSnap.data());

        if (remoteOrder.status === 'paid' || remoteOrder.status === 'cancelled') {
          return {
            status: 'conflict',
            remoteOrder,
            conflict: {
              id: generateLocalId('conf'),
              restaurantId,
              uid,
              tenantKey,
              entityType: 'order',
              entityId: local.id,
              title: `Conflicto al transferir Pedido #${local.orderNumber}`,
              description: `El pedido fue marcado como "${remoteOrder.status}" en otro dispositivo y no puede transferirse.`,
              localSnapshot: local,
              remoteSnapshot: remoteOrder,
              createdAtMs: Date.now(),
            },
          };
        }

        if (remoteTo.currentOrderId && remoteTo.currentOrderId !== remoteOrder.id) {
          return {
            status: 'conflict',
            remoteOrder,
            conflict: {
              id: generateLocalId('conf'),
              restaurantId,
              uid,
              tenantKey,
              entityType: 'table',
              entityId: remoteTo.id,
              title: `Mesa destino "${remoteTo.name}" ocupada`,
              description:
                'La mesa destino fue ocupada desde otro dispositivo mientras transferías el pedido.',
              localSnapshot: local,
              remoteSnapshot: remoteOrder,
              createdAtMs: Date.now(),
            },
          };
        }

        const now = Date.now();
        const nextOrder: OrderRecord = {
          ...remoteOrder,
          tableId: remoteTo.id,
          tableName: remoteTo.name,
          version: remoteOrder.version + 1,
          updatedAtMs: now,
        };
        const nextTo: TableNode = {
          ...remoteTo,
          status: remoteFrom.status === 'available' ? 'occupied' : remoteFrom.status,
          currentOrderId: nextOrder.id,
          guestCount: remoteFrom.guestCount || nextOrder.guestCount,
          occupiedAt: remoteFrom.occupiedAt || nextOrder.openedAtMs,
          version: remoteTo.version + 1,
          updatedAtMs: now,
        };
        const nextFrom: TableNode = {
          ...remoteFrom,
          status: 'available',
          currentOrderId: undefined,
          guestCount: undefined,
          occupiedAt: undefined,
          version: remoteFrom.version + 1,
          updatedAtMs: now,
        };

        tx.update(orderRef, buildRoleOrderUpdatePayload(nextOrder, activeRole));
        tx.update(toTableRef, {
          status: nextTo.status,
          currentOrderId: nextTo.currentOrderId,
          ...(typeof nextTo.guestCount === 'number' ? { guestCount: nextTo.guestCount } : {}),
          ...(typeof nextTo.occupiedAt === 'number' ? { occupiedAt: nextTo.occupiedAt } : {}),
          version: nextTo.version,
          updatedAt: serverTimestamp(),
        });
        tx.update(fromTableRef, {
          status: 'available',
          currentOrderId: deleteField(),
          guestCount: deleteField(),
          occupiedAt: deleteField(),
          version: nextFrom.version,
          updatedAt: serverTimestamp(),
        });
        return { status: 'ok', order: nextOrder, fromTable: nextFrom, toTable: nextTo };
      });

      if (transferOutcome.status === 'conflict') {
        await commitLocalMutation({ remoteAcknowledgement:true,
          ...(transferOutcome.remoteOrder ? { orders: [transferOutcome.remoteOrder] } : {}),
          conflicts: [transferOutcome.conflict],
        });
        return {
          outcome: 'conflict',
          delta: {
            ...(transferOutcome.remoteOrder ? { orders: [transferOutcome.remoteOrder] } : {}),
            conflicts: [transferOutcome.conflict],
          },
        };
      }
      recordWriteExecuted(3);
      if (transferOutcome.fromTable.id && transferOutcome.toTable.id) {
        await commitLocalMutation({ remoteAcknowledgement:true,
          orders: [transferOutcome.order],
          tables: [transferOutcome.fromTable, transferOutcome.toTable],
        });
        return {
          outcome: 'ok',
          delta: {
            orders: [transferOutcome.order],
            tables: [transferOutcome.fromTable, transferOutcome.toTable],
          },
        };
      }
      return { outcome: 'ok' };
    }

    // 1c) Atomic Table Merge
    if (
      op.meta?.kind === 'table_merge' &&
      op.meta.tableId &&
      op.meta.targetTableId &&
      op.meta.relatedOrderId
    ) {
      const dstOrderRef = doc(db, 'restaurants', restaurantId, 'orders', local.id);
      const srcOrderRef = doc(db, 'restaurants', restaurantId, 'orders', op.meta.relatedOrderId);
      const srcTableRef = doc(db, 'restaurants', restaurantId, 'tables', op.meta.tableId);

      type MergeTxResult =
        | { status: 'ok'; dstOrder: OrderRecord; srcOrder: OrderRecord; srcTable: TableNode }
        | { status: 'conflict'; conflict: SyncConflict; remoteOrders: OrderRecord[] };

      const mergeOutcome = await runTransaction<MergeTxResult>(db, async (tx) => {
        const dstSnap = await tx.get(dstOrderRef);
        const srcSnap = await tx.get(srcOrderRef);
        const srcTableSnap = await tx.get(srcTableRef);
        recordQueryExecuted(
          (dstSnap.exists() ? 1 : 0) + (srcSnap.exists() ? 1 : 0) + (srcTableSnap.exists() ? 1 : 0)
        );

        if (!dstSnap.exists() || !srcSnap.exists() || !srcTableSnap.exists()) {
          return {
            status: 'ok',
            dstOrder: local,
            srcOrder: {} as OrderRecord,
            srcTable: {} as TableNode,
          };
        }

        const remoteDst = mapFirestoreOrder(dstSnap.data());
        const remoteSrc = mapFirestoreOrder(srcSnap.data());
        const remoteSrcTable = mapFirestoreTable(srcTableSnap.data());

        if (
          !!remoteDst.appliedMenuOffer || !!remoteSrc.appliedMenuOffer ||
          remoteDst.status === 'paid' ||
          remoteDst.status === 'cancelled' ||
          remoteSrc.status === 'paid' ||
          remoteSrc.status === 'cancelled'
        ) {
          return {
            status: 'conflict',
            remoteOrders: [remoteDst, remoteSrc],
            conflict: {
              id: generateLocalId('conf'),
              restaurantId,
              uid,
              tenantKey,
              entityType: 'order',
              entityId: local.id,
              title: `Conflicto al unir Pedido #${remoteSrc.orderNumber} con #${remoteDst.orderNumber}`,
              description:
                'Uno de los pedidos ya fue cerrado o tiene una promoción aplicada en otro dispositivo.',
              localSnapshot: local,
              remoteSnapshot: remoteDst,
              createdAtMs: Date.now(),
            },
          };
        }

        const now = Date.now();
        const combinedItems = mergeOrderItemsConcurrent(remoteSrc.items, remoteDst.items);
        const { payments: combinedPayments, paidAmount } = mergeOrderPaymentsIdempotent(
          remoteDst.payments,
          remoteSrc.payments
        );
        const totals = calculateOrderTotals({
          items: combinedItems,
          discount: roundCOP(remoteDst.discount + remoteSrc.discount),
          taxRate,
          incRate,
          tipAmount: roundCOP(remoteDst.tip + remoteSrc.tip),
        });

        const nextDst: OrderRecord = {
          ...remoteDst,
          items: combinedItems,
          payments: combinedPayments,
          paidAmount,
          guestCount: (remoteDst.guestCount || 0) + (remoteSrc.guestCount || 0),
          ...totals,
          version: remoteDst.version + 1,
          updatedAtMs: now,
        };
        const nextSrc: OrderRecord = {
          ...remoteSrc,
          status: 'cancelled',
          closedAtMs: now,
          version: remoteSrc.version + 1,
          updatedAtMs: now,
        };
        const nextSrcTable: TableNode = {
          ...remoteSrcTable,
          status: 'available',
          currentOrderId: undefined,
          guestCount: undefined,
          occupiedAt: undefined,
          version: remoteSrcTable.version + 1,
          updatedAtMs: now,
        };

        tx.update(dstOrderRef, buildRoleOrderUpdatePayload(nextDst, activeRole));
        tx.update(srcOrderRef, buildRoleOrderUpdatePayload(nextSrc, activeRole));
        tx.update(srcTableRef, {
          status: 'available',
          currentOrderId: deleteField(),
          guestCount: deleteField(),
          occupiedAt: deleteField(),
          version: nextSrcTable.version,
          updatedAt: serverTimestamp(),
        });

        return { status: 'ok', dstOrder: nextDst, srcOrder: nextSrc, srcTable: nextSrcTable };
      });

      if (mergeOutcome.status === 'conflict') {
        await commitLocalMutation({ remoteAcknowledgement:true,
          orders: mergeOutcome.remoteOrders,
          conflicts: [mergeOutcome.conflict],
        });
        return {
          outcome: 'conflict',
          delta: {
            orders: mergeOutcome.remoteOrders,
            conflicts: [mergeOutcome.conflict],
          },
        };
      }
      recordWriteExecuted(3);
      if (mergeOutcome.srcOrder.id && mergeOutcome.srcTable.id) {
        await commitLocalMutation({ remoteAcknowledgement:true,
          orders: [mergeOutcome.dstOrder, mergeOutcome.srcOrder],
          tables: [mergeOutcome.srcTable],
        });
        return {
          outcome: 'ok',
          delta: {
            orders: [mergeOutcome.dstOrder, mergeOutcome.srcOrder],
            tables: [mergeOutcome.srcTable],
          },
        };
      }
      return { outcome: 'ok' };
    }

    // 2) Atomic Financial / Kitchen / Order Transaction
    const orderRef = doc(db, 'restaurants', restaurantId, 'orders', local.id);
    const cashSessionId =
      op.meta?.kind === 'payment_atomic' &&
      op.meta?.cashSessionId &&
      (activeRole === 'cajero' || activeRole === 'admin')
        ? op.meta.cashSessionId
        : undefined;
    const releaseTableId =
      op.meta?.kind === 'payment_atomic' && op.meta?.tableId && local.status === 'paid'
        ? op.meta.tableId
        : local.status === 'cancelled' ? local.tableId : undefined;
    const kitchenTableId =
      activeRole === 'cocina' && local.tableId ? local.tableId : undefined;

    const cashSessionRef = cashSessionId
      ? doc(db, 'restaurants', restaurantId, 'cashSessions', cashSessionId)
      : null;
    const tableRef = releaseTableId
      ? doc(db, 'restaurants', restaurantId, 'tables', releaseTableId)
      : kitchenTableId
      ? doc(db, 'restaurants', restaurantId, 'tables', kitchenTableId)
      : null;

    type TxResult =
      | { status: 'ok'; order: OrderRecord; cashSession?: CashSession; table?: TableNode; writes: number }
      | { status: 'conflict'; conflict: SyncConflict; remoteOrder: OrderRecord };

    let syncStage = 'order:read_order';
    let writeDiagnostic = '';
    const txResult = await runTransaction<TxResult>(db, async (tx) => {
      writeDiagnostic = '';
      syncStage = 'order:read_order';
      const orderSnap = await tx.get(orderRef);
      syncStage = cashSessionRef ? 'order:read_cash_session' : 'order:read_table';
      const cashSnap = cashSessionRef ? await tx.get(cashSessionRef) : null;
      syncStage = tableRef ? 'order:read_table' : 'order:prepare';
      const tableSnap = tableRef ? await tx.get(tableRef) : null;
      recordQueryExecuted(
        (orderSnap.exists() ? 1 : 0) +
          (cashSnap?.exists() ? 1 : 0) +
          (tableSnap?.exists() ? 1 : 0)
      );

      let finalOrder: OrderRecord = local;
      const orderData = orderSnap.exists() ? orderSnap.data() : undefined;
      const orderExisted = Boolean(orderData);
      const remoteOrderSnapshot = orderData ? mapFirestoreOrder(orderData) : undefined;
      if(!remoteOrderSnapshot&&local.appliedMenuOffer)throw new Error('No se puede recrear un pedido promocional ausente en el servidor.');

      if (remoteOrderSnapshot) {
        const mergeOutcome = mergeOrderRecords(
          local,
          remoteOrderSnapshot,
          taxRate,
          incRate,
          op.baseVersion,
          activeRole
        );

        if (mergeOutcome.conflictReason) {
          return {
            status: 'conflict',
            remoteOrder: remoteOrderSnapshot,
            conflict: {
              id: generateLocalId('conf'),
              restaurantId,
              uid,
              tenantKey,
              entityType: 'order',
              entityId: local.id,
              title: `Conflicto en Pedido #${local.orderNumber}`,
              description: mergeOutcome.conflictReason,
              localSnapshot: local,
              remoteSnapshot: remoteOrderSnapshot,
              createdAtMs: Date.now(),
            },
          };
        }
        finalOrder = mergeOutcome.resolved;
      }

      // Promotional payments are server-owned. Never let the generic outbox
      // write a paid promotional order: Firestore correctly rejects that path.
      // Preserve the local financial snapshot in a conflict for owner inspection.
      if(local.appliedMenuOffer&&(op.meta?.kind==='payment_atomic'||local.status==='paid')){
        const problem=promotionalCheckoutConflict({orderId:local.id,localTableId:local.tableId,remoteTableId:remoteOrderSnapshot?.tableId,cashSessionId,cashExists:!!cashSnap?.exists(),cashOpen:cashSnap?.data()?.status==='open',releaseTableId,tableExists:!!tableSnap?.exists(),tableOrderId:tableSnap?.data()?.currentOrderId});
        const reason=problem?problem+' ':'';
        return {status:'conflict',remoteOrder:remoteOrderSnapshot??local,conflict:{id:generateLocalId('conf'),restaurantId,uid,tenantKey,entityType:'order',entityId:local.id,title:'Cobro promocional pendiente de conciliación',description:reason+'Este pago no puede sincronizarse por la ruta normal. El propietario debe consultar la resolución del cobro antes de volver a cobrar.',localSnapshot:local,remoteSnapshot:remoteOrderSnapshot??local,createdAtMs:Date.now()}};
      }
      let updatedCashSession: CashSession | undefined;
      if (cashSessionRef && (!cashSnap || !cashSnap.exists())) {
        // A payment linked to a cash shift must never be acknowledged without
        // updating that shift in the same Firestore transaction.
        syncStage = 'order:cash_session_missing';
        const missingCashError = new Error(
          'No se encontró en la nube la caja asociada a este cobro. El pedido no se confirmó en el servidor para evitar perder el registro financiero. Requiere revisión antes de volver a cobrar.'
        );
        Object.assign(missingCashError, { code: 'failed-precondition' });
        throw missingCashError;
      }
      if (cashSessionRef && cashSnap && cashSnap.exists()) {
        const remoteSession = mapFirestoreCashSession(cashSnap.data());
        if (remoteSession.status === 'closed') {
          return {
            status: 'conflict',
            remoteOrder: remoteOrderSnapshot ?? local,
            conflict: {
              id: generateLocalId('conf'),
              restaurantId,
              uid,
              tenantKey,
              entityType: 'cashSession',
              entityId: remoteSession.id,
              title: `Caja ya cerrada al sincronizar cobro #${local.orderNumber}`,
              description:
                'El turno de caja asociado ya fue cerrado en otro dispositivo. Concilia el cobro antes de continuar.',
              localSnapshot: {
                ...remoteSession,
                status: 'open',
                totalSales: roundCOP(remoteSession.totalSales + local.paidAmount),
              },
              remoteSnapshot: remoteSession,
              createdAtMs: Date.now(),
            },
          };
        }
        const cashPayments = selectPaymentsForCashSessionSync(
          finalOrder.payments,
          op.meta?.kind === 'payment_atomic' ? op.meta.paymentIds : undefined,
          remoteOrderSnapshot?.payments.map((payment) => payment.paymentId) || []
        );
        const appliedResult = applyPaymentsToCashSessionIdempotent(
          remoteSession,
          cashPayments,
          cashMethodIds
        );
        if (appliedResult.appliedCount > 0) {
          updatedCashSession = appliedResult.session;
        }
      }

      let updatedTable: TableNode | undefined;
      if (tableRef && tableSnap && tableSnap.exists()) {
        const remoteTable = mapFirestoreTable(tableSnap.data());
        if (releaseTableId && (finalOrder.status === 'paid' || finalOrder.status === 'cancelled')) {
          if (!remoteTable.currentOrderId || remoteTable.currentOrderId === finalOrder.id) {
            updatedTable = {
              ...remoteTable,
              status: 'available',
              currentOrderId: undefined,
              guestCount: undefined,
              occupiedAt: undefined,
              version: remoteTable.version + 1,
              updatedAtMs: Date.now(),
            };
          }
        } else if (kitchenTableId && remoteTable.currentOrderId === finalOrder.id && remoteTable.status !== 'pending_payment') {
          const targetTblStatus: TableStatus | null =
            finalOrder.status === 'preparing'
              ? 'preparing'
              : finalOrder.status === 'ready'
              ? 'ready'
              : finalOrder.status === 'delivered'
              ? 'occupied'
              : null;
          if (targetTblStatus) {
            updatedTable = {
              ...remoteTable,
              status: targetTblStatus,
              version: remoteTable.version + 1,
              updatedAtMs: Date.now(),
            };
          }
        }
      }

      let writes = 0;
      const writeTargets = ['order'];
      const writeDetails: string[] = [];
      syncStage = !orderExisted ? 'order:write_create' : 'order:write_update';
      let orderWritePayload: Record<string, unknown>;
      if (!orderExisted) {
        const createPayload = {
          ...sanitizeOrderForCloud(finalOrder, true),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        orderWritePayload = createPayload;
        writeDetails.push(`order:${Object.keys(createPayload).filter((key) => key !== 'updatedAt').join(',')}`);
        tx.set(orderRef, createPayload);
        writes += 1;
      } else if (activeRole === 'cocina') {
        const updatePayload = {
          status: finalOrder.status,
          version: finalOrder.version,
          updatedAt: serverTimestamp(),
        };
        orderWritePayload = updatePayload;
        writeDetails.push(`order:${Object.keys(updatePayload).filter((key) => key !== 'updatedAt').join(',')}`);
        tx.update(orderRef, updatePayload);
        writes += 1;
      } else {
        const updatePayload = buildRoleOrderUpdatePayload(finalOrder, activeRole);
        orderWritePayload = updatePayload;
        writeDetails.push(`order:${Object.keys(updatePayload).filter((key) => key !== 'updatedAt').join(',')}`);
        tx.update(orderRef, updatePayload);
        writes += 1;
      }

      if (cashSessionRef && updatedCashSession) {
        syncStage = 'order:write_cash_session';
        const cashPayload = {
          ...sanitizeCashSessionForCloud(updatedCashSession, false),
          updatedAt: serverTimestamp(),
        };
        writeDetails.push(`cashSession:${Object.keys(cashPayload).filter((key) => key !== 'updatedAt').join(',')}`);
        tx.update(cashSessionRef, cashPayload);
        writes += 1;
        writeTargets.push('cashSession');
      }

      if (tableRef && updatedTable) {
        syncStage = 'order:write_table';
        if (releaseTableId && (finalOrder.status === 'paid' || finalOrder.status === 'cancelled')) {
          const tablePayload = {
            status: 'available',
            currentOrderId: deleteField(),
            guestCount: deleteField(),
            occupiedAt: deleteField(),
            version: updatedTable.version,
            updatedAt: serverTimestamp(),
          };
          writeDetails.push(`table:${Object.keys(tablePayload).filter((key) => key !== 'updatedAt').join(',')}`);
          tx.update(tableRef, tablePayload);
          writes += 1;
          writeTargets.push('table');
        } else if (kitchenTableId) {
          const tablePayload = {
            status: updatedTable.status,
            version: updatedTable.version,
            updatedAt: serverTimestamp(),
          };
          writeDetails.push(`table:${Object.keys(tablePayload).filter((key) => key !== 'updatedAt').join(',')}`);
          tx.update(tableRef, tablePayload);
          writes += 1;
          writeTargets.push('table');
        }
      }

      writeDiagnostic = describeOrderWriteDiagnostic(
        activeRole,
        orderData as Record<string, unknown> | undefined,
        finalOrder,
        orderWritePayload,
        writeTargets,
        writeDetails
      );
      syncStage = `order:commit:${writeTargets.join('+')}`;
      return {
        status: 'ok',
        order: finalOrder,
        cashSession: updatedCashSession,
        table: updatedTable,
        writes,
      };
    }).catch((err) => {
      // FirebaseError instances may not safely accept custom properties. Wrap the
      // original failure so the stage survives into the outbox diagnostic record.
      const diagnosticError = new Error(err instanceof Error ? err.message : String(err));
      const originalCode = err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
      Object.assign(diagnosticError, {
        ...(originalCode ? { code: originalCode } : {}),
        syncStage: writeDiagnostic ? `${syncStage}|${writeDiagnostic}`.slice(0, 300) : syncStage,
        cause: err,
      });
      throw diagnosticError;
    });

    if (txResult.status === 'conflict') {
      await commitLocalMutation({ remoteAcknowledgement:true,
        orders: [txResult.remoteOrder],
        conflicts: [txResult.conflict],
      });
      return {
        outcome: 'conflict',
        delta: {
          orders: [txResult.remoteOrder],
          conflicts: [txResult.conflict],
        },
      };
    }

    recordWriteExecuted(txResult.writes);
    await commitLocalMutation({ remoteAcknowledgement:true,
      orders: [txResult.order],
      ...(txResult.cashSession ? { cashSessions: [txResult.cashSession] } : {}),
      ...(txResult.table ? { tables: [txResult.table] } : {}),
    });
    return {
      outcome: 'ok',
      delta: {
        orders: [txResult.order],
        ...(txResult.cashSession ? { cashSessions: [txResult.cashSession] } : {}),
        ...(txResult.table ? { tables: [txResult.table] } : {}),
      },
    };
  }

  if (op.entityType === 'cashSession') {
    const local = op.payload as CashSession;
    const ref = doc(db, 'restaurants', restaurantId, 'cashSessions', local.id);

    // Only check for duplicate open cash sessions when creating a brand-new shift (baseVersion === 0),
    // avoiding the redundant pre-write getDoc(ref) because runTransaction immediately reads tx.get(ref).
    if (
      op.baseVersion === 0 &&
      local.status === 'open' &&
      local.totalSales === 0 &&
      local.movements.length === 0
    ) {
      recordSkippedPreRead(1);
      const openQ = await getDocs(
        query(
          collection(db, 'restaurants', restaurantId, 'cashSessions'),
          where('restaurantId', '==', restaurantId),
          where('status', '==', 'open'),
          limit(1)
        )
      );
      recordQueryExecuted(openQ.docs.length);
      const otherOpen = openQ.docs.find((d) => d.id !== local.id);
      if (otherOpen) {
        const remoteOpen = mapFirestoreCashSession(otherOpen.data());
        const conflict: SyncConflict = {
          id: generateLocalId('conf'),
          restaurantId,
          uid,
          tenantKey,
          entityType: 'cashSession',
          entityId: local.id,
          title: 'Turno de caja ya abierto en otro dispositivo',
          description: `${remoteOpen.openedByName} ya abrió un turno activo. Conserva el turno remoto para evitar duplicar aperturas.`,
          localSnapshot: local,
          remoteSnapshot: remoteOpen,
          createdAtMs: Date.now(),
        };
        await commitLocalMutation({ remoteAcknowledgement:true,
          cashSessions: [remoteOpen],
          removeCashSessionIds: [local.id],
          conflicts: [conflict],
        });
        return {
          outcome: 'conflict',
          delta: {
            cashSessions: [remoteOpen],
            removeCashSessionIds: [local.id],
            conflicts: [conflict],
          },
        };
      }
    } else {
      recordSkippedPreRead(1);
    }

    type CashTxResult =
      | { status: 'ok'; session: CashSession }
      | { status: 'conflict'; session: CashSession; conflict: SyncConflict };

    const cashTxResult = await runTransaction<CashTxResult>(db, async (tx) => {
      const snap = await tx.get(ref);
      recordQueryExecuted(snap.exists() ? 1 : 0);
      if (!snap.exists()) {
        tx.set(ref, {
          ...sanitizeCashSessionForCloud(local, true),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return { status: 'ok', session: local };
      }

      const remoteSession = mapFirestoreCashSession(snap.data());
      const mergeOutcome = mergeOrValidateCashSession(local, remoteSession);
      if (mergeOutcome.conflictReason) {
        return {
          status: 'conflict',
          session: mergeOutcome.resolved,
          conflict: {
            id: generateLocalId('conf'),
            restaurantId,
            uid,
            tenantKey,
            entityType: 'cashSession',
            entityId: local.id,
            title: 'Conflicto en Caja Registradora',
            description: mergeOutcome.conflictReason,
            localSnapshot: local,
            remoteSnapshot: mergeOutcome.resolved,
            createdAtMs: Date.now(),
          },
        };
      }

      tx.update(ref, {
        ...sanitizeCashSessionForCloud(mergeOutcome.resolved, false),
        updatedAt: serverTimestamp(),
      });
      return { status: 'ok', session: mergeOutcome.resolved };
    });

    if (cashTxResult.status === 'conflict') {
      await commitLocalMutation({ remoteAcknowledgement:true,
        cashSessions: [cashTxResult.session],
        conflicts: [cashTxResult.conflict],
      });
      return {
        outcome: 'conflict',
        delta: {
          cashSessions: [cashTxResult.session],
          conflicts: [cashTxResult.conflict],
        },
      };
    }
    recordWriteExecuted(1);
    await commitLocalMutation({ remoteAcknowledgement:true, cashSessions: [cashTxResult.session] });
    return {
      outcome: 'ok',
      delta: { cashSessions: [cashTxResult.session] },
    };
  }

  return { outcome: 'ok' };
}

/**
 * Attaches centralized, role-scoped Firestore listeners using snap.docChanges() + version-skip checks
 * and emits granular deltas instead of reloading the entire IndexedDB database.
 */
export function attachActiveRestaurantListeners(params: {
  restaurantId: string;
  uid: string;
  deviceId: string;
  activeRole: UserRole;
  onLocalDelta: (delta: LocalDeltaPayload) => Promise<void>;
  onMembershipRoleChanged: (nextRole: UserRole) => void;
  onMembersChanged?: (members: RestaurantMember[]) => void;
  onOperationalAccessDenied?: () => void;
  onAccessRevoked: (reason: string) => void;
}): Unsubscribe {
  const {
    restaurantId,
    uid,
    deviceId,
    activeRole,
    onLocalDelta,
    onMembershipRoleChanged,
    onMembersChanged,
    onOperationalAccessDenied,
    onAccessRevoked,
  } = params;
  if (!auth.currentUser || !auth.currentUser.emailVerified || restaurantId.startsWith('local_')) {
    setActiveListenerSummary(false, null, []);
    return () => {};
  }

  const plan = getRoleSubscriptionPlan(activeRole);
  setActiveListenerSummary(true, activeRole, plan.listenerNames);

  const tenantKey = makeTenantKey(restaurantId, uid);
  const unsubs: Unsubscribe[] = [];
  let revokedTriggered = false;
  let disposed = false;
  const operationalDenied = () => { if (!disposed) onOperationalAccessDenied?.(); };

  const triggerRevoked = (msg: string) => {
    if (disposed || revokedTriggered) return;
    revokedTriggered = true;
    onAccessRevoked(msg);
  };

  // 0a. Live membership & role enforcement
  unsubs.push(
    onSnapshot(
      doc(db, 'restaurants', restaurantId, 'members', uid),
      {includeMetadataChanges:true},
      (snap) => {
        recordQueryExecuted(snap.exists() ? 1 : 0);
        if (disposed || snap.metadata.fromCache) return;
        if (!snap.exists()) {
          triggerRevoked('Tu membresía en este restaurante fue removida.');
          return;
        }
        const data = snap.data();
        if (data.status !== 'active') {
          triggerRevoked('Tu acceso a este restaurante fue revocado por un administrador.');
          return;
        }
        const nextRole = data.role as UserRole;
        if (['admin', 'mesero', 'cocina', 'cajero'].includes(nextRole)) {
          onMembershipRoleChanged(nextRole);
        }
      },
      (err) => {
        if (isPermissionDeniedError(err)) {
          operationalDenied(); // Permission denial alone does not prove membership revocation.
          return;
        }
        handleFirestoreError(err, OperationType.GET, `restaurants/${restaurantId}/members/${uid}`);
      }
    )
  );

  // 0b. Live device revocation enforcement
  if (deviceId && VALID_ID_REGEX.test(deviceId)) {
    unsubs.push(
      onSnapshot(
        doc(db, 'restaurants', restaurantId, 'devices', deviceId),
        {includeMetadataChanges:true},
        (snap) => {
          recordQueryExecuted(snap.exists() ? 1 : 0);
          if (!disposed && !snap.metadata.fromCache && snap.exists() && snap.data().status === 'revoked') {
            triggerRevoked('Este dispositivo fue revocado por un administrador.');
          }
        },
        (err) => {
          if (isPermissionDeniedError(err)) {
            operationalDenied();
          }
        }
      )
    );
  }

  if (activeRole === 'admin' && onMembersChanged) {
    unsubs.push(onSnapshot(
      query(collection(db,'restaurants',restaurantId,'members'),where('restaurantId','==',restaurantId)),
      snap => {
        if(disposed || snap.metadata.fromCache) return;
        const list = snap.docs.map(d => {
          const data=d.data();
          return {uid:String(data.uid),restaurantId:String(data.restaurantId),displayName:String(data.displayName),role:data.role as UserRole,status:data.status as 'active'|'revoked',inviteCode:data.inviteCode?String(data.inviteCode):undefined,updatedAtMs:toMillis(data.updatedAt)};
        });
        recordQueryExecuted(snap.docChanges().length);
        onMembersChanged(list);
      },
      err => { if(isPermissionDeniedError(err)) operationalDenied(); }
    ));
  }

  // 1. Restaurant settings (subscribed for admin, mesero, cajero; 1-time check for cocina if uncached)
  if (plan.subscribeRestaurant) {
    unsubs.push(
      onSnapshot(
        doc(db, 'restaurants', restaurantId),
        async (snap) => {
          if (disposed || !snap.exists()) return;
          const data = snap.data();
          const idb = await getDb();
          const pending=await idb.getAllFromIndex('outbox','by-tenant',tenantKey);
          if(pending.some(o=>o.entityType==='restaurant'&&o.entityId===restaurantId&&!o.failedPermanent)){recordQueryExecuted(1,1);return;}
          const existingLocal = await idb.get('restaurant', restaurantId);
          const merged = mapFirestoreRestaurant(data, existingLocal?.logoDataUrl);

          if (
            existingLocal &&
            existingLocal.version === merged.version &&
            existingLocal.updatedAtMs === merged.updatedAtMs &&
            existingLocal.plan === merged.plan
          ) {
            recordQueryExecuted(1, 1);
            return;
          }

          recordQueryExecuted(1, 0);
          if(disposed||auth.currentUser?.uid!==uid)return;
          await commitLocalMutation({ remoteAcknowledgement:true, restaurant: merged });
          if(!disposed&&auth.currentUser?.uid===uid)await onLocalDelta({ restaurant: merged });
        },
        (err) => {
          if (isPermissionDeniedError(err)) {
            operationalDenied();
            return;
          }
          handleFirestoreError(err, OperationType.GET, `restaurants/${restaurantId}`);
        }
      )
    );
  } else {
    void (async () => {
      try {
        const idb = await getDb();
        const existingLocal = await idb.get('restaurant', restaurantId);
        if (!existingLocal || (existingLocal.version === 1 && existingLocal.name === 'Mi Restaurante')) {
          const snap = await getDoc(doc(db, 'restaurants', restaurantId));
          recordQueryExecuted(snap.exists() ? 1 : 0);
          if (!disposed&&auth.currentUser?.uid===uid&&snap.exists()) {
            const merged = mapFirestoreRestaurant(snap.data(), existingLocal?.logoDataUrl);
            await commitLocalMutation({ remoteAcknowledgement:true, restaurant: merged });
            if(!disposed&&auth.currentUser?.uid===uid)await onLocalDelta({ restaurant: merged });
          }
        }
      } catch {
        // Non-fatal for kitchen role
      }
    })();
  }

  // 2. Floor plan tables (admin, mesero, cajero) — docChanges() + version-skip
  if (plan.subscribeTables) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'restaurants', restaurantId, 'tables'), where('restaurantId', '==', restaurantId)),
        async (snap) => {
          const changes = snap.docChanges();
          if (changes.length === 0) return;

          const idb = await getDb();
          const pendingOps = await idb.getAllFromIndex('outbox', 'by-tenant', tenantKey);
          const pendingTableIds = new Set(
            pendingOps.filter((o) => o.entityType === 'table' && !o.failedPermanent).map((o) => o.entityId)
          );

          const changedTables: TableNode[] = [];
          let skippedCount = 0;

          for (const change of changes) {
            if (change.type === 'removed') {
              const existingLocal = await idb.get('tables', change.doc.id);
              if (existingLocal && !existingLocal.deleted && !pendingTableIds.has(change.doc.id)) {
                changedTables.push({
                  ...existingLocal,
                  deleted: true,
                  updatedAtMs: Date.now(),
                });
              }
              continue;
            }
            const mapped = mapFirestoreTable(change.doc.data());
            if (pendingTableIds.has(mapped.id)) {
              skippedCount++;
              continue;
            }
            const existingLocal = await idb.get('tables', mapped.id);
            if (
              isSameEntityVersion(existingLocal, mapped) &&
              Boolean(existingLocal?.deleted) === mapped.deleted
            ) {
              skippedCount++;
              continue;
            }
            changedTables.push(mapped);
          }

          recordQueryExecuted(changes.length, skippedCount);
          if (!disposed && auth.currentUser?.uid===uid && changedTables.length > 0) {
            await commitLocalMutation({ remoteAcknowledgement:true, tables: changedTables });
            if(!disposed&&auth.currentUser?.uid===uid)await onLocalDelta({ tables: changedTables });
          }
        },
        (err) => {
          if (isPermissionDeniedError(err)) {
            operationalDenied();
            return;
          }
          handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/tables`);
        }
      )
    );
  }

  // 3. Menu products (admin, mesero, cajero) — docChanges() + version-skip
  if (plan.subscribeProducts) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'restaurants', restaurantId, 'products'), where('restaurantId', '==', restaurantId)),
        async (snap) => {
          const changes = snap.docChanges();
          if (changes.length === 0) return;

          const idb = await getDb();
          const pendingOps = await idb.getAllFromIndex('outbox', 'by-tenant', tenantKey);
          const pendingProductIds = new Set(
            pendingOps.filter((o) => o.entityType === 'product' && !o.failedPermanent).map((o) => o.entityId)
          );

          const productsBatch: MenuProduct[] = [];
          let skippedCount = 0;

          for (const change of changes) {
            if (change.type === 'removed') {
              const existingLocal = await idb.get('products', change.doc.id);
              if (existingLocal && !existingLocal.deleted && !pendingProductIds.has(change.doc.id)) {
                productsBatch.push({
                  ...existingLocal,
                  deleted: true,
                  updatedAtMs: Date.now(),
                });
              }
              continue;
            }
            const data = change.doc.data();
            const prodId = String(data.id);
            if (pendingProductIds.has(prodId)) {
              skippedCount++;
              continue;
            }
            const existingLocal = await idb.get('products', prodId);
            const mapped: MenuProduct = {
              id: prodId,
              restaurantId: String(data.restaurantId),
              name: String(data.name),
              description: data.description ? String(data.description) : undefined,
              categoryId: String(data.categoryId),
              price: Number(data.price),
              available: Boolean(data.available),
              favorite: Boolean(data.favorite),
              variants: (data.variants || []) as MenuProduct['variants'],
              addons: (data.addons || []) as MenuProduct['addons'],
              imageUrl: data.imageUrl ? String(data.imageUrl) : undefined,
              qrThumbnailJpeg:normalizeQrThumbnailJpeg(data.qrThumbnailJpeg),
              localImageDataUrl: existingLocal?.qrThumbnailJpeg!==undefined&&normalizeQrThumbnailJpeg(data.qrThumbnailJpeg)!==existingLocal.qrThumbnailJpeg?undefined:existingLocal?.localImageDataUrl,
              deleted: Boolean(data.deleted),
              version: Number(data.version || 1),
              updatedAtMs: toMillis(data.updatedAt),
            };
            if (
              isSameEntityVersion(existingLocal, mapped) &&
              Boolean(existingLocal?.deleted) === mapped.deleted
            ) {
              skippedCount++;
              continue;
            }
            productsBatch.push(mapped);
          }

          recordQueryExecuted(changes.length, skippedCount);
          if (!disposed && auth.currentUser?.uid===uid && productsBatch.length > 0) {
            await commitLocalMutation({ remoteAcknowledgement:true, products: productsBatch });
            if(!disposed&&auth.currentUser?.uid===uid)await onLocalDelta({ products: productsBatch });
          }
        },
        (err) => {
          if (isPermissionDeniedError(err)) {
            operationalDenied();
            return;
          }
          handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/products`);
        }
      )
    );
  }

  let initialOrdersSnapshot = true;
  let initialCashSnapshot = true;
  // 4. Role-scoped active orders — docChanges() + targeted terminal lookup on 'removed'
  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'restaurants', restaurantId, 'orders'),
        where('restaurantId', '==', restaurantId),
        where('status', 'in', plan.ordersStatuses)
      ),
      {includeMetadataChanges:true},
      async (snap) => {
        if(disposed || snap.metadata.fromCache) return;
        const changes = initialOrdersSnapshot ? snap.docs.map(doc=>({type:'added' as const,doc})) : snap.docChanges();
        const first = initialOrdersSnapshot;
        initialOrdersSnapshot = false;
        const idb = await getDb();
        const pendingOps = await idb.getAllFromIndex('outbox', 'by-tenant', tenantKey);
        const pendingOrderIds = new Set(
          pendingOps.filter((o) => o.entityType === 'order' && !o.failedPermanent).map((o) => o.entityId)
        );
        const pendingTableIds = new Set(
          pendingOps.filter((o) => o.entityType === 'table' && !o.failedPermanent).map((o) => o.entityId)
        );

        const ordersToSave: OrderRecord[] = [];
        const tablesToRelease: TableNode[] = [];
        if (first) {
          const visibleIds = new Set(snap.docs.map(d => d.id));
          const locals = await idb.getAllFromIndex('orders','by-restaurant',restaurantId);
          for(const local of locals) {
            if(!plan.ordersStatuses.includes(local.status) || visibleIds.has(local.id) || pendingOrderIds.has(local.id)) continue;
            try {const actual=await getDoc(doc(db,'restaurants',restaurantId,'orders',local.id));recordQueryExecuted(actual.exists()?1:0);if(actual.exists()) ordersToSave.push(mapFirestoreOrder(actual.data()));} catch { /* preserve local data; next reconnect retries */ }
          }
        }
        let skippedCount = 0;

        for (const change of changes) {
          if (change.type === 'removed') {
            const removedId = change.doc.id;
            if (pendingOrderIds.has(removedId)) {
              skippedCount++;
              continue;
            }
            const localOrd = await idb.get('orders', removedId);
            if (!localOrd || localOrd.status === 'paid' || localOrd.status === 'cancelled') {
              skippedCount++;
              continue;
            }
            if (activeRole === 'cocina' && !['pending', 'preparing', 'ready'].includes(localOrd.status)) {
              skippedCount++;
              continue;
            }
            try {
              const terminalSnap = await getDoc(change.doc.ref);
              recordQueryExecuted(terminalSnap.exists() ? 1 : 0);
              if (terminalSnap.exists()) {
                const terminalOrder = mapFirestoreOrder(terminalSnap.data());
                ordersToSave.push(terminalOrder);
                if (
                  plan.subscribeTables &&
                  terminalOrder.tableId &&
                  !pendingTableIds.has(terminalOrder.tableId) &&
                  (terminalOrder.status === 'paid' || terminalOrder.status === 'cancelled')
                ) {
                  const tbl = await idb.get('tables', terminalOrder.tableId);
                  if (tbl && tbl.currentOrderId === terminalOrder.id) {
                    tablesToRelease.push({
                      ...tbl,
                      status: 'available',
                      currentOrderId: undefined,
                      guestCount: undefined,
                      occupiedAt: undefined,
                      updatedAtMs: Date.now(),
                    });
                  }
                }
              }
            } catch {
              // Ignore transient fetch failure
            }
            continue;
          }

          const remoteOrder = mapFirestoreOrder(change.doc.data());
          if (pendingOrderIds.has(remoteOrder.id)) {
            skippedCount++;
            continue;
          }
          const existingLocal = await idb.get('orders', remoteOrder.id);
          if (!shouldApplyRemoteRecord(existingLocal, remoteOrder)) {
            skippedCount++;
            continue;
          }
          ordersToSave.push(remoteOrder);
        }

        recordQueryExecuted(changes.length, skippedCount);

        if (!disposed&&auth.currentUser?.uid===uid&&(ordersToSave.length > 0 || tablesToRelease.length > 0)) {
          await commitLocalMutation({ remoteAcknowledgement:true,
            ...(ordersToSave.length > 0 ? { orders: ordersToSave } : {}),
            ...(tablesToRelease.length > 0 ? { tables: tablesToRelease } : {}),
          });
          if(!disposed&&auth.currentUser?.uid===uid)await onLocalDelta({
            ...(ordersToSave.length > 0 ? { orders: ordersToSave } : {}),
            ...(tablesToRelease.length > 0 ? { tables: tablesToRelease } : {}),
          });
        }
      },
      (err) => {
        if (isPermissionDeniedError(err)) {
          operationalDenied();
          return;
        }
        handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/orders`);
      }
    )
  );

  // 5. Open cash register sessions (ONLY subscribed for admin & cajero)
  if (plan.subscribeCashSessions) {
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'restaurants', restaurantId, 'cashSessions'),
          where('restaurantId', '==', restaurantId),
          where('status', '==', 'open')
        ),
        {includeMetadataChanges:true},
        async (snap) => {
          if(disposed || snap.metadata.fromCache) return;
          const changes = initialCashSnapshot ? snap.docs.map(doc=>({type:'added' as const,doc})) : snap.docChanges();
          const first = initialCashSnapshot;
          initialCashSnapshot = false;
          const idb = await getDb();
          const pendingOps = await idb.getAllFromIndex('outbox', 'by-tenant', tenantKey);
          const pendingCashIds = new Set(
            pendingOps.filter((o) => o.entityType === 'cashSession' && !o.failedPermanent).map((o) => o.entityId)
          );

          const sessionsToSave: CashSession[] = [];
          if(first) {
            const visibleIds=new Set(snap.docs.map(d=>d.id));
            const locals=await idb.getAllFromIndex('cashSessions','by-restaurant',restaurantId);
            for(const local of locals) {
              if(local.status!=='open'||visibleIds.has(local.id)||pendingCashIds.has(local.id)) continue;
              try { const actual=await getDoc(doc(db,'restaurants',restaurantId,'cashSessions',local.id));recordQueryExecuted(actual.exists()?1:0);if(actual.exists())sessionsToSave.push(mapFirestoreCashSession(actual.data())); } catch { /* retain until next reconnect */ }
            }
          }
          let skippedCount = 0;

          for (const change of changes) {
            if (change.type === 'removed') {
              const removedId = change.doc.id;
              if (pendingCashIds.has(removedId)) {
                skippedCount++;
                continue;
              }
              const localSess = await idb.get('cashSessions', removedId);
              if (!localSess || localSess.status !== 'open') {
                skippedCount++;
                continue;
              }
              try {
                const closedSnap = await getDoc(change.doc.ref);
                recordQueryExecuted(closedSnap.exists() ? 1 : 0);
                if (closedSnap.exists()) {
                  sessionsToSave.push(mapFirestoreCashSession(closedSnap.data()));
                }
              } catch {
                // Ignore transient read error
              }
              continue;
            }

            const remoteSess = mapFirestoreCashSession(change.doc.data());
            if (pendingCashIds.has(remoteSess.id)) {
              skippedCount++;
              continue;
            }
            const existingLocal = await idb.get('cashSessions', remoteSess.id);
            if (!shouldApplyRemoteRecord(existingLocal, remoteSess)) {
              skippedCount++;
              continue;
            }
            sessionsToSave.push(remoteSess);
          }

          recordQueryExecuted(changes.length, skippedCount);

          if (!disposed&&auth.currentUser?.uid===uid&&sessionsToSave.length > 0) {
            await commitLocalMutation({ remoteAcknowledgement:true, cashSessions: sessionsToSave });
            if(!disposed&&auth.currentUser?.uid===uid)await onLocalDelta({ cashSessions: sessionsToSave });
          }
        },
        (err) => {
          if (isPermissionDeniedError(err)) {
            return;
          }
          handleFirestoreError(err, OperationType.LIST, `restaurants/${restaurantId}/cashSessions`);
        }
      )
    );
  }

  return () => {
    disposed = true;
    unsubs.forEach((u) => u());
    setActiveListenerSummary(false, null, []);
  };
}

export async function queueSyncOp(
  op: Omit<OutboxOp, 'id' | 'retryCount' | 'nextRetryAt' | 'createdAtMs'>
) {
  await commitLocalMutation({ outboxOps: [op] });
}

/** Explicit server-only read after recovery fencing, never a cached order. */
export async function fetchPromotionRecoveryOrder(restaurantId:string,orderId:string):Promise<OrderRecord>{
 if(!VALID_ID_REGEX.test(restaurantId)||!VALID_ID_REGEX.test(orderId))throw new Error('Pedido inválido.');
 const snapshot=await getDocFromServer(doc(db,'restaurants',restaurantId,'orders',orderId));
 recordQueryExecuted(snapshot.exists()?1:0);
 if(!snapshot.exists())throw new Error('No se encontró el pedido remoto.');
 const order=mapFirestoreOrder(snapshot.data());
 if(order.id!==orderId||order.restaurantId!==restaurantId)throw new Error('Pedido remoto inválido.');
 return order;
}


/** Explicit server reads after a verified checkout receipt; no permanent listeners. */
export async function fetchCheckoutReconciliation(restaurantId:string,orderId:string,cashSessionId:string):Promise<{order:OrderRecord;cash:CashSession;table:TableNode|null}>{
 if(![restaurantId,orderId,cashSessionId].every(id=>VALID_ID_REGEX.test(id)))throw new Error('Liquidación inválida.');
 const order=await fetchPromotionRecoveryOrder(restaurantId,orderId);
 if(order.tableId&&!VALID_ID_REGEX.test(order.tableId))throw new Error('Mesa inválida.');
 const [cashSnap,tableSnap]=await Promise.all([getDocFromServer(doc(db,'restaurants',restaurantId,'cashSessions',cashSessionId)),order.tableId?getDocFromServer(doc(db,'restaurants',restaurantId,'tables',order.tableId)):Promise.resolve(null)]);
 recordQueryExecuted((cashSnap.exists()?1:0)+(tableSnap?.exists()?1:0));
 if(!cashSnap.exists()||(order.tableId&&!tableSnap?.exists()))throw new Error('No se pudo verificar caja o mesa.');
 const cash=mapFirestoreCashSession(cashSnap.data()),table=tableSnap?.exists()?mapFirestoreTable(tableSnap.data()):null;
 if(cash.id!==cashSessionId||cash.restaurantId!==restaurantId||(table&&(table.id!==order.tableId||table.restaurantId!==restaurantId)))throw new Error('Registros remotos inconsistentes.');
 return {order,cash,table};
}
