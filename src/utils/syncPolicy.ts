import type { OrderRecord, OrderStatus, UserRole } from '../types/models';

export interface RoleSubscriptionPlan {
  role: UserRole;
  subscribeRestaurant: boolean;
  subscribeTables: boolean;
  subscribeProducts: boolean;
  ordersStatuses: OrderStatus[];
  subscribeCashSessions: boolean;
  listenerNames: string[];
}

export function getRoleSubscriptionPlan(role: UserRole): RoleSubscriptionPlan {
  switch (role) {
    case 'admin':
      return {
        role: 'admin',
        subscribeRestaurant: true,
        subscribeTables: true,
        subscribeProducts: true,
        ordersStatuses: ['open', 'pending', 'preparing', 'ready', 'delivered'],
        subscribeCashSessions: true,
        listenerNames: [
          'members',
          'team',
          'devices',
          'restaurant',
          'tables',
          'products',
          'orders:active',
          'cashSessions:open',
        ],
      };
    case 'cajero':
      return {
        role: 'cajero',
        subscribeRestaurant: true,
        subscribeTables: true,
        subscribeProducts: true,
        ordersStatuses: ['open', 'pending', 'preparing', 'ready', 'delivered'],
        subscribeCashSessions: true,
        listenerNames: [
          'members',
          'devices',
          'restaurant',
          'tables',
          'products',
          'orders:active',
          'cashSessions:open',
        ],
      };
    case 'mesero':
      return {
        role: 'mesero',
        subscribeRestaurant: true,
        subscribeTables: true,
        subscribeProducts: true,
        ordersStatuses: ['open', 'pending', 'preparing', 'ready', 'delivered'],
        subscribeCashSessions: false,
        listenerNames: [
          'members',
          'devices',
          'restaurant',
          'tables',
          'products',
          'orders:active',
        ],
      };
    case 'cocina':
      return {
        role: 'cocina',
        subscribeRestaurant: true,
        subscribeTables: true,
        subscribeProducts: false,
        ordersStatuses: ['pending', 'preparing', 'ready'],
        subscribeCashSessions: false,
        listenerNames: ['members', 'devices', 'restaurant', 'tables', 'orders:kitchen'],
      };
  }
}

export function isSameEntityVersion(
  local: { version: number; updatedAtMs: number; status?: string } | undefined,
  remote: { version: number; updatedAtMs: number; status?: string }
): boolean {
  if (!local) return false;
  return (
    local.version === remote.version &&
    local.updatedAtMs === remote.updatedAtMs &&
    local.status === remote.status
  );
}

export interface SyncErrorClassification {
  permanent: boolean;
  code: string;
  reason: string;
}

const PERMANENT_CODES = new Set([
  'permission-denied',
  'invalid-argument',
  'failed-precondition',
  'out-of-range',
  'data-loss',
  'unimplemented',
  'not-found',
]);

export function classifySyncError(err: unknown): SyncErrorClassification {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err || 'Error desconocido');
  const lower = rawMessage.toLowerCase();

  const normalizedCode = code.replace(/^firestore\//, '');
  const isPermByCode = PERMANENT_CODES.has(normalizedCode);
  const isPermByMsg =
    lower.includes('insufficient permissions') ||
    lower.includes('permission-denied') ||
    lower.includes('base64') ||
    lower.includes('heavy_blob_rejected') ||
    lower.includes('invalid-argument') ||
    lower.includes('inmutables');

  if (isPermByCode || isPermByMsg) {
    return {
      permanent: true,
      code: normalizedCode || 'permanent',
      reason: rawMessage.slice(0, 200),
    };
  }

  return {
    permanent: false,
    code: normalizedCode || 'transient',
    reason: rawMessage.slice(0, 200),
  };
}

export function assertNoHeavyBlobPayload(payload: unknown, label = 'payload', depth = 0): void {
  if (depth > 6 || payload === null || payload === undefined) return;
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (
      trimmed.startsWith('data:') ||
      trimmed.startsWith('JVBERi0') ||
      trimmed.length > 12_000
    ) {
      throw new Error(
        `HEAVY_BLOB_REJECTED: ${label} contiene datos Base64, PDF o supera el tamaño permitido para Firestore.`
      );
    }
    return;
  }
  if (Array.isArray(payload)) {
    for (let i = 0; i < payload.length; i++) {
      assertNoHeavyBlobPayload(payload[i], `${label}[${i}]`, depth + 1);
    }
    return;
  }
  if (typeof payload === 'object') {
    for (const [key, val] of Object.entries(payload as Record<string, unknown>)) {
      if (key === 'logoDataUrl' || key === 'localImageDataUrl') {
        throw new Error(
          `HEAVY_BLOB_REJECTED: El campo local "${key}" no puede sincronizarse a Firestore.`
        );
      }
      // The public QR thumbnail is the only bounded Base64 exception. Keep
      // the 48 KB Firestore rule limit aligned with qrThumbnailJpeg.
      if (key === 'qrThumbnailJpeg') {
        if (val !== null && val !== undefined &&
            (typeof val !== 'string' || val.length > 48_000 ||
             !/^\\/9j\\/[A-Za-z0-9+/]*={0,2}$/.test(val))) {
          throw new Error('HEAVY_BLOB_REJECTED: qrThumbnailJpeg debe ser JPEG Base64 válido y no superar 48 KB.');
        }
        continue;
      }
      assertNoHeavyBlobPayload(val, `${label}.${key}`, depth + 1);
    }
  }
}

export interface HistoricalOrdersPageResult {
  orders: OrderRecord[];
  hasMore: boolean;
  nextCursorMs: number | null;
}

export function buildHistoricalPageResult(
  allMapped: OrderRecord[],
  pageSize: number
): HistoricalOrdersPageResult {
  const hasMore = allMapped.length > pageSize;
  const pageOrders = hasMore ? allMapped.slice(0, pageSize) : allMapped;
  const nextCursorMs =
    hasMore && pageOrders.length > 0 ? pageOrders[pageOrders.length - 1].openedAtMs : null;
  return { orders: pageOrders, hasMore, nextCursorMs };
}

