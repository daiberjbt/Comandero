import {promotionalPaymentTotals} from './menuOffers';
import { canKeepAppliedMenuOffer } from './menuOffers';
import type {
  CashMovement,
  CashSession,
  OrderItem,
  OrderPayment,
  OrderRecord,
  OrderStatus,
  UserRole,
} from '../types/models';
import { calculateOrderTotals, roundCOP } from './currency';

const KITCHEN_ITEM_RANK: Record<OrderItem['kitchenStatus'], number> = {
  draft: 1,
  pending: 2,
  preparing: 3,
  ready: 4,
  delivered: 5,
  cancelled: 6,
};

const ORDER_STATUS_RANK: Record<OrderStatus, number> = {
  open: 1,
  pending: 2,
  preparing: 3,
  ready: 4,
  delivered: 5,
  paid: 6,
  cancelled: 7,
};

function mergeItemNotes(a?: string, b?: string): string | undefined {
  const cleanA = (a || '').trim();
  const cleanB = (b || '').trim();
  if (!cleanA && !cleanB) return undefined;
  if (!cleanA) return cleanB.slice(0, 120);
  if (!cleanB || cleanA === cleanB) return cleanA.slice(0, 120);
  return `${cleanA}; ${cleanB}`.slice(0, 120);
}

export function mergeOrderItemsConcurrent(
  localItems: OrderItem[],
  remoteItems: OrderItem[]
): OrderItem[] {
  const itemMap = new Map<string, OrderItem>();

  for (const rItem of remoteItems || []) {
    itemMap.set(rItem.itemId, rItem);
  }

  for (const lItem of localItems || []) {
    const existing = itemMap.get(lItem.itemId);
    if (!existing) {
      itemMap.set(lItem.itemId, lItem);
      continue;
    }

    const lRank = KITCHEN_ITEM_RANK[lItem.kitchenStatus] || 0;
    const rRank = KITCHEN_ITEM_RANK[existing.kitchenStatus] || 0;
    const winner = lRank >= rRank ? lItem : existing;

    // Preserve frozen unit/variant/addon pricing from whichever snapshot already had it
    const frozenUnitPrice = existing.unitPrice > 0 ? existing.unitPrice : lItem.unitPrice;
    const frozenVariantPrice =
      existing.variantPrice > 0 ? existing.variantPrice : lItem.variantPrice || 0;
    const frozenAddons = existing.addons?.length ? existing.addons : lItem.addons || [];

    const isCancelled = winner.kitchenStatus === 'cancelled';
    const mergedQty = isCancelled
      ? winner.quantity
      : Math.max(1, Math.min(200, Math.max(lItem.quantity || 1, existing.quantity || 1)));

    itemMap.set(lItem.itemId, {
      ...winner,
      unitPrice: roundCOP(frozenUnitPrice),
      variantPrice: roundCOP(frozenVariantPrice),
      addons: frozenAddons,
      quantity: mergedQty,
      notes: mergeItemNotes(existing.notes, lItem.notes),
      batchNumber: Math.max(lItem.batchNumber || 0, existing.batchNumber || 0),
      sentAtMs:
        typeof existing.sentAtMs === 'number' && typeof lItem.sentAtMs === 'number'
          ? Math.min(existing.sentAtMs, lItem.sentAtMs)
          : existing.sentAtMs ?? lItem.sentAtMs,
    });
  }

  return Array.from(itemMap.values()).slice(0, 100);
}

export function mergeOrderPaymentsIdempotent(
  existingPayments: OrderPayment[],
  incomingPayments: OrderPayment[]
): { payments: OrderPayment[]; newlyAdded: OrderPayment[]; paidAmount: number } {
  const payMap = new Map<string, OrderPayment>();
  const newlyAdded: OrderPayment[] = [];

  for (const rp of existingPayments || []) {
    payMap.set(rp.paymentId, rp);
  }
  for (const lp of incomingPayments || []) {
    if (!payMap.has(lp.paymentId)) {
      payMap.set(lp.paymentId, lp);
      newlyAdded.push(lp);
    }
  }

  const payments = Array.from(payMap.values()).slice(0, 20);
  const paidAmount = payments.reduce((s, p) => s + roundCOP(p.amount), 0);
  return { payments, newlyAdded, paidAmount };
}

export interface OrderMergeOutcome {
  resolved: OrderRecord;
  conflictReason: string | null;
}

/**
 * Concurrency-safe order merge:
 * - Never auto-overwrites terminal remote orders ('paid' / 'cancelled') -> emits conflict.
 * - Never drops items added concurrently by different waiters.
 * - Flags financial divergence instead of silent last-write-wins when a local 'paid' closure
 *   collides with concurrent remote item/discount/tip changes.
 */
export function mergeOrderRecords(
  localOrder: OrderRecord,
  remoteOrder: OrderRecord,
  taxRate: number,
  incRate: number,
  baseVersion = 0,
  activeRole: UserRole = 'admin'
): OrderMergeOutcome {
  if (remoteOrder.status === 'paid' || remoteOrder.status === 'cancelled') {
    return {
      resolved: remoteOrder,
      conflictReason: `El pedido fue marcado como "${remoteOrder.status}" en otro dispositivo y es inmutable.`,
    };
  }

  if (activeRole === 'cocina') {
    const canAdvance =
      (remoteOrder.status === 'pending' && localOrder.status === 'preparing') ||
      (remoteOrder.status === 'preparing' && localOrder.status === 'ready') ||
      (remoteOrder.status === 'ready' && localOrder.status === 'delivered');
    return {
      resolved: {
        ...remoteOrder,
        status: canAdvance ? localOrder.status : remoteOrder.status,
        version: Math.max(remoteOrder.version, localOrder.version) + 1,
        updatedAtMs: Date.now(),
      },
      conflictReason: null,
    };
  }

  if (localOrder.status === 'cancelled' && (remoteOrder.paidAmount > 0 || remoteOrder.payments.length > 0 || (remoteOrder.version > baseVersion && remoteOrder.items.some(i => i.kitchenStatus !== 'draft' && i.kitchenStatus !== 'cancelled')))) {
    return {resolved:remoteOrder, conflictReason:'El pedido recibió pagos o productos enviados a cocina en otro dispositivo; revisa antes de cancelar.'};
  }
  const remoteDiverged = remoteOrder.version > baseVersion;
  // A stale offline cancellation must not silently discard newly accepted QR draft items.
  if(localOrder.status==='cancelled'&&remoteDiverged&&remoteOrder.items.some(i=>i.itemId.startsWith('qr_')&&i.kitchenStatus!=='cancelled'&&!localOrder.items.some(l=>l.itemId===i.itemId))){
    return {resolved:remoteOrder,conflictReason:'El pedido recibió productos QR en otro dispositivo. Revisa antes de cancelar.'};
  }
  const mergedItems = !remoteDiverged && (activeRole === 'admin' || activeRole === 'mesero') ? localOrder.items : mergeOrderItemsConcurrent(localOrder.items, remoteOrder.items);
  const { payments: mergedPayments, paidAmount } = mergeOrderPaymentsIdempotent(
    remoteOrder.payments,
    localOrder.payments
  );

  // Detect conflicting simultaneous discount/tip adjustments by two cashiers/admins
  const bothChangedDiscount =
    remoteDiverged &&
    localOrder.discount !== remoteOrder.discount &&
    localOrder.discount > 0 &&
    remoteOrder.discount > 0 &&
    (activeRole === 'cajero' || activeRole === 'admin');
  const bothChangedTip =
    remoteDiverged &&
    localOrder.tip !== remoteOrder.tip &&
    localOrder.tip > 0 &&
    remoteOrder.tip > 0 &&
    (activeRole === 'cajero' || activeRole === 'admin');

  if (bothChangedDiscount || bothChangedTip) {
    return {
      resolved: remoteOrder,
      conflictReason:
        'Dos dispositivos modificaron descuentos o propinas simultáneamente. Revisa y concilia manualmente.',
    };
  }

  // Detect offline payment closure colliding with newly added remote items or financial edits
  const resolvedDiscount =
    activeRole === 'mesero'
      ? remoteOrder.discount
      : localOrder.discount !== remoteOrder.discount
      ? localOrder.discount > 0
        ? localOrder.discount
        : remoteOrder.discount
      : remoteOrder.discount;
  const resolvedTip =
    activeRole === 'mesero'
      ? remoteOrder.tip
      : localOrder.tip !== remoteOrder.tip
      ? localOrder.tip > 0
        ? localOrder.tip
        : remoteOrder.tip
      : remoteOrder.tip;

  if(JSON.stringify(localOrder.appliedMenuOffer??null)!==JSON.stringify(remoteOrder.appliedMenuOffer??null)||!canKeepAppliedMenuOffer(remoteOrder.appliedMenuOffer,mergedItems,resolvedDiscount))return {resolved:remoteOrder,conflictReason:'La promoción cambió o los productos no coinciden. Actualiza la cuenta antes de continuar.'};
  // A confirmed discount fixes the financial basket. Do not merge independent
  // payments across stale versions: both cashiers could have collected the same balance.
  if(remoteOrder.appliedMenuOffer&&remoteDiverged&&localOrder.payments.some(p=>!remoteOrder.payments.some(r=>r.paymentId===p.paymentId)))return {resolved:remoteOrder,conflictReason:'La cuenta promocional cambió antes de sincronizar el cobro. Concilia el pago recibido; no vuelvas a cobrar.'};

  const totals = remoteOrder.appliedMenuOffer?promotionalPaymentTotals(remoteOrder,resolvedTip):calculateOrderTotals({
    items: mergedItems,
    discount: resolvedDiscount,
    taxRate,
    incRate,
    tipAmount: resolvedTip,
  });

  if (
    remoteDiverged &&
    localOrder.status === 'paid' &&
    (paidAmount < totals.total || totals.subtotal !== localOrder.subtotal)
  ) {
    return {
      resolved: {
        ...remoteOrder,
        items: mergedItems,
        payments: mergedPayments,
        paidAmount,
        ...totals,
      },
      conflictReason:
        'El pedido recibió nuevos productos o cambios mientras se cobraba sin conexión. Concilia el saldo pendiente antes de cerrar.',
    };
  }

  const isFullyPaid = paidAmount >= totals.total && totals.total > 0 && localOrder.status === 'paid';
  let nextStatus: OrderStatus = remoteOrder.status;
  if (localOrder.status === 'cancelled' && remoteOrder.payments.length === 0) {
    nextStatus = 'cancelled';
  } else if (isFullyPaid) {
    nextStatus = 'paid';
  } else {
    const lRank = ORDER_STATUS_RANK[localOrder.status] || 0;
    const rRank = ORDER_STATUS_RANK[remoteOrder.status] || 0;
    if (localOrder.status !== 'paid' && localOrder.status !== 'cancelled') {
      nextStatus = lRank >= rRank ? localOrder.status : remoteOrder.status;
    }
  }

  return {
    resolved: {
      ...remoteOrder,
      ...(localOrder.tableId ? { tableId: localOrder.tableId } : {}),
      ...(localOrder.tableName ? { tableName: localOrder.tableName } : {}),
      ...(typeof localOrder.guestCount === 'number'
        ? { guestCount: localOrder.guestCount }
        : {}),
      status: nextStatus,
      items: mergedItems,
      payments: mergedPayments,
      paidAmount,
      ...totals,
      ...(nextStatus === 'paid' || nextStatus === 'cancelled'
        ? { closedAtMs: localOrder.closedAtMs || Date.now() }
        : {}),
      version: Math.max(localOrder.version, remoteOrder.version) + 1,
      updatedAtMs: Date.now(),
    },
    conflictReason: null,
  };
}

/**
 * Merges any items added locally before realizing another device already opened an active order on the same table.
 */
export function mergeDraftItemsIntoRemoteOrder(
  localDraftOrder: OrderRecord,
  remoteOrder: OrderRecord,
  taxRate: number,
  incRate: number
): OrderRecord {
  if (!localDraftOrder.items.length) return remoteOrder;
  if(localDraftOrder.appliedMenuOffer||remoteOrder.appliedMenuOffer)throw new Error('No se pueden unir borradores con una promoción aplicada.');
  const mergedItems = mergeOrderItemsConcurrent(localDraftOrder.items, remoteOrder.items);
  const totals = calculateOrderTotals({
    items: mergedItems,
    discount: remoteOrder.discount,
    taxRate,
    incRate,
    tipAmount: remoteOrder.tip,
  });
  return {
    ...remoteOrder,
    status: localDraftOrder.status === 'pending' && remoteOrder.status === 'open' ? 'pending' : remoteOrder.status,
    items: mergedItems,
    ...totals,
    version: remoteOrder.version + 1,
    updatedAtMs: Date.now(),
  };
}

export const MAX_ORDER_PAYMENT_RECORDS = 20;

export function assertOrderPaymentLimit(payments: OrderPayment[]): void {
  if (payments.length > MAX_ORDER_PAYMENT_RECORDS) {
    const error = new Error(
      `Este pedido alcanzó el límite de ${MAX_ORDER_PAYMENT_RECORDS} registros de pago permitido por Firestore. No se recortó ni se descartó ningún pago.`
    );
    Object.assign(error, { code: 'invalid-argument' });
    throw error;
  }
}

export const MAX_CASH_SESSION_MOVEMENTS = 150;
export const MAX_CASH_SESSION_SALES_METHODS = 20;
export const MAX_CASH_SESSION_AMOUNT_COP = 500_000_000;

function cashSessionLimitError(message: string): Error {
  const error = new Error(message);
  Object.assign(error, { code: 'invalid-argument' });
  return error;
}

function assertCashAmount(
  value: number | undefined,
  field: string,
  allowNegative = false
): void {
  if (value === undefined) return;
  const min = allowNegative ? -MAX_CASH_SESSION_AMOUNT_COP : 0;
  if (!Number.isSafeInteger(value) || value < min || value > MAX_CASH_SESSION_AMOUNT_COP) {
    throw cashSessionLimitError(
      `El valor de ${field} debe ser un número entero entre ${min.toLocaleString('es-CO')} y ${MAX_CASH_SESSION_AMOUNT_COP.toLocaleString('es-CO')} COP. No se guardó el cambio.`
    );
  }
}

export function assertCashSessionLimits(
  session: Pick<CashSession, 'movements' | 'salesByMethod'> &
    Partial<Pick<CashSession, 'initialBase' | 'expectedCash' | 'countedCash' | 'difference' | 'totalSales'>>
): void {
  if ((session.movements || []).length > MAX_CASH_SESSION_MOVEMENTS) {
    throw cashSessionLimitError(
      `Este turno alcanzó el límite de ${MAX_CASH_SESSION_MOVEMENTS} movimientos de caja. No se recortó ni se descartó ningún movimiento.`
    );
  }
  if (Object.keys(session.salesByMethod || {}).length > MAX_CASH_SESSION_SALES_METHODS) {
    throw cashSessionLimitError(
      `Este turno alcanzó el límite de ${MAX_CASH_SESSION_SALES_METHODS} métodos de pago. No se descartó ningún valor.`
    );
  }
  assertCashAmount(session.initialBase, 'la base inicial');
  assertCashAmount(session.expectedCash, 'el efectivo esperado', true);
  assertCashAmount(session.countedCash, 'el efectivo contado');
  assertCashAmount(session.difference, 'la diferencia', true);
  assertCashAmount(session.totalSales, 'las ventas acumuladas');
  for (const movement of session.movements || []) {
    assertCashAmount(movement.amount, 'un movimiento de caja');
  }
  for (const [method, amount] of Object.entries(session.salesByMethod || {})) {
    assertCashAmount(amount, `las ventas del método ${method}`);
  }
}

/**
 * A payment_atomic outbox operation applies only its own payment IDs, and
 * excludes IDs already present in the remote order. The remote order and cash
 * session are committed atomically, so this remains idempotent even after the
 * cash session's bounded appliedPaymentIds history rotates.
 */
export function selectPaymentsForCashSessionSync(
  payments: OrderPayment[],
  operationPaymentIds?: string[],
  alreadyRemotePaymentIds: string[] = []
): OrderPayment[] {
  if (operationPaymentIds === undefined) return payments;
  const operationIds = new Set(operationPaymentIds);
  const remoteIds = new Set(alreadyRemotePaymentIds);
  return payments.filter(
    (payment) => operationIds.has(payment.paymentId) && !remoteIds.has(payment.paymentId)
  );
}

/**
 * Applies order payments idempotently onto an open CashSession using appliedPaymentIds.
 */
export function applyPaymentsToCashSessionIdempotent(
  session: CashSession,
  payments: OrderPayment[],
  cashMethodIds: Set<string>,
  now = Date.now()
): { session: CashSession; appliedCount: number } {
  if (session.status !== 'open' || payments.length === 0) {
    return { session, appliedCount: 0 };
  }

  const appliedSet = new Set(session.appliedPaymentIds || []);
  const freshPayments = payments.filter((p) => p.paymentId && !appliedSet.has(p.paymentId));
  if (freshPayments.length === 0) {
    return { session, appliedCount: 0 };
  }

  const addedTotal = freshPayments.reduce((s, p) => s + roundCOP(p.amount), 0);
  const addedCash = freshPayments
    .filter((p) => cashMethodIds.has(p.methodId))
    .reduce((s, p) => s + roundCOP(p.amount), 0);

  const nextByMethod = { ...(session.salesByMethod || {}) };
  for (const p of freshPayments) {
    const key = p.methodName || p.methodId;
    nextByMethod[key] = roundCOP((nextByMethod[key] || 0) + roundCOP(p.amount));
  }
  if (Object.keys(nextByMethod).length > MAX_CASH_SESSION_SALES_METHODS) {
    throw cashSessionLimitError(
      `Este turno alcanzó el límite de ${MAX_CASH_SESSION_SALES_METHODS} métodos de pago. No se descartó ningún valor.`
    );
  }

  const nextAppliedIds = [
    ...(session.appliedPaymentIds || []),
    ...freshPayments.map((p) => p.paymentId),
  ].slice(-300);

  const updatedSession: CashSession = {
    ...session,
    expectedCash: roundCOP(session.expectedCash + addedCash),
    totalSales: roundCOP(session.totalSales + addedTotal),
    salesByMethod: nextByMethod,
    appliedPaymentIds: nextAppliedIds,
    version: session.version + 1,
    updatedAtMs: now,
  };
  assertCashSessionLimits(updatedSession);
  return { appliedCount: freshPayments.length, session: updatedSession };
}

export function applyMovementToCashSessionIdempotent(
  session: CashSession,
  movement: CashMovement,
  now = Date.now()
): { session: CashSession; applied: boolean } {
  if (session.status !== 'open') {
    return { session, applied: false };
  }
  if ((session.movements || []).some((m) => m.id === movement.id)) {
    return { session, applied: false };
  }
  assertCashSessionLimits(session);
  if ((session.movements || []).length >= MAX_CASH_SESSION_MOVEMENTS) {
    throw cashSessionLimitError(
      `Este turno alcanzó el límite de ${MAX_CASH_SESSION_MOVEMENTS} movimientos de caja. Cierra el turno antes de continuar; no se perdió ningún movimiento.`
    );
  }
  const cleanAmount = Math.max(0, roundCOP(movement.amount));
  const delta = movement.type === 'income' ? cleanAmount : -cleanAmount;
  const updatedSession: CashSession = {
    ...session,
    movements: [...(session.movements || []), { ...movement, amount: cleanAmount }],
    expectedCash: roundCOP(session.expectedCash + delta),
    version: session.version + 1,
    updatedAtMs: now,
  };
  assertCashSessionLimits(updatedSession);
  return { applied: true, session: updatedSession };
}

export interface CashSessionMergeOutcome {
  resolved: CashSession;
  conflictReason: string | null;
}

/**
 * Concurrency-safe CashSession merge:
 * - Closed remote cash session is strictly immutable -> emits conflict (never LWW).
 * - Deduplicates movements by movement.id and preserves remote sales & appliedPaymentIds when diverged.
 */
export function mergeOrValidateCashSession(
  localSession: CashSession,
  remoteSession: CashSession
): CashSessionMergeOutcome {
  if (remoteSession.status === 'closed') {
    return {
      resolved: remoteSession,
      conflictReason:
        'Esta caja ya fue cerrada desde otro dispositivo. Se conservó el cierre remoto inmutable.',
    };
  }

  const remoteMovIds = new Set((remoteSession.movements || []).map((m) => m.id));
  const extraLocalMovements = (localSession.movements || []).filter((m) => !remoteMovIds.has(m.id));
  const extraMovDelta = extraLocalMovements.reduce(
    (sum, m) => sum + (m.type === 'income' ? roundCOP(m.amount) : -roundCOP(m.amount)),
    0
  );

  // Never truncate the audit trail. If concurrent changes exceed Firestore's
  // bounded array, retain the remote snapshot and surface a manual conflict.
  const mergedMovements = [...(remoteSession.movements || []), ...extraLocalMovements];
  if (mergedMovements.length > MAX_CASH_SESSION_MOVEMENTS) {
    return {
      resolved: remoteSession,
      conflictReason: `Los movimientos concurrentes superan el límite de ${MAX_CASH_SESSION_MOVEMENTS}. Se conservó el historial remoto y no se descartaron movimientos locales.`,
    };
  }
  // Payment totals, method splits and payment IDs are authoritative only
  // when committed by the payment_atomic order transaction. A generic cash
  // movement/close outbox payload may contain offline payment state; merging
  // it here would make the later payment_atomic operation count the same sale
  // twice. Manual movement deltas are merged independently above.
  const remoteAppliedSet = new Set(remoteSession.appliedPaymentIds || []);
  const localOnlyApplied = (localSession.appliedPaymentIds || []).filter(
    (id) => !remoteAppliedSet.has(id)
  );
  const mergedAppliedIds = [...remoteAppliedSet].slice(-300);

  const mergedExpectedCash = roundCOP(remoteSession.expectedCash + extraMovDelta);
  const mergedTotalSales = roundCOP(remoteSession.totalSales);
  const mergedSalesByMethod: Record<string, number> = { ...(remoteSession.salesByMethod || {}) };
  if (Object.keys(mergedSalesByMethod).length > MAX_CASH_SESSION_SALES_METHODS) {
    return {
      resolved: remoteSession,
      conflictReason: `Los métodos de pago concurrentes superan el límite de ${MAX_CASH_SESSION_SALES_METHODS}. Se conservó el resumen remoto sin descartar valores locales.`,
    };
  }

  const isClosing = localSession.status === 'closed';
  const normalizeSalesByMethod = (values?: Record<string, number>) =>
    JSON.stringify(
      Object.entries(values || {})
        .map(([method, amount]) => [method, roundCOP(amount)] as const)
        .sort(([a], [b]) => a.localeCompare(b))
    );
  if (
    isClosing &&
    (roundCOP(remoteSession.totalSales) !== roundCOP(localSession.totalSales) ||
      mergedExpectedCash !== roundCOP(localSession.expectedCash) ||
      normalizeSalesByMethod(remoteSession.salesByMethod) !== normalizeSalesByMethod(localSession.salesByMethod) ||
      localOnlyApplied.length > 0)
  ) {
    return {
      resolved: {
        ...remoteSession,
        movements: mergedMovements,
        expectedCash: mergedExpectedCash,
        totalSales: mergedTotalSales,
        salesByMethod: mergedSalesByMethod,
        appliedPaymentIds: mergedAppliedIds,
      },
      conflictReason:
        'Hay ventas, pagos pendientes de sincronización o movimientos de caja que no coinciden con el estado del servidor. Sincroniza los cobros y verifica el efectivo esperado antes de cerrar.',
    };
  }

  return {
    resolved: {
      ...remoteSession,
      status: isClosing ? 'closed' : 'open',
      movements: mergedMovements,
      expectedCash: mergedExpectedCash,
      totalSales: mergedTotalSales,
      salesByMethod: mergedSalesByMethod,
      appliedPaymentIds: mergedAppliedIds,
      ...(isClosing
        ? {
            countedCash: localSession.countedCash,
            difference: roundCOP((localSession.countedCash ?? 0) - mergedExpectedCash),
            closedBy: localSession.closedBy,
            closedByName: localSession.closedByName,
            closedAtMs: localSession.closedAtMs || Date.now(),
          }
        : {}),
      version: Math.max(localSession.version, remoteSession.version) + 1,
      updatedAtMs: Date.now(),
    },
    conflictReason: null,
  };
}
