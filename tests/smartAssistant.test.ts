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

import fs from 'node:fs';
import {
  INITIAL_CONVERSATION_CONTEXT,
  interpretAndAnswerChatQuery,
} from '../src/utils/assistantChatEngine.ts';

test('Chat NLU resolves Spanish periods, metrics, entities, multi-turn context, clarifications, and boundaries locally', () => {
  // Thursday 2026-12-10 19:00 COT -> Yesterday = 2026-12-09, Last Saturday = 2026-12-05
  const nowMs = Date.parse('2026-12-10T19:00:00-05:00');
  const defaultRange = resolveBogotaPeriodRange('last_7_days', undefined, undefined, nowMs);

  const chatProducts: MenuProduct[] = [
    ...PRODUCTS,
    {
      id: 'p_hamb_clasica',
      restaurantId: 'rest_1',
      name: 'Hamburguesa Clásica',
      categoryId: 'c1',
      price: 25000,
      available: true,
      favorite: true,
      variants: [],
      addons: [],
      deleted: false,
      version: 1,
      updatedAtMs: 1,
    },
  ];

  const chatTables: TableNode[] = [
    ...TABLES,
    {
      id: 't_10',
      restaurantId: 'rest_1',
      zoneId: 'z1',
      name: 'Mesa 10',
      kind: 'table',
      shape: 'square',
      x: 150,
      y: 50,
      width: 80,
      height: 80,
      rotation: 0,
      capacity: 6,
      status: 'available',
      deleted: false,
      version: 1,
      updatedAtMs: 1,
    },
  ];

  const orders: OrderRecord[] = [
    // November (previous month): 2 Hamburguesa Clásica (50,000)
    makePaidOrder({
      id: 'nov_1',
      tsMs: Date.parse('2026-11-15T13:00:00-05:00'),
      items: [makeItem('p_hamb_clasica', 'Hamburguesa Clásica', 25000, 2)],
      tableId: 't_1',
      tableName: 'Mesa 1',
      waiterId: 'w_1',
      waiterName: 'Laura',
    }),
    // Last Saturday 2026-12-05: 3 Hamburguesa Clásica on Mesa 10 by Mateo
    makePaidOrder({
      id: 'sat_1',
      tsMs: Date.parse('2026-12-05T20:00:00-05:00'),
      items: [makeItem('p_hamb_clasica', 'Hamburguesa Clásica', 25000, 3)],
      tableId: 't_10',
      tableName: 'Mesa 10',
      waiterId: 'w_2',
      waiterName: 'Mateo',
    }),
    // Yesterday 2026-12-09: 2 Ajiaco (64,000) - 4,000 discount = 60,000 with promo
    {
      ...makePaidOrder({
        id: 'yst_1',
        tsMs: Date.parse('2026-12-09T13:30:00-05:00'),
        items: [makeItem('p1', 'Ajiaco Santafereño', 32000, 2)],
        discount: 4000,
        tableId: 't_10',
        tableName: 'Mesa 10',
        waiterId: 'w_2',
        waiterName: 'Mateo',
      }),
      appliedMenuOffer: {
        offerId: 'off_1',
        offerRevision: 1,
        name: 'Almuerzo Especial',
        discountCop: 4000,
        appliedAtMs: Date.parse('2026-12-09T13:20:00-05:00'),
        basketKey: 'b1',
      },
    },
    // Today 2026-12-10 (same week): 4 Jugo de Mora (32,000) on Mesa 1 by Laura
    makePaidOrder({
      id: 'tod_1',
      tsMs: Date.parse('2026-12-10T13:15:00-05:00'),
      items: [makeItem('p2', 'Jugo de Mora', 8000, 4)],
      tableId: 't_1',
      tableName: 'Mesa 1',
      waiterId: 'w_1',
      waiterName: 'Laura',
    }),
    // Other restaurant order (must NEVER leak into rest_1 responses)
    {
      ...makePaidOrder({
        id: 'other_rest_1',
        tsMs: Date.parse('2026-12-09T14:00:00-05:00'),
        items: [makeItem('p_secret', 'Langosta Secreta', 950000, 5)],
      }),
      restaurantId: 'rest_2',
    },
  ];

  const ask = (question: string, context = INITIAL_CONVERSATION_CONTEXT, cloud = false) =>
    interpretAndAnswerChatQuery({
      question,
      context,
      defaultRange,
      restaurantId: 'rest_1',
      restaurantName: 'Casa Colombia',
      orders,
      products: chatProducts,
      categories: CATEGORIES,
      tables: chatTables,
      cashSessions: [],
      nowMs,
      isCloudLinked: cloud,
      historyLoadedForRange: false,
    });

  // 1. Yesterday sales
  const rYesterday = ask('¿Cuánto vendí ayer?');
  assert.match(rYesterday.message.text, /60\.000/);
  assert.match(rYesterday.message.resolvedPeriodLabel || '', /2026-12-09/);

  // 2. Best products this week (Mon Dec 7 .. Thu Dec 10)
  const rBestWeek = ask('¿Qué vendí más esta semana?');
  assert.match(rBestWeek.message.text, /Jugo de Mora/);
  assert.doesNotMatch(rBestWeek.message.text, /Langosta Secreta/);

  // 3. Peak hour in December
  const rPeakDec = ask('¿Cuál fue mi mejor horario durante diciembre?');
  assert.match(rPeakDec.message.text, /13:00/);
  assert.match(rPeakDec.message.resolvedPeriodLabel || '', /Diciembre 2026/);

  // 4. Low rotation
  const rLow = ask('¿Qué productos tienen poca salida?');
  assert.match(rLow.message.text, /Sopa Fría Sin Salida/);

  // 5. Table query + word-boundary Mesa 10 vs Mesa 1
  const rTopTable = ask('¿Qué mesa generó más ventas?');
  assert.match(rTopTable.message.text, /Mesa 10/);
  const rMesa10 = ask('¿Cuánto vendió la Mesa 10?');
  assert.match(rMesa10.message.headline || '', /Mesa 10/);
  assert.match(rMesa10.message.text, /135\.000/);

  // 6. Waiter & Promo & Discounts
  const rWaiter = ask('¿Qué mesero vendió más?');
  assert.match(rWaiter.message.text, /Mateo/);
  const rPromos = ask('¿Cuántos pedidos tuvieron promoción este mes?');
  assert.match(rPromos.message.text, /1 pedido/);
  const rDiscounts = ask('¿Cuánto dinero desconté este mes?');
  assert.match(rDiscounts.message.text, /4\.000/);

  // 7. Month-over-month comparison
  const rCompare = ask('¿Vendí más este mes que el mes pasado?');
  assert.match(rCompare.message.text, /167\.000/);

  // 8. Multi-turn context: product -> revenue follow-up -> previous month follow-up
  const turn1 = ask('¿Cuántas hamburguesas vendí el sábado?');
  assert.match(turn1.message.resolvedPeriodLabel || '', /2026-12-05/);
  assert.match(turn1.message.text, /3 unidad/);

  const turn2 = ask('¿Y cuánto dinero generaron?', turn1.nextContext);
  assert.match(turn2.message.resolvedPeriodLabel || '', /2026-12-05/);
  assert.match(turn2.message.text, /75\.000/);

  const turn3 = ask('¿Y el mes pasado?', turn2.nextContext);
  assert.match(turn3.message.resolvedPeriodLabel || '', /2026-11/);
  assert.match(turn3.message.text, /2 unidad/);

  // 9. Ambiguity clarification when two matching hamburgers exist
  const twoBurgers: MenuProduct[] = [
    ...chatProducts,
    {
      ...chatProducts[chatProducts.length - 1],
      id: 'p_hamb_doble',
      name: 'Hamburguesa Doble',
      price: 34000,
    },
  ];
  const ambigTurn1 = interpretAndAnswerChatQuery({
    question: '¿Cuántas hamburguesas vendí el sábado?',
    context: INITIAL_CONVERSATION_CONTEXT,
    defaultRange,
    restaurantId: 'rest_1',
    restaurantName: 'Casa Colombia',
    orders,
    products: twoBurgers,
    categories: CATEGORIES,
    tables: chatTables,
    cashSessions: [],
    nowMs,
  });
  assert.ok((ambigTurn1.message.clarificationOptions || []).length === 2);
  const repeatedAmbiguity = ask('hamburguesa', ambigTurn1.nextContext);
  assert.equal(repeatedAmbiguity.message.clarificationOptions?.length, 2);
  for (const question of ['¿Cuánto vendí el 31/02/2026?', '¿Cuánto vendí el 20/12/2026?', '¿Cuánto vendí en enero 2027?', '¿Cuánto venderé mañana?']) {
    const invalid = ask(question);
    assert.equal(invalid.message.headline, 'Revisa el período');
    assert.equal(invalid.message.metrics, undefined);
  }
  const weekend = ask('¿Qué vendí más el fin de semana?');
  assert.match(weekend.message.resolvedPeriodLabel || '', /2026-12-05 a 2026-12-06/);
  const unknown = ask('¿Cuántas pizzetas vendí ayer?');
  assert.match(unknown.message.headline || '', /producto/i);
  const rankingRevenue = ask('¿Y cuánto dinero generaron?', rBestWeek.nextContext);
  assert.match(rankingRevenue.message.text, /Estos productos sumaron/);
  const ambigTurn2 = interpretAndAnswerChatQuery({
    question: 'Hamburguesa Clásica',
    context: ambigTurn1.nextContext,
    defaultRange,
    restaurantId: 'rest_1',
    restaurantName: 'Casa Colombia',
    orders,
    products: twoBurgers,
    categories: CATEGORIES,
    tables: chatTables,
    cashSessions: [],
    nowMs,
  });
  assert.match(ambigTurn2.message.text, /3 unidad/);

  // 10. Honest out-of-scope, missing unit cost, and partial cloud history disclosures
  const rUnitMargin = ask('¿Cuál plato deja más ganancia neta por costo unitario?');
  assert.match(rUnitMargin.message.text, /no incluye costo unitario/i);
  const rOutOfScope = ask('¿Cómo va a estar el clima hoy en Bogotá?');
  assert.match(rOutOfScope.message.text, /Comandero/);
  const rCloudEmpty = ask('¿Cuánto vendí en enero?', INITIAL_CONVERSATION_CONTEXT, true);
  assert.match(rCloudEmpty.message.text, /Traer historial guardado/);
  assert.ok((rCloudEmpty.message.limitations || []).length >= 1);

  // 11. Security & isolation: no external LLM SDK calls in SmartAssistantView or engine
  const viewSrc = fs.readFileSync('src/components/SmartAssistantView.tsx', 'utf8');
  const engineSrc = fs.readFileSync('src/utils/assistantChatEngine.ts', 'utf8');
  for (const s of [viewSrc, engineSrc]) {
    assert.doesNotMatch(s, /@google\/genai|openai|anthropic|fetch\s*\(/i);
  }
  assert.match(viewSrc, /setMessages\(\[createWelcomeChatMessage/);
  assert.match(viewSrc, /\[scopeKey,\s*access\.allowed/);
});

