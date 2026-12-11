import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  canAccessProAnalytics,
  computeAdvancedRestaurantAnalytics,
  getBogotaDateParts,
  resolveBogotaPeriodRange,
  resolvePreviousEquivalentPeriod,
} from '../src/utils/advancedAnalytics.ts';
import {
  buildAdvancedAnalyticsCsvContent,
  buildAdvancedAnalyticsPdfDoc,
} from '../src/utils/advancedReportExport.ts';
import { buildDefaultFreeEntitlementState } from '../src/utils/licenseCrypto.ts';
import type {
  CashSession,
  CategoryDefinition,
  EffectiveEntitlementState,
  MenuProduct,
  OrderItem,
  OrderRecord,
  TableNode,
} from '../src/types/models.ts';

function proEntitlement(overrides: Partial<EffectiveEntitlementState> = {}): EffectiveEntitlementState {
  return {
    ...buildDefaultFreeEntitlementState(),
    verified: true,
    planTier: 'pro',
    adFreeActive: true,
    proConfigured: true,
    proSyncActive: true,
    proExpiresAtMs: Date.UTC(2027, 0, 1),
    daysRemaining: 20,
    maxDevices: 5,
    ...overrides,
  };
}

function makeItem(partial: Partial<OrderItem> & { productId: string; productName: string; unitPrice: number }): OrderItem {
  return {
    itemId: `item_${partial.productId}_${Math.random().toString(36).slice(2, 7)}`,
    quantity: 1,
    variantPrice: 0,
    addons: [],
    batchNumber: 1,
    kitchenStatus: 'delivered',
    ...partial,
  };
}

function makeOrder(partial: Partial<OrderRecord> & { id: string }): OrderRecord {
  const openedAtMs = partial.openedAtMs ?? Date.parse('2026-12-10T12:00:00.000-05:00');
  const closedAtMs = partial.closedAtMs ?? openedAtMs + 25 * 60 * 1000;
  return {
    restaurantId: 'rest_1',
    orderNumber: 101,
    orderType: 'dine_in',
    tableId: 't_1',
    tableName: 'Mesa 1',
    status: 'paid',
    items: [
      makeItem({ productId: 'p_1', productName: 'Bandeja Paisa', unitPrice: 35000, quantity: 1 }),
    ],
    subtotal: 35000,
    discount: 0,
    ivaTax: 0,
    incTax: 2800,
    tax: 2800,
    tip: 3500,
    total: 41300,
    paidAmount: 41300,
    payments: [
      {
        paymentId: 'pay_1',
        methodId: 'cash',
        methodName: 'Efectivo',
        amount: 41300,
        receivedAmount: 41300,
        changeAmount: 0,
        tipAmount: 3500,
        paidAtMs: closedAtMs,
        cashierId: 'u_1',
        cashierName: 'Ana',
      },
    ],
    waiterId: 'w_1',
    waiterName: 'Carlos',
    openedAtMs,
    closedAtMs,
    version: 1,
    updatedAtMs: closedAtMs,
    ...partial,
  };
}

const CATEGORIES: CategoryDefinition[] = [
  { id: 'c_main', name: 'Platos fuertes' },
  { id: 'c_drink', name: 'Bebidas' },
];

const PRODUCTS: MenuProduct[] = [
  {
    id: 'p_1',
    restaurantId: 'rest_1',
    name: 'Bandeja Paisa',
    categoryId: 'c_main',
    price: 35000,
    available: true,
    favorite: true,
    variants: [],
    addons: [],
    deleted: false,
    version: 1,
    updatedAtMs: 1,
  },
  {
    id: 'p_2',
    restaurantId: 'rest_1',
    name: 'Limonada Natural',
    categoryId: 'c_drink',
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
    id: 'p_3',
    restaurantId: 'rest_1',
    name: 'Cazuela de Mariscos',
    categoryId: 'c_main',
    price: 42000,
    available: true,
    favorite: false,
    variants: [],
    addons: [],
    deleted: false,
    version: 1,
    updatedAtMs: 1,
  },
  {
    id: 'p_deleted',
    restaurantId: 'rest_1',
    name: 'Plato Archivado',
    categoryId: 'c_main',
    price: 15000,
    available: true,
    favorite: false,
    variants: [],
    addons: [],
    deleted: true,
    version: 1,
    updatedAtMs: 1,
  },
];

const TABLES: TableNode[] = [
  {
    id: 't_1',
    restaurantId: 'rest_1',
    zoneId: 'z_1',
    name: 'Mesa 1',
    kind: 'table',
    shape: 'square',
    x: 100,
    y: 100,
    width: 80,
    height: 80,
    rotation: 0,
    capacity: 4,
    status: 'available',
    deleted: false,
    version: 1,
    updatedAtMs: 1,
  },
  {
    id: 't_2',
    restaurantId: 'rest_1',
    zoneId: 'z_1',
    name: 'Mesa 2',
    kind: 'table',
    shape: 'square',
    x: 200,
    y: 100,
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

test('Access control: only admin with valid non-expired offline/online Pro is allowed', () => {
  const now = Date.UTC(2026, 11, 10, 15, 0, 0);
  const validPro = proEntitlement({ proExpiresAtMs: now + 86_400_000 });

  assert.equal(canAccessProAnalytics('admin', validPro, now).allowed, true);
  assert.equal(canAccessProAnalytics('admin', proEntitlement({proExpiresAtMs:null}), now).allowed, false);
  assert.equal(canAccessProAnalytics('admin', proEntitlement({proExpiresAtMs:now-1,inGracePeriod:true}), now).allowed, false);
  assert.equal(canAccessProAnalytics('admin', proEntitlement({proExpiresAtMs:now}), now).allowed, false);
  assert.equal(canAccessProAnalytics('cajero', validPro, now).allowed, false);
  assert.equal(canAccessProAnalytics('mesero', validPro, now).allowed, false);
  assert.equal(canAccessProAnalytics('cocina', validPro, now).allowed, false);

  assert.equal(canAccessProAnalytics('admin', buildDefaultFreeEntitlementState(), now).allowed, false);
  assert.equal(canAccessProAnalytics('admin', proEntitlement({ proExpired: true }), now).allowed, false);
  assert.equal(canAccessProAnalytics('admin', proEntitlement({ clockTampered: true }), now).allowed, false);
  assert.equal(canAccessProAnalytics('admin', proEntitlement({ offlineExpired: true }), now).allowed, false);
});

test('Hooks discipline: AdvancedReportsView and SmartAssistantView call all hooks before early returns', () => {
  for (const file of ['src/components/AdvancedReportsView.tsx', 'src/components/SmartAssistantView.tsx']) {
    const src = fs.readFileSync(file, 'utf8');
    const guardIdx = src.lastIndexOf('if (!access.allowed');
    assert.ok(guardIdx > 0, `Guard missing in ${file}`);
    const afterGuard = src.slice(guardIdx);
    assert.doesNotMatch(
      afterGuard,
      /\buse(?:State|Effect|Memo|Callback|Ref|Context|DeferredValue|LayoutEffect|Reducer)\s*(?:<[^>]+>)?\s*\(/
    );
  }
  const advSrc = fs.readFileSync('src/components/AdvancedReportsView.tsx', 'utf8');
  assert.match(advSrc, /financial:\s*false[\s\S]*products:\s*false[\s\S]*schedule:\s*false[\s\S]*service:\s*false[\s\S]*promotions:\s*false/);
  const chatSrc = fs.readFileSync('src/components/SmartAssistantView.tsx', 'utf8');
  assert.match(chatSrc, /!hasConversationStarted/);
});

test('Timezone America/Bogota: late night Colombia timestamp maps to Bogota date and hour, not UTC next day', () => {
  // 2026-12-10 23:30 COT == 2026-12-11 04:30 UTC
  const lateNightMs = Date.parse('2026-12-10T23:30:00.000-05:00');
  const parts = getBogotaDateParts(lateNightMs);
  assert.equal(parts.dateStr, '2026-12-10');
  assert.equal(parts.hour, 23);

  const rangeToday = resolveBogotaPeriodRange('today', undefined, undefined, Date.parse('2026-12-10T10:00:00-05:00'));
  assert.equal(rangeToday.startDate, '2026-12-10');
  assert.equal(rangeToday.endDate, '2026-12-10');
  assert.ok(lateNightMs > rangeToday.endMs);
  assert.equal(rangeToday.endMs, Date.parse('2026-12-10T10:00:00-05:00'));

  const prev = resolvePreviousEquivalentPeriod(rangeToday);
  assert.equal(prev.startDate, '2026-12-09');
  assert.equal(prev.endDate, '2026-12-09');
  assert.equal(prev.endMs, Date.parse('2026-12-09T10:00:00-05:00'));

  const prevMonth = resolveBogotaPeriodRange('previous_month', undefined, undefined, Date.parse('2026-12-10T10:00:00-05:00'));
  assert.equal(prevMonth.startDate, '2026-11-01');
  assert.equal(prevMonth.endDate, '2026-11-30');
  const twoMonthsAgo = resolvePreviousEquivalentPeriod(prevMonth);
  assert.equal(twoMonthsAgo.startDate, '2026-10-01');
  assert.equal(twoMonthsAgo.endDate, '2026-10-31');

  // Inverted or malformed custom range does not throw and normalizes safely
  const inverted = resolveBogotaPeriodRange('custom', '2026-12-15', '2026-12-10', Date.parse('2026-12-10T10:00:00-05:00'));
  assert.equal(inverted.startDate, '2026-12-10');
  assert.equal(inverted.endDate, '2026-12-10');
  assert.equal(inverted.rangeNormalized, true);
});

test('Core analytics: deduplication, restaurant isolation, cancelled/partial orders, taxes & tips separation', () => {
  const nowMs = Date.parse('2026-12-10T18:00:00-05:00');
  const range = resolveBogotaPeriodRange('today', undefined, undefined, nowMs);

  const paid1 = makeOrder({
    id: 'o_1',
    openedAtMs: Date.parse('2026-12-10T12:00:00-05:00'),
    closedAtMs: Date.parse('2026-12-10T12:30:00-05:00'),
    items: [
      makeItem({ productId: 'p_1', productName: 'Bandeja Paisa', unitPrice: 35000, quantity: 1 }),
      makeItem({ productId: 'p_2', productName: 'Limonada Natural', unitPrice: 8000, quantity: 1, kitchenStatus: 'cancelled' }),
    ],
    subtotal: 35000,
    discount: 5000,
    ivaTax: 0,
    incTax: 2400,
    tax: 2400,
    tip: 3000,
    total: 35400, // net = 35400 - 2400 - 3000 = 30000
    paidAmount: 35400,
    version: 1,
  });

  // Duplicate ID with higher version should replace, never double count
  const paid1Dup = { ...paid1, version: 2 };

  // Order from another restaurant must be strictly ignored
  const otherRest = makeOrder({
    id: 'o_other',
    restaurantId: 'rest_2',
    subtotal: 999000,
    total: 999000,
    tax: 0,
    tip: 0,
  });

  // Cancelled order should count as cancelled, zero sales
  const cancelled = makeOrder({
    id: 'o_cancel',
    status: 'cancelled',
    subtotal: 50000,
    total: 50000,
    tax: 0,
    tip: 0,
    paidAmount: 0,
  });

  // Open order with partial payment must NOT be summed into paid sales
  const partialOpen = makeOrder({
    id: 'o_partial',
    status: 'delivered',
    subtotal: 40000,
    total: 40000,
    tax: 0,
    tip: 0,
    paidAmount: 15000,
  });

  // Previous day order for period comparison
  const yesterdayPaid = makeOrder({
    id: 'o_prev',
    items:[makeItem({productId:'p_1',productName:'Bandeja Paisa',unitPrice:20000})],
    openedAtMs: Date.parse('2026-12-09T13:00:00-05:00'),
    closedAtMs: Date.parse('2026-12-09T13:20:00-05:00'),
    subtotal: 20000,
    discount: 0,
    ivaTax: 0,
    incTax: 0,
    tax: 0,
    tip: 0,
    total: 20000,
    paidAmount: 20000,
  });

  const cashSessions: CashSession[] = [
    {
      id: 'cs_1',
      restaurantId: 'rest_1',
      status: 'open',
      openedBy: 'u_1',
      openedByName: 'Ana',
      openedAtMs: Date.parse('2026-12-10T08:00:00-05:00'),
      initialBase: 100000,
      movements: [
        {
          id: 'm_1',
          type: 'expense',
          amount: 12000,
          reason: 'Hielo',
          createdBy: 'u_1',
          createdAtMs: Date.parse('2026-12-10T11:00:00-05:00'),
        },
      ],
      expectedCash: 123400,
      totalSales: 35400,
      version: 1,
      updatedAtMs: nowMs,
    },
  ];

  const report = computeAdvancedRestaurantAnalytics({
    restaurantId: 'rest_1',
    restaurantName: 'Mi Fonda',
    orders: [paid1, paid1Dup, otherRest, cancelled, partialOpen, yesterdayPaid],
    products: PRODUCTS,
    categories: CATEGORIES,
    tables: TABLES,
    cashSessions,
    range,
    nowMs,
  });

  assert.equal(report.dataCompleteness.duplicateOrdersIgnoredCount, 1);
  assert.equal(report.executive.paidOrdersCount, 1);
  assert.equal(report.executive.grossSalesCop, 35000);
  assert.equal(report.executive.discountsCop, 5000);
  assert.equal(report.executive.taxesCop, 2400);
  assert.equal(report.executive.tipsCop, 3000);
  assert.equal(report.executive.totalBilledCop, 35400);
  assert.equal(report.executive.netSalesCop, 30000);
  assert.equal(report.executive.cancelledOrdersCount, 1);
  assert.equal(report.executive.cancelledItemsCount, 1);
  assert.equal(report.executive.partialOrdersCount, 1);
  assert.equal(report.executive.partialPaidAmountCop, 15000);
  assert.equal(report.executive.cashSeparation.cashOutflowsCop, 12000);
  assert.equal(report.executive.expensesContext.available, false);

  // Comparison vs yesterday (20,000 -> 30,000 = +50%)
  assert.equal(report.executive.comparison.hasPreviousData, true);
  assert.equal(report.executive.comparison.netSales.deltaCop, 10000);
  assert.equal(report.executive.comparison.netSales.deltaPct, 50);

  // Zero-rotation excludes deleted product p_deleted, includes active unsold p_2 and p_3
  const zeroIds = report.products.zeroRotationAvailable.map((z) => z.productId);
  assert.deepEqual(zeroIds, ['p_3', 'p_2']);
  assert.equal(report.products.hasUnitCostData, false);
});

test('Products ABC, promotions, partial history warning, and zero-division guards', () => {
  const nowMs = Date.parse('2026-12-10T20:00:00-05:00');
  const range = resolveBogotaPeriodRange('last_30_days', undefined, undefined, nowMs);

  const promoOrder = makeOrder({
    id: 'op_1',
    openedAtMs: Date.parse('2026-12-10T14:00:00-05:00'),
    closedAtMs: Date.parse('2026-12-10T14:40:00-05:00'),
    items: [
      makeItem({ productId: 'p_1', productName: 'Bandeja Paisa', unitPrice: 35000, quantity: 2 }),
      makeItem({ productId: 'p_2', productName: 'Limonada Natural', unitPrice: 8000, quantity: 2 }),
    ],
    subtotal: 86000,
    discount: 10000,
    appliedMenuOffer: {
      offerId: 'off_1',
      offerRevision: 1,
      name: 'Combo Pareja',
      discountCop: 10000,
      appliedAtMs: Date.parse('2026-12-10T14:35:00-05:00'),
      basketKey: 'k1',
    },
    tax: 0,
    ivaTax: 0,
    incTax: 0,
    tip: 0,
    total: 76000,
    paidAmount: 76000,
  });

  const normalOrder = makeOrder({
    id: 'op_2',
    openedAtMs: Date.parse('2026-12-10T15:00:00-05:00'),
    closedAtMs: Date.parse('2026-12-10T15:20:00-05:00'),
    items: [
      makeItem({ productId: 'p_3', productName: 'Cazuela de Mariscos', unitPrice: 42000, quantity: 1 }),
    ],
    subtotal: 42000,
    discount: 0,
    tax: 0,
    ivaTax: 0,
    incTax: 0,
    tip: 0,
    total: 42000,
    paidAmount: 42000,
  });

  // Malformed order with NaN timestamp should be ignored cleanly
  const malformed = makeOrder({
    id: 'op_bad',
    openedAtMs: Number.NaN,
    closedAtMs: Number.NaN,
  });

  const analytics = computeAdvancedRestaurantAnalytics({
    restaurantId: 'rest_1',
    restaurantName: 'Mi Fonda',
    orders: [promoOrder, normalOrder, malformed],
    products: PRODUCTS,
    categories: CATEGORIES,
    tables: TABLES,
    cashSessions: [],
    range,
    nowMs,
    isCloudLinked: true,
    historyLoadedForRange: false,
  });

  assert.equal(analytics.dataCompleteness.malformedOrdersIgnoredCount, 1);
  assert.equal(analytics.dataCompleteness.isPotentiallyIncompleteHistory, true);
  assert.ok(analytics.dataCompleteness.warnings.some((w) => w.includes('Traer historial guardado')));

  // No prior period data -> deltaPct must be null, never NaN or Infinity
  assert.equal(analytics.executive.comparison.netSales.deltaPct, null);
  assert.equal(analytics.promotions.promoOrdersCount, 1);
  assert.equal(analytics.promotions.nonPromoOrdersCount, 1);
  assert.equal(analytics.promotions.avgTicketWithPromoNetCop, 76000);
  assert.equal(analytics.promotions.avgTicketWithoutPromoNetCop, 42000);
  assert.match(analytics.promotions.disclaimer, /causalidad/i);

  // Insufficient service data (< 3 paid orders)
  assert.equal(analytics.service.sufficientData, false);

  // ABC ranking checks
  assert.equal(analytics.products.abcReliable, true);
  assert.equal(analytics.products.allSold[0].productId, 'p_1');
  assert.equal(analytics.products.allSold[0].abcClass, 'A');
});

test('Safe CSV and PDF export sanitize formulas and include restaurant metadata', () => {
  const nowMs = Date.parse('2026-12-10T18:00:00-05:00');
  const range = resolveBogotaPeriodRange('today', undefined, undefined, nowMs);

  const evilOrder = makeOrder({
    id: 'o_evil',
    waiterName: '+SUM(1,2)',
    items: [
      makeItem({ productId: 'p_evil', productName: '=CMD("calc")', unitPrice: 20000, quantity: 1 }),
    ],
    subtotal: 20000,
    tax: 0,
    ivaTax: 0,
    incTax: 0,
    tip: 0,
    total: 20000,
    paidAmount: 20000,
  });

  const analytics = computeAdvancedRestaurantAnalytics({
    restaurantId: 'rest_1',
    restaurantName: '=MALICIOUS_NAME',
    orders: [evilOrder],
    products: [],
    categories: [],
    tables: [],
    cashSessions: [],
    range,
    nowMs,
  });

  const csv = buildAdvancedAnalyticsCsvContent(analytics, undefined, {
    name: '=MALICIOUS_NAME',
    nit: '900123456-1',
  });

  assert.ok(csv.includes('"\'=MALICIOUS_NAME"'));
  assert.ok(csv.includes('"\'=CMD(""calc"")"'));
  assert.ok(csv.includes('"\'+SUM(1,2)"'));
  assert.ok(csv.includes('Sin validez fiscal'));

  const pdfDoc = buildAdvancedAnalyticsPdfDoc(analytics, undefined, {
    name: 'Restaurante La Prueba',
    nit: '900123456-1',
  });
  assert.ok(pdfDoc.getNumberOfPages() >= 1);
});


test('Cloud history remains potentially incomplete after the last openedAt page; invalid sales are not invented',()=>{
 const nowMs=Date.parse('2026-12-10T18:00:00-05:00');
 const range=resolveBogotaPeriodRange('today',undefined,undefined,nowMs);
 const valid=makeOrder({id:'valid'});
 const underpaid=makeOrder({id:'underpaid',paidAmount:1});
 const bad=makeOrder({id:'bad',total:NaN});
 const report=computeAdvancedRestaurantAnalytics({restaurantId:'rest_1',restaurantName:'QA',orders:[valid,underpaid,bad],products:PRODUCTS,categories:CATEGORIES,tables:TABLES,cashSessions:[],range,nowMs,isCloudLinked:true,historyLoadedForRange:true});
 assert.equal(report.executive.paidOrdersCount,1);
 assert.equal(report.executive.totalBilledCop,valid.total);
 assert.equal(report.dataCompleteness.malformedOrdersIgnoredCount,2);
 assert.equal(report.dataCompleteness.isPotentiallyIncompleteHistory,true);
});
