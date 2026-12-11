import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAdvancedRestaurantAnalytics,
  resolveBogotaPeriodRange,
} from '../src/utils/advancedAnalytics.ts';
import {
  answerQuickQuery,
  generateSmartAssistantReport,
  QUICK_QUERY_OPTIONS,
} from '../src/utils/smartAssistantEngine.ts';
import type {
  CategoryDefinition,
  MenuProduct,
  OrderItem,
  OrderRecord,
  TableNode,
} from '../src/types/models.ts';

function makeItem(
  productId: string,
  productName: string,
  unitPrice: number,
  quantity = 1
): OrderItem {
  return {
    itemId: `it_${productId}_${Math.random().toString(36).slice(2, 7)}`,
    productId,
    productName,
    unitPrice,
    quantity,
    variantPrice: 0,
    addons: [],
    batchNumber: 1,
    kitchenStatus: 'delivered',
  };
}

function makePaidOrder(opts: {
  id: string;
  tsMs: number;
  items: OrderItem[];
  discount?: number;
  waiterId?: string;
  waiterName?: string;
  tableId?: string;
  tableName?: string;
}): OrderRecord {
  const subtotal = opts.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
  const discount = opts.discount ?? 0;
  const total = Math.max(0, subtotal - discount);
  return {
    id: opts.id,
    restaurantId: 'rest_1',
    orderNumber: 200,
    orderType: 'dine_in',
    tableId: opts.tableId ?? 't_1',
    tableName: opts.tableName ?? 'Mesa 1',
    status: 'paid',
    items: opts.items,
    subtotal,
    discount,
    tax: 0,
    ivaTax: 0,
    incTax: 0,
    tip: 0,
    total,
    paidAmount: total,
    payments: [
      {
        paymentId: `pay_${opts.id}`,
        methodId: 'cash',
        methodName: 'Efectivo',
        amount: total,
        receivedAmount: total,
        changeAmount: 0,
        tipAmount: 0,
        paidAtMs: opts.tsMs + 15 * 60_000,
        cashierId: 'c_1',
        cashierName: 'Caja',
      },
    ],
    waiterId: opts.waiterId ?? 'w_1',
    waiterName: opts.waiterName ?? 'Laura',
    openedAtMs: opts.tsMs,
    closedAtMs: opts.tsMs + 20 * 60_000,
    version: 1,
    updatedAtMs: opts.tsMs + 20 * 60_000,
  };
}

const CATEGORIES: CategoryDefinition[] = [
  { id: 'c1', name: 'Principales' },
  { id: 'c2', name: 'Bebidas' },
];

const PRODUCTS: MenuProduct[] = [
  {
    id: 'p1',
    restaurantId: 'rest_1',
    name: 'Ajiaco Santafereño',
    categoryId: 'c1',
    price: 32000,
    available: true,
    favorite: true,
    variants: [],
    addons: [],
    deleted: false,
    version: 1,
    updatedAtMs: 1,
  },
  {
    id: 'p2',
    restaurantId: 'rest_1',
    name: 'Jugo de Mora',
    categoryId: 'c2',
    price: 8000,
    available: true,
    favorite: false,
    variants: [],
    addons: [],
    deleted: false,
    version: 1,
    updatedAtMs: 1,
  },
  {
    id: 'p3',
    restaurantId: 'rest_1',
    name: 'Sobrebarriga',
    categoryId: 'c1',
    price: 36000,
    available: true,
    favorite: false,
    variants: [],
    addons: [],
    deleted: false,
    version: 1,
    updatedAtMs: 1,
  },
  {
    id: 'p4',
    restaurantId: 'rest_1',
    name: 'Postre de Natas',
    categoryId: 'c1',
    price: 12000,
    available: true,
    favorite: false,
    variants: [],
    addons: [],
    deleted: false,
    version: 1,
    updatedAtMs: 1,
  },
  {
    id: 'p_cold',
    restaurantId: 'rest_1',
    name: 'Sopa Fría Sin Salida',
    categoryId: 'c1',
    price: 18000,
    available: true,
    favorite: false,
    variants: [],
    addons: [],
    deleted: false,
    version: 1,
    updatedAtMs: 1,
  },
];

const TABLES: TableNode[] = [
  {
    id: 't_1',
    restaurantId: 'rest_1',
    zoneId: 'z1',
    name: 'Mesa 1',
    kind: 'table',
    shape: 'square',
    x: 50,
    y: 50,
    width: 80,
    height: 80,
    rotation: 0,
    capacity: 4,
    status: 'available',
    deleted: false,
    version: 1,
    updatedAtMs: 1,
  },
];

test('Smart Assistant respects minimum sample thresholds before firing drop alerts', () => {
  const nowMs = Date.parse('2026-12-10T19:00:00-05:00');
  const range = resolveBogotaPeriodRange('today', undefined, undefined, nowMs);

  // Only 2 baseline orders yesterday -> drop alert MUST NOT fire despite 50% drop
  const prevSmall = [
    makePaidOrder({
      id: 'prev_1',
      tsMs: Date.parse('2026-12-09T12:00:00-05:00'),
      items: [makeItem('p1', 'Ajiaco Santafereño', 32000, 2)],
    }),
    makePaidOrder({
      id: 'prev_2',
      tsMs: Date.parse('2026-12-09T13:00:00-05:00'),
      items: [makeItem('p1', 'Ajiaco Santafereño', 32000, 2)],
    }),
  ];
  const curSmall = [
    makePaidOrder({
      id: 'cur_1',
      tsMs: Date.parse('2026-12-10T12:00:00-05:00'),
      items: [makeItem('p1', 'Ajiaco Santafereño', 32000, 1)],
    }),
  ];

  const analytics = computeAdvancedRestaurantAnalytics({
    restaurantId: 'rest_1',
    restaurantName: 'Casa Colombia',
    orders: [...prevSmall, ...curSmall],
    products: PRODUCTS,
    categories: CATEGORIES,
    tables: TABLES,
    cashSessions: [],
    range,
    nowMs,
  });

  const report = generateSmartAssistantReport(analytics);
  assert.equal(report.alerts.some((a) => a.id === 'alert_sales_drop'), false);
  assert.equal(report.hasSufficientData, false);
});

test('Smart Assistant fires thresholded alerts, combo recommendations, and answers all 7 quick queries offline', () => {
  const nowMs = Date.parse('2026-12-10T21:00:00-05:00');
  const range = resolveBogotaPeriodRange('today', undefined, undefined, nowMs);

  // Yesterday: 6 high-ticket orders (384,000 total, 64,000 avg)
  const prevOrders: OrderRecord[] = Array.from({ length: 6 }, (_, idx) =>
    makePaidOrder({
      id: `py_${idx}`,
      tsMs: Date.parse(`2026-12-09T1${2 + (idx % 4)}:00:00-05:00`),
      items: [makeItem('p1', 'Ajiaco Santafereño', 32000, 2)],
    })
  );

  // Today: 10 orders with smaller net sales (high discount, co-occurrence p1+p2, 2 cancelled)
  const curOrders: OrderRecord[] = Array.from({ length: 10 }, (_, idx) =>
    makePaidOrder({
      id: `tc_${idx}`,
      tsMs: Date.parse(`2026-12-10T${String(12 + (idx % 6)).padStart(2, '0')}:15:00-05:00`),
      items:
        idx < 6
          ? [
              makeItem('p1', 'Ajiaco Santafereño', 32000, 1),
              makeItem('p2', 'Jugo de Mora', 8000, 1),
            ]
          : idx < 8
          ? [makeItem('p3', 'Sobrebarriga', 36000, 1)]
          : [makeItem('p4', 'Postre de Natas', 12000, 1)],
      discount: idx < 6 ? 10000 : 0, // >15% overall discount
    })
  );

  // Add 3 cancelled orders (>= 15% cancellation rate)
  const cancelledOrders: OrderRecord[] = Array.from({ length: 3 }, (_, idx) => ({
    ...makePaidOrder({
      id: `can_${idx}`,
      tsMs: Date.parse('2026-12-10T14:00:00-05:00'),
      items: [makeItem('p1', 'Ajiaco Santafereño', 32000, 1)],
    }),
    status: 'cancelled',
    paidAmount: 0,
    payments: [],
  }));

  const analytics = computeAdvancedRestaurantAnalytics({
    restaurantId: 'rest_1',
    restaurantName: 'Casa Colombia',
    orders: [...prevOrders, ...curOrders, ...cancelledOrders],
    products: PRODUCTS,
    categories: CATEGORIES,
    tables: TABLES,
    cashSessions: [],
    range,
    nowMs,
    expenseInput: {
      expensesCop: 90000,
      costOfGoodsSoldCop: 80000,
      verifiedFullHistory: true,
    },
  });

  const report = generateSmartAssistantReport(analytics);
  const uncertain=computeAdvancedRestaurantAnalytics({restaurantId:'rest_1',restaurantName:'QA',orders:[...prevOrders,...curOrders,...cancelledOrders],products:PRODUCTS,categories:CATEGORIES,tables:TABLES,cashSessions:[],range,nowMs,isCloudLinked:true,historyLoadedForRange:true});
  const uncertainReport=generateSmartAssistantReport(uncertain);
  assert.ok(!uncertainReport.alerts.some(a=>['alert_sales_drop','alert_ticket_drop','alert_zero_rotation'].includes(a.id)));
  const alertIds = new Set(report.alerts.map((a) => a.id));

  assert.ok(alertIds.has('alert_sales_drop'));
  assert.ok(alertIds.has('alert_ticket_drop'));
  assert.ok(alertIds.has('alert_zero_rotation'));
  assert.ok(alertIds.has('alert_cancellations'));
  assert.ok(alertIds.has('alert_concentration'));
  assert.ok(alertIds.has('alert_high_discounts'));

  const recIds = new Set(report.recommendations.map((r) => r.id));
  assert.ok(recIds.has('rec_peak_hours'));
  assert.ok(recIds.has('rec_star_products'));
  assert.ok(recIds.has('rec_combo_cooccurrence'));
  assert.ok(recIds.has('rec_low_rotation'));
  assert.ok(recIds.has('rec_operating_profit'));

  for (const rec of report.recommendations) {
    assert.ok(rec.title.length > 0);
    assert.ok(rec.finding.length > 0);
    assert.ok(rec.supportingData.length > 0);
    assert.ok(rec.suggestedAction.length > 0);
    assert.ok(rec.limitations.length > 0);
  }

  assert.equal(QUICK_QUERY_OPTIONS.length, 7);
  for (const opt of QUICK_QUERY_OPTIONS) {
    const ans = answerQuickQuery(opt.id, analytics, report);
    assert.equal(ans.id, opt.id);
    assert.ok(ans.headline.length > 0);
    assert.ok(ans.paragraphs.length >= 1);
    assert.ok(ans.limitations.length >= 1);
  }
});
