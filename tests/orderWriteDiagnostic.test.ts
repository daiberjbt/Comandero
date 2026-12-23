import test from 'node:test';
import assert from 'node:assert/strict';
import type { OrderRecord } from '../src/types/models';
import { describeOrderWriteDiagnostic } from '../src/utils/orderWriteDiagnostic';

const nextOrder: OrderRecord = {
  id: 'ord_test',
  restaurantId: 'rest_test',
  orderNumber: 7,
  orderType: 'dine_in',
  status: 'paid',
  items: [],
  subtotal: 10000,
  discount: 0,
  tax: 0,
  tip: 0,
  total: 10000,
  paidAmount: 10000,
  payments: [{ paymentId: 'private-payment-id', amount: 10000, methodId: 'cash', methodName: 'Efectivo', receivedAmount: 10000, changeAmount: 0, tipAmount: 0, paidAtMs: 1, cashierId: 'user_test', cashierName: 'Cajero' }],
  waiterId: 'user_test',
  waiterName: 'Mesero',
  openedAtMs: 1,
  version: 3,
  updatedAtMs: 2,
};

test('order write diagnostic captures role, state, changed field names and write targets without values', () => {
  const result = describeOrderWriteDiagnostic(
    'cajero',
    { status: 'pending', version: 2, discount: 0, paidAmount: 0, payments: [] },
    nextOrder,
    { status: 'paid', paidAmount: 10000, payments: nextOrder.payments, updatedAt: { serverTimestamp: true } },
    ['order', 'cashSession', 'table'],
    ['order:status,paidAmount,payments', 'cashSession:totalSales,appliedPaymentIds', 'table:status,currentOrderId']
  );

  assert.match(result, /role=cajero/);
  assert.match(result, /status=pending>paid/);
  assert.match(result, /version=2>3/);
  assert.match(result, /orderFields=status,paidAmount,payments/);
  assert.match(result, /targets=order\+cashSession\+table/);
  assert.doesNotMatch(result, /private-payment-id|10000|user_test/);
});

test('order write diagnostic identifies missing remote order and promotional metadata', () => {
  const result = describeOrderWriteDiagnostic(
    'admin',
    undefined,
    { ...nextOrder, appliedMenuOffer: { id: 'promo-secret' } as unknown as OrderRecord['appliedMenuOffer'] },
    { status: 'paid', updatedAt: {} },
    ['order'],
    ['order:status']
  );

  assert.match(result, /remote=missing/);
  assert.match(result, /promo=0\/1/);
  assert.doesNotMatch(result, /promo-secret/);
});
