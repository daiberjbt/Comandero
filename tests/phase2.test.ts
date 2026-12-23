import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTenantKey, orderSeqMetaKey } from '../src/db/indexedDb.ts';
import type {
  CashMovement,
  CashSession,
  MenuProduct,
  OrderItem,
  OrderPayment,
  OrderRecord,
  RestaurantConfig,
} from '../src/types/models.ts';
import { parseAndSanitizeBackup } from '../src/utils/backupSanitizer.ts';
import {
  allocateUniqueOrderNumber,
  calcItemLineTotal,
  calculateOrderTotals,
  deriveDeviceSlot,
  hasSimultaneousIvaAndInc,
  roundCOP,
} from '../src/utils/currency.ts';
import {
  applyMovementToCashSessionIdempotent,
  applyPaymentsToCashSessionIdempotent,
  mergeDraftItemsIntoRemoteOrder,
  mergeOrderItemsConcurrent,
  mergeOrderPaymentsIdempotent,
  mergeOrderRecords,
  selectPaymentsForCashSessionSync,
  assertOrderPaymentLimit,
  assertCashSessionLimits,
  MAX_CASH_SESSION_AMOUNT_COP,
  mergeOrValidateCashSession,
} from '../src/utils/syncMerge.ts';

function makeItem(overrides: Partial<OrderItem> = {}): OrderItem {
  return {
    itemId: 'itm_1',
    productId: 'prod_1',
    productName: 'Bandeja Paisa',
    unitPrice: 32000,
    variantPrice: 0,
    quantity: 1,
    addons: [],
    batchNumber: 1,
    kitchenStatus: 'pending',
    ...overrides,
  };
}

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  const items = overrides.items ?? [makeItem()];
  const totals = calculateOrderTotals({
    items,
    discount: overrides.discount ?? 0,
    taxRate: 0,
    incRate: 8,
    tipAmount: overrides.tip ?? 0,
  });
  return {
    id: 'ord_1',
    restaurantId: 'rest_1',
    orderNumber: 112,
    tableId: 'tbl_1',
    tableName: 'Mesa 1',
    orderType: 'dine_in',
    status: 'pending',
    items,
    ...totals,
    paidAmount: 0,
    payments: [],
    waiterId: 'u_w1',
    waiterName: 'Ana',
    openedAtMs: 1_700_000_000_000,
    version: 1,
    updatedAtMs: 1_700_000_000_000,
    ...overrides,
  };
}

function makeCashSession(overrides: Partial<CashSession> = {}): CashSession {
  return {
    id: 'cash_1',
    restaurantId: 'rest_1',
    status: 'open',
    openedBy: 'u_c1',
    openedByName: 'Carlos',
    openedAtMs: 1_700_000_000_000,
    initialBase: 200000,
    movements: [],
    expectedCash: 200000,
    totalSales: 0,
    salesByMethod: {},
    appliedPaymentIds: [],
    version: 1,
    updatedAtMs: 1_700_000_000_000,
    ...overrides,
  };
}

test('Numeración distribuida offline: dos dispositivos distintos nunca colisionan en secuencia igual', () => {
  const slotA = deriveDeviceSlot('dev_tablet_barra_001');
  const slotB = deriveDeviceSlot('dev_celular_mesero_002');
  assert.ok(slotA >= 10 && slotA <= 99);
  assert.ok(slotB >= 10 && slotB <= 99);
  assert.notEqual(slotA, slotB);

  const generated = new Set<number>();
  for (let seq = 1; seq <= 250; seq++) {
    const nA = allocateUniqueOrderNumber(seq, slotA);
    const nB = allocateUniqueOrderNumber(seq, slotB);
    assert.ok(nA >= 1 && nA <= 999_999_999);
    assert.ok(nB >= 1 && nB <= 999_999_999);
    assert.equal(generated.has(nA), false);
    assert.equal(generated.has(nB), false);
    generated.add(nA);
    generated.add(nB);
  }
});

test('Concurrencia entre meseros y cocina: fusiona ítems, cantidades, notas y estado sin sobrescribir', () => {
  const sharedItem = makeItem({
    itemId: 'itm_shared',
    productName: 'Ajiaco',
    unitPrice: 28000,
    quantity: 1,
    notes: 'Sin alcaparras',
    kitchenStatus: 'pending',
  });

  const waiterA = makeOrder({
    version: 2,
    items: [
      { ...sharedItem, quantity: 2, notes: 'Sin alcaparras' },
      makeItem({ itemId: 'itm_a', productName: 'Limonada', unitPrice: 8000, kitchenStatus: 'draft' }),
    ],
  });

  const waiterB = makeOrder({
    version: 3,
    items: [
      { ...sharedItem, quantity: 1, notes: 'Bien caliente', kitchenStatus: 'preparing' },
      makeItem({ itemId: 'itm_b', productName: 'Empanadas', unitPrice: 12000, kitchenStatus: 'pending' }),
    ],
  });

  const mergedItems = mergeOrderItemsConcurrent(waiterA.items, waiterB.items);
  assert.equal(mergedItems.length, 3);
  const resolvedShared = mergedItems.find((i) => i.itemId === 'itm_shared');
  assert.ok(resolvedShared);
  assert.equal(resolvedShared.quantity, 2);
  assert.equal(resolvedShared.kitchenStatus, 'preparing');
  assert.match(resolvedShared.notes || '', /Bien caliente/);
  assert.match(resolvedShared.notes || '', /Sin alcaparras/);

  // Simular apertura simultánea en la misma mesa: ítem local draft se fusiona en orden remota existente
  const draftLocal = makeOrder({
    id: 'ord_local_dup',
    items: [makeItem({ itemId: 'itm_draft_x', productName: 'Café', unitPrice: 5000, kitchenStatus: 'draft' })],
  });
  const remoteExisting = makeOrder({
    id: 'ord_remote_canon',
    items: [makeItem({ itemId: 'itm_remote_1', productName: 'Arepa', unitPrice: 7000 })],
  });
  const lockedMerged = mergeDraftItemsIntoRemoteOrder(draftLocal, remoteExisting, 0, 8);
  assert.equal(lockedMerged.id, 'ord_remote_canon');
  assert.equal(lockedMerged.items.length, 2);
  assert.equal(lockedMerged.subtotal, 12000);

  // Cocina avanza preparación sin alterar ítems, precios ni totales
  const kitchenLocal = makeOrder({
    status: 'ready',
    items: [], // even if local snapshot lacks items
    total: 0,
  });
  const kitchenOutcome = mergeOrderRecords(kitchenLocal, remoteExisting, 0, 8, 1, 'cocina');
  assert.equal(kitchenOutcome.conflictReason, null);
  assert.equal(kitchenOutcome.resolved.items.length, 1);
  assert.equal(kitchenOutcome.resolved.subtotal, 7000);
});

test('Protección financiera: pedidos cerrados/pagados nunca se sobrescriben por LWW y generan conflicto', () => {
  const remotePaid = makeOrder({ status: 'paid', paidAmount: 34560, closedAtMs: 1_700_000_100_000, version: 5 });
  const staleOfflineEdit = makeOrder({
    status: 'pending',
    version: 2,
    items: [makeItem({ itemId: 'itm_extra', productName: 'Postre', unitPrice: 10000 })],
  });

  const outcomeTerminal = mergeOrderRecords(staleOfflineEdit, remotePaid, 0, 8, 1, 'mesero');
  assert.ok(outcomeTerminal.conflictReason);
  assert.equal(outcomeTerminal.resolved.status, 'paid');

  // Pago offline concurrente cuando otro mesero añadió ítems nuevos antes de sincronizar
  const remoteWithExtraItem = makeOrder({
    version: 4,
    items: [
      makeItem({ itemId: 'itm_1', unitPrice: 30000 }),
      makeItem({ itemId: 'itm_2', productName: 'Vino', unitPrice: 40000 }),
    ],
  });
  const localPaidOldTotal = makeOrder({
    version: 2,
    status: 'paid',
    subtotal: 30000,
    paidAmount: 32400,
    payments: [
      {
        paymentId: 'pay_offline_1',
        methodId: 'efectivo',
        methodName: 'Efectivo',
        amount: 32400,
        receivedAmount: 32400,
        changeAmount: 0,
        tipAmount: 0,
        paidAtMs: 1_700_000_050_000,
        cashierId: 'u_c1',
        cashierName: 'Carlos',
      },
    ],
  });

  const divergenceOutcome = mergeOrderRecords(
    localPaidOldTotal,
    remoteWithExtraItem,
    0,
    8,
    1,
    'cajero'
  );
  assert.ok(divergenceOutcome.conflictReason);
  assert.equal(divergenceOutcome.resolved.items.length, 2);
});

test('Idempotencia estricta de pagos y movimientos de caja + conflicto en cierre concurrente', () => {
  const payment1: OrderPayment = {
    paymentId: 'pay_idem_001',
    methodId: 'efectivo',
    methodName: 'Efectivo',
    amount: 25000,
    receivedAmount: 30000,
    changeAmount: 5000,
    tipAmount: 0,
    paidAtMs: 1_700_000_010_000,
    cashierId: 'u_c1',
    cashierName: 'Carlos',
  };

  const payMerge1 = mergeOrderPaymentsIdempotent([], [payment1]);
  const payMergeRetry = mergeOrderPaymentsIdempotent(payMerge1.payments, [payment1]);
  assert.equal(payMerge1.newlyAdded.length, 1);
  assert.equal(payMergeRetry.newlyAdded.length, 0);
  assert.equal(payMergeRetry.paidAmount, 25000);

  const cashIds = new Set(['efectivo']);
  const session0 = makeCashSession();
  const s1 = applyPaymentsToCashSessionIdempotent(session0, [payment1], cashIds, 1000);
  assert.equal(s1.appliedCount, 1);
  assert.equal(s1.session.expectedCash, 225000);
  assert.equal(s1.session.totalSales, 25000);
  assert.equal(s1.session.salesByMethod?.Efectivo, 25000);

  // Reintento con mismo paymentId NO duplica dinero en caja
  const sRetry = applyPaymentsToCashSessionIdempotent(s1.session, [payment1], cashIds, 2000);
  assert.equal(sRetry.appliedCount, 0);
  assert.equal(sRetry.session.expectedCash, 225000);
  assert.equal(sRetry.session.totalSales, 25000);

  // Idempotencia de movimientos de caja
  const mov: CashMovement = {
    id: 'mov_hielo_01',
    type: 'expense',
    amount: 15000,
    reason: 'Compra hielo',
    createdBy: 'Carlos',
    createdAtMs: 1000,
  };
  const m1 = applyMovementToCashSessionIdempotent(sRetry.session, mov, 3000);
  const mRetry = applyMovementToCashSessionIdempotent(m1.session, mov, 4000);
  assert.equal(m1.applied, true);
  assert.equal(mRetry.applied, false);
  assert.equal(mRetry.session.expectedCash, 210000);

  // Cierre concurrente: si en la nube entraron nuevas ventas no vistas al cerrar offline -> conflicto
  const remoteOpenHigherSales = makeCashSession({
    totalSales: 80000,
    expectedCash: 280000,
    version: 5,
  });
  const localClosingStale = makeCashSession({
    status: 'closed',
    totalSales: 25000,
    expectedCash: 225000,
    countedCash: 225000,
    difference: 0,
    version: 3,
  });
  const closeConflict = mergeOrValidateCashSession(localClosingStale, remoteOpenHigherSales);
  assert.ok(closeConflict.conflictReason);

  // Same total and expected cash can still hide a different payment-method split.
  const remoteDifferentMethod = makeCashSession({
    totalSales: 25000,
    salesByMethod: { Tarjeta: 25000 },
  });
  const localClosingDifferentMethod = makeCashSession({
    status: 'closed',
    totalSales: 25000,
    expectedCash: 200000,
    countedCash: 200000,
    difference: 0,
    salesByMethod: { Efectivo: 25000 },
  });
  const methodConflict = mergeOrValidateCashSession(
    localClosingDifferentMethod,
    remoteDifferentMethod
  );
  assert.match(methodConflict.conflictReason || '', /antes del cierre/);
  assert.equal(methodConflict.resolved.status, 'open');

  // Caja cerrada en nube es inmutable
  const remoteClosed = makeCashSession({ status: 'closed', countedCash: 280000, difference: 0 });
  const localOpenEdit = makeCashSession({ status: 'open', movements: [mov] });
  const closedConflict = mergeOrValidateCashSession(localOpenEdit, remoteClosed);
  assert.ok(closedConflict.conflictReason);
  assert.equal(closedConflict.resolved.status, 'closed');
});

test('La sincronización de movimientos no adelanta ventas offline que deben confirmarse con payment_atomic', () => {
  const payment: OrderPayment = {
    paymentId: 'pay_offline_pending',
    methodId: 'efectivo',
    methodName: 'Efectivo',
    amount: 25000,
    receivedAmount: 25000,
    changeAmount: 0,
    tipAmount: 0,
    paidAtMs: 2000,
    cashierId: 'u_cashier',
    cashierName: 'Carlos',
  };
  const movement: CashMovement = {
    id: 'mov_offline_after_payment',
    type: 'expense',
    amount: 1000,
    reason: 'Compra de insumos',
    createdBy: 'Carlos',
    createdAtMs: 3000,
  };
  const remote = makeCashSession();
  const localWithUnsentPaymentAndMovement = makeCashSession({
    expectedCash: 224000,
    totalSales: 25000,
    salesByMethod: { Efectivo: 25000 },
    appliedPaymentIds: [payment.paymentId],
    movements: [movement],
  });

  const movementSync = mergeOrValidateCashSession(localWithUnsentPaymentAndMovement, remote);
  assert.equal(movementSync.conflictReason, null);
  assert.equal(movementSync.resolved.expectedCash, 199000);
  assert.equal(movementSync.resolved.totalSales, 0);
  assert.deepEqual(movementSync.resolved.salesByMethod, {});
  assert.deepEqual(movementSync.resolved.appliedPaymentIds, []);
  assert.deepEqual(movementSync.resolved.movements.map((item) => item.id), [movement.id]);

  // The order's payment_atomic transaction later applies the sale exactly once.
  const paymentAtomic = applyPaymentsToCashSessionIdempotent(
    movementSync.resolved,
    [payment],
    new Set(['efectivo']),
    4000
  );
  assert.equal(paymentAtomic.appliedCount, 1);
  assert.equal(paymentAtomic.session.expectedCash, 224000);
  assert.equal(paymentAtomic.session.totalSales, 25000);
  assert.equal(paymentAtomic.session.salesByMethod?.Efectivo, 25000);

  // A close request must not finalize the shift while that offline payment is
  // still absent from the server-authoritative payment ledger.
  const closeWithPendingPayment = mergeOrValidateCashSession(
    {
      ...localWithUnsentPaymentAndMovement,
      status: 'closed',
      countedCash: 224000,
      difference: 0,
      closedBy: 'u_cashier',
      closedByName: 'Carlos',
      closedAtMs: 5000,
    },
    remote
  );
  assert.match(closeWithPendingPayment.conflictReason || '', /pagos pendientes de sincronización/);
  assert.equal(closeWithPendingPayment.resolved.status, 'open');
  assert.equal(closeWithPendingPayment.resolved.totalSales, 0);
});

test('La caja no recorta movimientos ni métodos de pago al superar los límites de Firestore', () => {
  const movement = (id: string): CashMovement => ({
    id,
    type: 'expense',
    amount: 1000,
    reason: 'Gasto de prueba',
    createdBy: 'Carlos',
    createdAtMs: 1000,
  });
  const atMovementLimit = makeCashSession({
    movements: Array.from({ length: 150 }, (_, index) => movement(`mov_${index}`)),
  });
  assert.throws(
    () => applyMovementToCashSessionIdempotent(atMovementLimit, movement('mov_extra')),
    /límite de 150 movimientos/
  );
  assert.equal(atMovementLimit.movements.length, 150);

  const remote = makeCashSession({
    movements: Array.from({ length: 75 }, (_, index) => movement(`remote_${index}`)),
  });
  const local = makeCashSession({
    movements: [
      ...remote.movements,
      ...Array.from({ length: 76 }, (_, index) => movement(`local_${index}`)),
    ],
    expectedCash: 200000 - 1000 * 76,
  });
  const overflow = mergeOrValidateCashSession(local, remote);
  assert.match(overflow.conflictReason || '', /superan el límite de 150/);
  assert.equal(overflow.resolved.movements.length, 75);

  const tooManyMethods = makeCashSession({
    salesByMethod: Object.fromEntries(
      Array.from({ length: 21 }, (_, index) => [`Método ${index}`, 1000])
    ),
  });
  assert.throws(
    () => applyMovementToCashSessionIdempotent(tooManyMethods, movement('new_movement')),
    /límite de 20 métodos/
  );
});

test('El límite de registros de pago se valida sin truncar el historial', () => {
  const payments = Array.from({ length: 20 }, (_, index) => ({
    paymentId: `pay_${index}`,
    methodId: 'cash',
    methodName: 'Efectivo',
    amount: 1000,
    receivedAmount: 1000,
    changeAmount: 0,
    tipAmount: 0,
    paidAtMs: 1_700_000_000_000 + index,
    cashierId: 'u_cashier',
    cashierName: 'Caja',
  }));
  assert.doesNotThrow(() => assertOrderPaymentLimit(payments));
  assert.throws(
    () => assertOrderPaymentLimit([...payments, { ...payments[0], paymentId: 'pay_21' }]),
    /límite de 20 registros/
  );
  assert.equal(payments.length, 20);
});

test('Una operación payment_atomic solo aplica a caja los pagos creados por esa operación', () => {
  const historicalPayment: OrderPayment = {
    paymentId: 'pay_historical',
    methodId: 'efectivo',
    methodName: 'Efectivo',
    amount: 25000,
    receivedAmount: 25000,
    changeAmount: 0,
    tipAmount: 0,
    paidAtMs: 1_700_000_010_000,
    cashierId: 'u_c1',
    cashierName: 'Carlos',
  };
  const newPayment: OrderPayment = {
    ...historicalPayment,
    paymentId: 'pay_current_operation',
    amount: 12000,
    receivedAmount: 12000,
  };
  const orderPayments = [historicalPayment, newPayment];

  // Even if the bounded cash-session deduplication history no longer has
  // the old ID, retrying this operation must not replay the historical payment.
  const currentOperationPayments = selectPaymentsForCashSessionSync(
    orderPayments,
    [newPayment.paymentId],
    []
  );
  assert.deepEqual(currentOperationPayments.map((payment) => payment.paymentId), [newPayment.paymentId]);

  const session = makeCashSession({ appliedPaymentIds: [] });
  const applied = applyPaymentsToCashSessionIdempotent(
    session,
    currentOperationPayments,
    new Set(['efectivo']),
    2000
  );
  assert.equal(applied.appliedCount, 1);
  assert.equal(applied.session.totalSales, 12000);
  assert.equal(applied.session.expectedCash, 212000);

  // If the remote order already contains this operation's payment, the
  // original atomic transaction also committed it to cash. Do not replay it,
  // even if its ID has rotated out of the cash session's 300-ID history.
  const alreadyCommittedPayments = selectPaymentsForCashSessionSync(
    orderPayments,
    [newPayment.paymentId],
    [newPayment.paymentId]
  );
  assert.deepEqual(alreadyCommittedPayments, []);
  const replay = applyPaymentsToCashSessionIdempotent(
    session,
    alreadyCommittedPayments,
    new Set(['efectivo']),
    3000
  );
  assert.equal(replay.appliedCount, 0);
  assert.equal(replay.session.totalSales, 0);

  // An explicitly empty operation list means this outbox event added no payments.
  assert.deepEqual(selectPaymentsForCashSessionSync(orderPayments, []), []);
  // Legacy non-payment operations retain the previous all-payments behavior.
  assert.deepEqual(selectPaymentsForCashSessionSync(orderPayments), orderPayments);
});

test('Cálculos COP enteros, desglose IVA/INC sin propina gravada e inmutabilidad de precios históricos', () => {
  // Simular producto del catálogo a 20.000 COP y su adición al pedido
  const catalogProduct: MenuProduct = {
    id: 'prod_burger',
    restaurantId: 'rest_1',
    name: 'Hamburguesa Artesanal',
    categoryId: 'cat_1',
    price: 20000,
    available: true,
    favorite: true,
    variants: [{ id: 'v_doble', name: 'Doble', extraPrice: 6000 }],
    addons: [{ id: 'a_tocineta', name: 'Tocineta', extraPrice: 4000 }],
    deleted: false,
    version: 1,
    updatedAtMs: 1000,
  };

  const frozenOrderItem = makeItem({
    itemId: 'itm_frozen',
    productId: catalogProduct.id,
    productName: catalogProduct.name,
    unitPrice: roundCOP(catalogProduct.price),
    variantName: catalogProduct.variants[0].name,
    variantPrice: roundCOP(catalogProduct.variants[0].extraPrice),
    addons: [{ ...catalogProduct.addons[0] }],
    quantity: 2,
  });

  // Cambio posterior en el precio del catálogo no altera la línea congelada del pedido
  catalogProduct.price = 35000;
  catalogProduct.variants[0].extraPrice = 12000;
  catalogProduct.addons[0].extraPrice = 9000;
  assert.equal(calcItemLineTotal(frozenOrderItem), (20000 + 6000 + 4000) * 2);

  // Propina excluida de la base gravable e impuestos separados (IVA vs INC)
  const totalsInc = calculateOrderTotals({
    items: [frozenOrderItem], // subtotal = 60.000
    discount: 10000, // base gravable = 50.000
    taxRate: 0,
    incRate: 8,
    tipAmount: 5000,
  });
  assert.equal(totalsInc.subtotal, 60000);
  assert.equal(totalsInc.discount, 10000);
  assert.equal(totalsInc.ivaTax, 0);
  assert.equal(totalsInc.incTax, 4000);
  assert.equal(totalsInc.tax, 4000);
  assert.equal(totalsInc.tip, 5000);
  assert.equal(totalsInc.total, 50000 + 4000 + 5000);
  assert.equal(Number.isInteger(totalsInc.total), true);

  assert.equal(hasSimultaneousIvaAndInc(19, 8), true);
  assert.equal(hasSimultaneousIvaAndInc(0, 8), false);
  assert.equal(hasSimultaneousIvaAndInc(19, 0), false);
});

test('Aislamiento de claves por restaurante y usuario + sanitización de backup Phase 2', () => {
  const k1 = makeTenantKey('rest_A', 'uid_1');
  const k2 = makeTenantKey('rest_B', 'uid_1');
  const k3 = makeTenantKey('rest_A', 'uid_2');
  const kLocal = makeTenantKey('local_rest', null);
  assert.notEqual(k1, k2);
  assert.notEqual(k1, k3);
  assert.notEqual(k1, kLocal);
  assert.equal(orderSeqMetaKey(k1), 'nextOrderSeq::rest_A::uid_1');

  const currentRest: RestaurantConfig = {
    id: 'rest_A',
    ownerId: 'uid_1',
    name: 'Restaurante A',
    currency: 'COP',
    taxRate: 0,
    incRate: 8,
    suggestedTipRate: 10,
    printFormat: '80mm',
    plan: 'free',
    zones: [{ id: 'z1', name: 'Salón' }],
    paymentMethods: [{ id: 'pm_1', name: 'Efectivo', enabled: true, isCash: true }],
    categories: [{ id: 'cat_1', name: 'General' }],
    version: 1,
    updatedAtMs: 1000,
  };

  const backupJson = JSON.stringify({
    schemaVersion: 1,
    restaurant: currentRest,
    cashSessions: [
      {
        id: 'cash_b1',
        status: 'closed',
        initialBase: 100000,
        expectedCash: 150000,
        totalSales: 50000,
        salesByMethod: { Efectivo: 50000.4, Nequi: -100 },
        appliedPaymentIds: ['pay_1', 'pay_2'],
      },
    ],
  });

  const sanitized = parseAndSanitizeBackup(backupJson, currentRest);
  assert.equal(sanitized.cashSessions.length, 1);
  assert.equal(sanitized.cashSessions[0].salesByMethod?.Efectivo, 50000);
  assert.equal(sanitized.cashSessions[0].salesByMethod?.Nequi, 0);
  assert.deepEqual(sanitized.cashSessions[0].appliedPaymentIds, ['pay_1', 'pay_2']);
});


test('La caja valida límites monetarios de Firestore antes de guardar o sincronizar', () => {
  const valid = makeCashSession();
  assert.doesNotThrow(() => assertCashSessionLimits(valid));
  assert.doesNotThrow(() => assertCashSessionLimits(makeCashSession({
    initialBase: MAX_CASH_SESSION_AMOUNT_COP,
    expectedCash: MAX_CASH_SESSION_AMOUNT_COP,
    totalSales: MAX_CASH_SESSION_AMOUNT_COP,
    countedCash: MAX_CASH_SESSION_AMOUNT_COP,
    difference: -MAX_CASH_SESSION_AMOUNT_COP,
    movements: [{ id: 'mov_1', type: 'expense', amount: MAX_CASH_SESSION_AMOUNT_COP, reason: 'Prueba', createdBy: 'u_c1', createdAtMs: 1000 }],
    salesByMethod: { Efectivo: MAX_CASH_SESSION_AMOUNT_COP },
  })));

  for (const invalid of [
    makeCashSession({ initialBase: MAX_CASH_SESSION_AMOUNT_COP + 1 }),
    makeCashSession({ initialBase: -1 }),
    makeCashSession({ countedCash: -1 }),
    makeCashSession({ expectedCash: MAX_CASH_SESSION_AMOUNT_COP + 1 }),
    makeCashSession({ expectedCash: -MAX_CASH_SESSION_AMOUNT_COP - 1 }),
    makeCashSession({ totalSales: MAX_CASH_SESSION_AMOUNT_COP + 1 }),
    makeCashSession({ countedCash: MAX_CASH_SESSION_AMOUNT_COP + 1 }),
    makeCashSession({ difference: -MAX_CASH_SESSION_AMOUNT_COP - 1 }),
    makeCashSession({ movements: [{ id: 'mov_1', type: 'income', amount: MAX_CASH_SESSION_AMOUNT_COP + 1, reason: 'Prueba', createdBy: 'u_c1', createdAtMs: 1000 }] }),
    makeCashSession({ salesByMethod: { Efectivo: MAX_CASH_SESSION_AMOUNT_COP + 1 } }),
    makeCashSession({ totalSales: Number.NaN }),
    makeCashSession({ initialBase: 1.5 }),
  ]) {
    assert.throws(() => assertCashSessionLimits(invalid), { code: 'invalid-argument' });
  }
});
