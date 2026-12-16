import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { canCoalesceOutboxOp, mergeCoalescedOutboxOp } from '../src/db/indexedDb.ts';
import {
  getFirebaseMetricsSnapshot,
  recordDocsSkipped,
  recordHistoryQuery,
  recordOutboxCoalesced,
  recordOutboxRetry,
  recordPermanentError,
  recordQueryExecuted,
  recordSkippedPreRead,
  recordSyncRunDuration,
  recordWriteExecuted,
  resetFirebaseMetrics,
  setActiveListenerSummary,
} from '../src/services/firebaseMetrics.ts';
import type { OrderRecord, OutboxOp } from '../src/types/models.ts';
import {
  assertNoHeavyBlobPayload,
  buildHistoricalPageResult,
  classifySyncError,
  getRoleSubscriptionPlan,
  isSameEntityVersion,
} from '../src/utils/syncPolicy.ts';

function makeOutboxOp(overrides: Partial<OutboxOp> = {}): OutboxOp {
  return {
    id: overrides.id ?? 'op_1',
    operationId: overrides.operationId ?? 'op_1',
    tenantKey: 'rest_1::user_1',
    restaurantId: 'rest_1',
    uid: 'user_1',
    entityType: 'order',
    entityId: 'ord_1',
    action: 'upsert',
    priority: 'normal',
    payload: { id: 'ord_1', items: [] },
    baseVersion: 1,
    retryCount: 0,
    nextRetryAt: 0,
    createdAtMs: 1000,
    ...overrides,
  };
}

test('Phase 3 - 1. Role subscription plans enforce least-privilege listeners', () => {
  const adminPlan = getRoleSubscriptionPlan('admin');
  assert.equal(adminPlan.subscribeRestaurant, true);
  assert.equal(adminPlan.subscribeTables, true);
  assert.equal(adminPlan.subscribeProducts, true);
  assert.equal(adminPlan.subscribeCashSessions, true);
  assert.deepEqual(adminPlan.ordersStatuses, ['open', 'pending', 'preparing', 'ready', 'delivered']);

  const waiterPlan = getRoleSubscriptionPlan('mesero');
  assert.equal(waiterPlan.subscribeCashSessions, false);
  assert.equal(waiterPlan.subscribeTables, true);
  assert.equal(waiterPlan.subscribeProducts, true);
  assert.equal(waiterPlan.listenerNames.includes('cashSessions:open'), false);

  const kitchenPlan = getRoleSubscriptionPlan('cocina');
  assert.equal(kitchenPlan.subscribeRestaurant, true);
  assert.equal(kitchenPlan.subscribeTables, true);
  assert.equal(kitchenPlan.subscribeProducts, false);
  assert.equal(kitchenPlan.subscribeCashSessions, false);
  assert.deepEqual(kitchenPlan.ordersStatuses, ['pending', 'preparing', 'ready']);
  assert.deepEqual(kitchenPlan.listenerNames, ['members', 'devices', 'restaurant', 'tables', 'orders:kitchen']);
});

test('Phase 3 - 2. Outbox coalescing merges draft edits safely and skips permanent failures', () => {
  const opA = makeOutboxOp({ id: 'op_a', operationId: 'op_a', payload: { items: ['a'] }, baseVersion: 2 });
  const opB = makeOutboxOp({
    id: 'op_b',
    operationId: 'op_b',
    payload: { items: ['a', 'b'] },
    baseVersion: 3,
    createdAtMs: 2500,
  });

  assert.equal(canCoalesceOutboxOp(opA, opB), true);
  const merged = mergeCoalescedOutboxOp(opA, opB);
  assert.equal(merged.id, 'op_a');
  assert.equal(merged.baseVersion, 2);
  assert.equal(merged.createdAtMs, 1000);
  assert.deepEqual(merged.payload, { items: ['a', 'b'] });

  // Draft update onto an unsent open_table_order keeps atomic lock metadata
  const openOp = makeOutboxOp({
    id: 'op_open',
    operationId: 'op_open',
    meta: { kind: 'open_table_order', tableId: 'tbl_1' },
  });
  assert.equal(canCoalesceOutboxOp(openOp, opB), true);
  const mergedOpen = mergeCoalescedOutboxOp(openOp, opB);
  assert.deepEqual(mergedOpen.meta, { kind: 'open_table_order', tableId: 'tbl_1' });

  // Permanent failed ops are never overwritten/coalesced automatically
  const failedOp = makeOutboxOp({ failedPermanent: true, permanentReason: 'permission-denied' });
  assert.equal(canCoalesceOutboxOp(failedOp, opB), false);

  // Payment atomic ops do not coalesce
  const payOp = makeOutboxOp({ meta: { kind: 'payment_atomic', tableId: 'tbl_1' } });
  assert.equal(canCoalesceOutboxOp(payOp, opB), false);
});

test('Phase 3 - 3. Error classification separates permanent Firestore errors from transient retries', () => {
  const permDenied = classifySyncError({ code: 'permission-denied', message: 'Missing permissions' });
  assert.equal(permDenied.permanent, true);
  assert.equal(permDenied.code, 'permission-denied');

  const heavyErr = classifySyncError(new Error('HEAVY_BLOB_REJECTED: Base64 rejected'));
  assert.equal(heavyErr.permanent, true);

  const offlineErr = classifySyncError({ code: 'unavailable', message: 'Failed to reach backend' });
  assert.equal(offlineErr.permanent, false);
  assert.equal(offlineErr.code, 'unavailable');
});

test('Phase 3 - 4. Heavy blob guard blocks Base64, PDF payloads, local image fields, and huge strings', () => {
  assert.doesNotThrow(() =>
    assertNoHeavyBlobPayload({
      id: 'prod_1',
      name: 'Bandeja Paisa',
      imageUrl: 'https://cdn.example.com/menu/bandeja.webp',
    })
  );

  assert.throws(
    () => assertNoHeavyBlobPayload({ id: 'rest_1', logoDataUrl: 'https://example.com/a.png' }),
    /HEAVY_BLOB_REJECTED/
  );
  assert.throws(
    () => assertNoHeavyBlobPayload({ id: 'prod_1', localImageDataUrl: 'abc' }),
    /HEAVY_BLOB_REJECTED/
  );
  assert.throws(
    () => assertNoHeavyBlobPayload({ id: 'prod_1', imageUrl: 'data:image/png;base64,iVBOR...' }),
    /HEAVY_BLOB_REJECTED/
  );
  assert.throws(
    () => assertNoHeavyBlobPayload({ id: 'doc_1', rawPdf: 'JVBERi0xLjQK...' }),
    /HEAVY_BLOB_REJECTED/
  );
  assert.throws(
    () => assertNoHeavyBlobPayload({ id: 'doc_2', huge: 'x'.repeat(12_001) }),
    /HEAVY_BLOB_REJECTED/
  );

  // Only the explicitly bounded public QR thumbnail may exceed the generic 12 KB string cap.
  assert.doesNotThrow(() =>
    assertNoHeavyBlobPayload({ id: 'prod_2', qrThumbnailJpeg: '/9j/' + 'A'.repeat(20_000) })
  );
  assert.throws(
    () => assertNoHeavyBlobPayload({ id: 'prod_2', qrThumbnailJpeg: '/9j/' + 'A'.repeat(48_000) }),
    /HEAVY_BLOB_REJECTED/
  );
  assert.throws(
    () => assertNoHeavyBlobPayload({ id: 'prod_2', qrThumbnailJpeg: 'data:image/jpeg;base64,' + 'A'.repeat(100) }),
    /HEAVY_BLOB_REJECTED/
  );
});

test('Phase 3 - 5. Version comparison and cursor-based history pagination work deterministically', () => {
  assert.equal(
    isSameEntityVersion(
      { version: 3, updatedAtMs: 1000, status: 'preparing' },
      { version: 3, updatedAtMs: 1000, status: 'preparing' }
    ),
    true
  );
  assert.equal(
    isSameEntityVersion(
      { version: 3, updatedAtMs: 1000, status: 'preparing' },
      { version: 4, updatedAtMs: 1000, status: 'ready' }
    ),
    false
  );
  assert.equal(isSameEntityVersion(undefined, { version: 1, updatedAtMs: 1000 }), false);

  const sampleOrders = [1, 2, 3, 4].map(
    (n) =>
      ({
        id: `ord_${n}`,
        restaurantId: 'rest_1',
        orderNumber: n,
        orderType: 'dine_in',
        status: 'paid',
        waiterId: 'u1',
        waiterName: 'Ana',
        items: [],
        subtotal: 10000,
        discount: 0,
        tax: 0,
        ivaTax: 0,
        incTax: 0,
        tip: 0,
        total: 10000,
        payments: [],
        paidAmount: 10000,
        openedAtMs: 5000 - n * 100,
        version: 1,
        updatedAtMs: 5000 - n * 100,
      }) satisfies OrderRecord
  );

  const pageWithMore = buildHistoricalPageResult(sampleOrders, 3);
  assert.equal(pageWithMore.orders.length, 3);
  assert.equal(pageWithMore.hasMore, true);
  assert.equal(pageWithMore.nextCursorMs, 4700);

  const finalPage = buildHistoricalPageResult(sampleOrders.slice(0, 2), 3);
  assert.equal(finalPage.orders.length, 2);
  assert.equal(finalPage.hasMore, false);
  assert.equal(finalPage.nextCursorMs, null);
});

test('Phase 3 - 6. Local zero-write Firebase session telemetry tracks and resets counters', () => {
  resetFirebaseMetrics();
  setActiveListenerSummary(true, 'mesero', ['members', 'devices', 'tables']);
  recordQueryExecuted(5, 2);
  recordDocsSkipped(1);
  recordWriteExecuted(3);
  recordSkippedPreRead(2);
  recordOutboxCoalesced(4);
  recordOutboxRetry();
  recordPermanentError();
  recordHistoryQuery(10);
  recordSyncRunDuration(120);

  const snap = getFirebaseMetricsSnapshot();
  assert.equal(snap.cloudEnabled, true);
  assert.equal(snap.activeRole, 'mesero');
  assert.deepEqual(snap.activeListeners, ['members', 'devices', 'tables']);
  assert.equal(snap.queriesExecuted, 2);
  assert.equal(snap.docsReceived, 15);
  assert.equal(snap.docsSkippedUnchanged, 3);
  assert.equal(snap.writesExecuted, 3);
  assert.equal(snap.skippedPreReads, 2);
  assert.equal(snap.coalescedOpsCount, 4);
  assert.equal(snap.retriesCount, 1);
  assert.equal(snap.permanentErrorsCount, 1);
  assert.equal(snap.historyQueriesCount, 1);
  assert.equal(snap.lastSyncDurationMs, 120);
  assert.equal(snap.syncRunsCount, 1);

  resetFirebaseMetrics();
  const afterReset = getFirebaseMetricsSnapshot();
  assert.equal(afterReset.queriesExecuted, 0);
  assert.equal(afterReset.writesExecuted, 0);
  assert.equal(afterReset.activeRole, 'mesero');
});

test('Phase 3 - 7. Cleaned assets and firestore.indexes.json schema integrity', () => {
  const root = path.resolve(import.meta.dirname, '..');
  assert.equal(fs.existsSync(path.join(root, 'public/assets/nequi-qr.jpg')), true);
  assert.equal(fs.existsSync(path.join(root, 'public/assets/aistudio')), false);

  const indexesRaw = fs.readFileSync(path.join(root, 'firestore.indexes.json'), 'utf8');
  const parsed = JSON.parse(indexesRaw) as {
    indexes: Array<{ collectionGroup: string; fields: Array<{ fieldPath: string }> }>;
    fieldOverrides: Array<{ collectionGroup: string; fieldPath: string; indexes: unknown[] }>;
  };

  assert.ok(Array.isArray(parsed.indexes) && parsed.indexes.length >= 2);
  assert.ok(
    parsed.indexes.some(
      (idx) =>
        idx.collectionGroup === 'orders' &&
        idx.fields.some((f) => f.fieldPath === 'openedAtMs')
    )
  );
  assert.ok(
    parsed.fieldOverrides.some(
      (ov) => ov.collectionGroup === 'orders' && ov.fieldPath === 'items' && ov.indexes.length === 0
    )
  );
});
