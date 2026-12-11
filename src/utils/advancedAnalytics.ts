import type {
  CashSession,
  CategoryDefinition,
  EffectiveEntitlementState,
  MenuProduct,
  OrderRecord,
  TableNode,
  UserRole,
} from '../types/models';
import { calcItemLineTotal, roundCOP } from './currency';

export const BOGOTA_TIMEZONE = 'America/Bogota';
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REASONABLE_SERVICE_DURATION_MS = 12 * 60 * 60 * 1000;

export type AdvancedPeriodPreset =
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_30_days'
  | 'current_month'
  | 'previous_month'
  | 'custom';

export interface ProAccessCheckResult {
  allowed: boolean;
  reason: string;
}

/**
 * Verifies Plan Pro access strictly for admin users using the signed
 * offline-capable entitlement state (never trusting localStorage flags).
 */
export function canAccessProAnalytics(
  role: UserRole | string,
  entitlement: EffectiveEntitlementState | null | undefined,
  nowMs = Date.now()
): ProAccessCheckResult {
  if (role !== 'admin') {
    return {
      allowed: false,
      reason: 'Solo un administrador del restaurante puede consultar el análisis avanzado y el asistente Pro.',
    };
  }
  if (!entitlement || !entitlement.verified) {
    return {
      allowed: false,
      reason: 'Requiere un Plan Pro verificado. Activa o sincroniza tu licencia Pro para acceder a estos módulos.',
    };
  }
  if (entitlement.clockTampered) {
    return {
      allowed: false,
      reason:
        entitlement.reason ||
        'Detectamos un desajuste en el reloj del dispositivo. Conéctate a internet brevemente para validar tu licencia Pro.',
    };
  }
  if (entitlement.offlineExpired) {
    return {
      allowed: false,
      reason:
        entitlement.reason ||
        'Superaste el tiempo máximo sin conexión para validar tu Plan Pro. Conéctate a internet para renovarlo.',
    };
  }
  if (entitlement.proExpired || !entitlement.proConfigured || !entitlement.proSyncActive) {
    return {
      allowed: false,
      reason:
        entitlement.reason ||
        'Tu Plan Pro no está vigente o activo. Tus datos locales se conservan intactos.',
    };
  }
  // Advanced analytics require a current paid term, not the operational grace period.
  if (entitlement.planTier !== 'pro' || typeof entitlement.proExpiresAtMs !== 'number' ||
      !Number.isSafeInteger(entitlement.proExpiresAtMs) || entitlement.proExpiresAtMs <= nowMs ||
      entitlement.inGracePeriod) {
    return {
      allowed: false,
      reason: 'Tu suscripción Pro venció. Renueva tu plan para habilitar el análisis avanzado.',
    };
  }
  return { allowed: true, reason: '' };
}

const bogotaDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BOGOTA_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const bogotaHourFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BOGOTA_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
});

export function formatBogotaDateStr(ms: number): string {
  if (!Number.isFinite(ms)) return bogotaDateFormatter.format(new Date());
  return bogotaDateFormatter.format(new Date(ms));
}

export function getBogotaDateParts(ms: number): {
  dateStr: string;
  hour: number;
  weekdayMonFirst: number; // 0 = Lun .. 6 = Dom
} {
  const parts = bogotaHourFormatter.formatToParts(new Date(ms));
  const map: Record<string, string> = Object.create(null);
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const dateStr = `${map.year}-${map.month}-${map.day}`;
  const rawHour = Number(map.hour);
  const hour = Number.isFinite(rawHour) ? ((rawHour % 24) + 24) % 24 : 0;
  const utcDay = new Date(`${dateStr}T12:00:00Z`).getUTCDay(); // 0=Sun..6=Sat
  const weekdayMonFirst = (utcDay + 6) % 7;
  return { dateStr, hour, weekdayMonFirst };
}

export function isValidIsoDate(value: string | undefined | null): value is string {
  if (!value || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === d
  );
}

export function shiftBogotaDateStr(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d, 12, 0, 0) + deltaDays * DAY_MS;
  return new Date(utc).toISOString().slice(0, 10);
}

export function bogotaStartOfDayMs(dateStr: string): number {
  return Date.parse(`${dateStr}T00:00:00.000-05:00`);
}

export function bogotaEndOfDayMs(dateStr: string): number {
  return Date.parse(`${dateStr}T23:59:59.999-05:00`);
}

export function diffDaysInclusive(startDate: string, endDate: string): number {
  const startNoon = Date.parse(`${startDate}T12:00:00Z`);
  const endNoon = Date.parse(`${endDate}T12:00:00Z`);
  return Math.max(1, Math.round((endNoon - startNoon) / DAY_MS) + 1);
}

export interface BogotaPeriodRange {
  preset: AdvancedPeriodPreset;
  startDate: string;
  endDate: string;
  startMs: number;
  endMs: number;
  days: number;
  label: string;
  rangeNormalized: boolean;
}

export function resolveBogotaPeriodRange(
  preset: AdvancedPeriodPreset,
  customStart?: string,
  customEnd?: string,
  nowMs = Date.now()
): BogotaPeriodRange {
  const todayStr = formatBogotaDateStr(nowMs);
  let startDate = todayStr;
  let endDate = todayStr;
  let label = 'Hoy';
  let rangeNormalized = false;

  if (preset === 'today') {
    startDate = todayStr;
    endDate = todayStr;
    label = `Hoy (${todayStr})`;
  } else if (preset === 'yesterday') {
    const yStr = shiftBogotaDateStr(todayStr, -1);
    startDate = yStr;
    endDate = yStr;
    label = `Ayer (${yStr})`;
  } else if (preset === 'last_7_days') {
    startDate = shiftBogotaDateStr(todayStr, -6);
    endDate = todayStr;
    label = 'Últimos 7 días';
  } else if (preset === 'last_30_days') {
    startDate = shiftBogotaDateStr(todayStr, -29);
    endDate = todayStr;
    label = 'Últimos 30 días';
  } else if (preset === 'current_month') {
    startDate = `${todayStr.slice(0, 7)}-01`;
    endDate = todayStr;
    label = `Mes actual (${todayStr.slice(0, 7)})`;
  } else if (preset === 'previous_month') {
    const [y, m] = todayStr.slice(0, 7).split('-').map(Number);
    const prevMonthYear = m === 1 ? y - 1 : y;
    const prevMonthNum = m === 1 ? 12 : m - 1;
    const prevMonthPrefix = `${prevMonthYear}-${String(prevMonthNum).padStart(2, '0')}`;
    const lastDayNum = new Date(Date.UTC(prevMonthYear, prevMonthNum, 0)).getUTCDate();
    startDate = `${prevMonthPrefix}-01`;
    endDate = `${prevMonthPrefix}-${String(lastDayNum).padStart(2, '0')}`;
    label = `Mes anterior (${prevMonthPrefix})`;
  } else {
    const validStart = isValidIsoDate(customStart) ? customStart : todayStr;
    const validEnd = isValidIsoDate(customEnd) ? customEnd : validStart;
    if (!isValidIsoDate(customStart) || !isValidIsoDate(customEnd)) {
      rangeNormalized = true;
    }
    if (validStart > validEnd) {
      startDate = validEnd;
      endDate = validStart;
      rangeNormalized = true;
    } else {
      startDate = validStart;
      endDate = validEnd;
    }
    if (startDate > todayStr) { startDate = todayStr; rangeNormalized = true; }
    if (endDate > todayStr) { endDate = todayStr; rangeNormalized = true; }
    label = startDate === endDate ? `Día ${startDate}` : `${startDate} a ${endDate}`;
  }

  return {
    preset,
    startDate,
    endDate,
    startMs: bogotaStartOfDayMs(startDate),
    endMs: Math.min(bogotaEndOfDayMs(endDate), nowMs),
    days: diffDaysInclusive(startDate, endDate),
    label,
    rangeNormalized,
  };
}

export function resolvePreviousEquivalentPeriod(range: BogotaPeriodRange): BogotaPeriodRange {
  if (range.preset === 'previous_month') {
    const [y, m] = range.startDate.slice(0, 7).split('-').map(Number);
    const prevY = m === 1 ? y - 1 : y;
    const prevM = m === 1 ? 12 : m - 1;
    const prefix = `${prevY}-${String(prevM).padStart(2, '0')}`;
    const lastDay = new Date(Date.UTC(prevY, prevM, 0)).getUTCDate();
    const startDate = `${prefix}-01`;
    const endDate = `${prefix}-${String(lastDay).padStart(2, '0')}`;
    return {
      preset: 'custom',
      startDate,
      endDate,
      startMs: bogotaStartOfDayMs(startDate),
      endMs: bogotaEndOfDayMs(endDate),
      days: diffDaysInclusive(startDate, endDate),
      label: `${startDate} a ${endDate}`,
      rangeNormalized: false,
    };
  }

  const endDate = shiftBogotaDateStr(range.startDate, -1);
  const startDate = shiftBogotaDateStr(endDate, -(range.days - 1));
  return {
    preset: 'custom',
    startDate,
    endDate,
    startMs: bogotaStartOfDayMs(startDate),
    // Compare the same elapsed local time on the last day, rather than a full
    // previous day against a current day that is still in progress.
    endMs: bogotaEndOfDayMs(endDate) + Math.min(0, range.endMs - bogotaEndOfDayMs(range.endDate)),
    days: range.days,
    label: startDate === endDate ? startDate : `${startDate} a ${endDate}`,
    rangeNormalized: false,
  };
}

export interface MetricDelta {
  current: number;
  previous: number;
  deltaCop: number;
  deltaPct: number | null; // null if previous === 0 or comparison unavailable
}

export function computeMetricDelta(
  current: number,
  previous: number,
  hasPreviousContext = true
): MetricDelta {
  const safeCur = Number.isFinite(current) ? current : 0;
  const safePrev = Number.isFinite(previous) ? previous : 0;
  const deltaCop = roundCOP(safeCur - safePrev);
  const deltaPct =
    !hasPreviousContext || safePrev <= 0
      ? null
      : Math.round(((safeCur - safePrev) / safePrev) * 1000) / 10;
  return {
    current: safeCur,
    previous: safePrev,
    deltaCop,
    deltaPct,
  };
}

export interface ExecutiveSummary {
  grossSalesCop: number; // Suma de subtotales de ítems no cancelados en pedidos pagados
  netSalesCop: number; // Ventas netas sin impuestos ni propinas (= total - tax - tip)
  discountsCop: number;
  taxesCop: number;
  ivaTaxCop: number;
  incTaxCop: number;
  tipsCop: number;
  totalBilledCop: number; // Total facturado/cobrado en pedidos pagados (incluye impuestos y propinas)
  paidOrdersCount: number;
  avgTicketNetCop: number; // Ticket promedio neto (netSales / paidOrders)
  avgTicketTotalCop: number; // Ticket promedio total facturado (totalBilled / paidOrders)
  unitsSold: number;
  cancelledOrdersCount: number;
  cancelledItemsCount: number;
  partialOrdersCount: number;
  partialPaidAmountCop: number;
  openPendingOrdersCount: number;
  comparison: {
    hasPreviousData: boolean;
    previousPaidOrdersCount: number;
    netSales: MetricDelta;
    totalBilled: MetricDelta;
    paidOrders: MetricDelta;
    avgTicketNet: MetricDelta;
    discounts: MetricDelta;
    unitsSold: MetricDelta;
  };
  cashSeparation: {
    sessionsCount: number;
    cashSessionSalesReportedCop: number;
    cashIncomesCop: number;
    cashOutflowsCop: number;
    paymentMethods: { methodName: string; amountCop: number; sharePct: number }[];
  };
  expensesContext: {
    available: boolean;
    expensesCop: number | null;
    costOfGoodsSoldCop: number | null;
    estimatedOperatingProfitCop: number | null;
    marginPct: number | null;
    note: string;
  };
}

export interface HourlyBucket {
  hour: number;
  label: string;
  ordersCount: number;
  netSalesCop: number;
  totalBilledCop: number;
  avgTicketNetCop: number;
  unitsSold: number;
}

export interface WeekdayBucket {
  weekdayIndex: number; // 0 = Lun .. 6 = Dom
  shortLabel: string;
  fullLabel: string;
  ordersCount: number;
  netSalesCop: number;
  totalBilledCop: number;
  avgTicketNetCop: number;
}

export interface HeatmapCell {
  weekdayIndex: number;
  hour: number;
  ordersCount: number;
  netSalesCop: number;
  intensity: number; // 0..1
}

export interface LowDemandWindow {
  startHour: number;
  endHour: number;
  label: string;
  ordersCount: number;
  netSalesCop: number;
  avgHourlySalesCop: number;
}

export interface DailySeriesEntry {
  dateStr: string;
  ordersCount: number;
  netSalesCop: number;
  totalBilledCop: number;
}

export type AbcClass = 'A' | 'B' | 'C';

export interface ProductAnalyticsRow {
  productId: string;
  name: string;
  categoryId: string;
  categoryName: string;
  qty: number;
  grossLineSalesCop: number; // Ventas brutas de línea (antes de descuentos globales)
  ordersCount: number;
  shareRevenuePct: number;
  shareUnitsPct: number;
  cumulativeSharePct: number;
  abcClass: AbcClass;
  previousQty: number;
  previousGrossLineSalesCop: number;
  qtyDelta: number;
  salesDeltaCop: number;
  salesDeltaPct: number | null;
}

export interface CategoryAnalyticsRow {
  categoryId: string;
  categoryName: string;
  qty: number;
  grossLineSalesCop: number;
  sharePct: number;
  previousGrossLineSalesCop: number;
  salesDeltaCop: number;
  salesDeltaPct: number | null;
}

export interface ZeroRotationProduct {
  productId: string;
  name: string;
  categoryName: string;
  priceCop: number;
  favorite: boolean;
}

export interface ProductCoOccurrencePair {
  productAId: string;
  productAName: string;
  productBId: string;
  productBName: string;
  togetherOrdersCount: number;
  supportPct: number;
}

export interface TableAnalyticsRow {
  tableId: string;
  tableName: string;
  ordersCount: number;
  netSalesCop: number;
  totalBilledCop: number;
  avgTicketNetCop: number;
  avgOpenToCloseMinutes: number | null;
}

export interface WaiterAnalyticsRow {
  waiterId: string;
  waiterName: string;
  ordersCount: number;
  netSalesCop: number;
  totalBilledCop: number;
  avgTicketNetCop: number;
  sharePct: number;
}

export interface PromotionUsageRow {
  offerId: string;
  name: string;
  ordersCount: number;
  totalDiscountCop: number;
  netSalesCop: number;
  totalBilledCop: number;
  avgTicketNetCop: number;
}

export interface PromotionsSummary {
  promoOrdersCount: number;
  nonPromoOrdersCount: number;
  promoShareOrdersPct: number;
  totalPromoDiscountCop: number;
  avgTicketWithPromoNetCop: number | null;
  avgTicketWithoutPromoNetCop: number | null;
  avgTicketDifferenceCop: number | null;
  offers: PromotionUsageRow[];
  disclaimer: string;
}

export interface DataCompletenessInfo {
  totalRawOrdersReceived: number;
  restaurantOrdersCount: number;
  duplicateOrdersIgnoredCount: number;
  malformedOrdersIgnoredCount: number;
  inconsistentTotalsAdjustedCount: number;
  oldestLocalOrderMs: number | null;
  oldestLocalOrderDateStr: string | null;
  hasCurrentPeriodData: boolean;
  hasPreviousPeriodData: boolean;
  isPotentiallyIncompleteHistory: boolean;
  warnings: string[];
}

export interface OptionalExpenseSummaryInput {
  expensesCop: number;
  costOfGoodsSoldCop?: number | null;
  verifiedFullHistory?: boolean;
  note?: string;
}

export interface AdvancedRestaurantAnalytics {
  restaurantId: string;
  restaurantName: string;
  generatedAtMs: number;
  range: BogotaPeriodRange;
  previousRange: BogotaPeriodRange;
  executive: ExecutiveSummary;
  dailySeries: DailySeriesEntry[];
  hourly: HourlyBucket[];
  weekdays: WeekdayBucket[];
  heatmap: HeatmapCell[][]; // [7][24]
  peakHours: HourlyBucket[];
  lowDemandWindows: LowDemandWindow[];
  products: {
    hasUnitCostData: false;
    lineRevenueNote: string;
    totalLineGrossCop: number;
    abcReliable: boolean;
    allSold: ProductAnalyticsRow[];
    topByQty: ProductAnalyticsRow[];
    topByRevenue: ProductAnalyticsRow[];
    lowestRotation: ProductAnalyticsRow[];
    zeroRotationAvailable: ZeroRotationProduct[];
    categories: CategoryAnalyticsRow[];
    coOccurrences: ProductCoOccurrencePair[];
  };
  service: {
    sufficientData: boolean;
    insufficientReason: string;
    dineInPaidOrdersCount: number;
    takeawayPaidOrdersCount: number;
    directPaidOrdersCount: number;
    activeTablesCount: number;
    estimatedTurnoverPerTable: number | null;
    avgOpenToCloseMinutes: number | null;
    validDurationOrdersCount: number;
    excludedDurationOutliersCount: number;
    durationLabel: string;
    allTables: TableAnalyticsRow[];
    topTablesByOrders: TableAnalyticsRow[];
    topTablesByRevenue: TableAnalyticsRow[];
    waiters: WaiterAnalyticsRow[];
  };
  promotions: PromotionsSummary;
  dataCompleteness: DataCompletenessInfo;
}

const WEEKDAY_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const WEEKDAY_FULL = [
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
  'Domingo',
];

function safeNonNegInt(value: unknown): { val: number; valid: boolean } {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    return { val: 0, valid: false };
  }
  return { val: Math.round(value), valid: true };
}

function getOrderTimestampMs(order: OrderRecord): number {
  const isTerminal = order.status === 'paid' || order.status === 'cancelled';
  if (isTerminal && typeof order.closedAtMs === 'number' && Number.isFinite(order.closedAtMs) && order.closedAtMs > 0) {
    return order.closedAtMs;
  }
  return typeof order.openedAtMs === 'number' && Number.isFinite(order.openedAtMs) ? order.openedAtMs : 0;
}

interface NormalizedPaidOrderFinancials {
  order: OrderRecord;
  tsMs: number;
  subtotalCop: number;
  discountCop: number;
  ivaTaxCop: number;
  incTaxCop: number;
  taxCop: number;
  tipCop: number;
  totalBilledCop: number;
  netSalesCop: number;
  unitsSold: number;
  inconsistentAdjusted: boolean;
}

function extractPaidOrderFinancials(order: OrderRecord): NormalizedPaidOrderFinancials | null {
  let inconsistentAdjusted = false;
  if (![order.subtotal, order.discount, order.tax, order.tip, order.total, order.paidAmount].every(v => Number.isSafeInteger(v) && v >= 0) ||
      order.total <= 0 || order.paidAmount < order.total || order.discount > order.subtotal ||
      order.subtotal - order.discount + order.tax + order.tip !== order.total) return null;
  if (!Array.isArray(order.items) || order.items.some(it => !it || typeof it.productId !== 'string' ||
      !Number.isSafeInteger(it.quantity) || it.quantity < 0 || !Number.isSafeInteger(it.unitPrice) || it.unitPrice < 0 ||
      (it.addons !== undefined && (!Array.isArray(it.addons) || it.addons.some(a => !a || !Number.isSafeInteger(a.extraPrice) || a.extraPrice < 0))))) return null;
  const activeItems = Array.isArray(order.items)
    ? order.items.filter((it) => it && it.kitchenStatus !== 'cancelled')
    : [];

  let computedSubtotal = 0;
  let unitsSold = 0;
  for (const it of activeItems) {
    const qty = Number.isFinite(it.quantity) && it.quantity > 0 ? Math.round(it.quantity) : 0;
    unitsSold += qty;
    computedSubtotal += calcItemLineTotal(it);
  }

  const rawSub = safeNonNegInt(order.subtotal);
  const subtotalCop = rawSub.valid ? rawSub.val : computedSubtotal;
  if (!rawSub.valid || subtotalCop !== computedSubtotal) inconsistentAdjusted = true;

  const rawDisc = safeNonNegInt(order.discount);
  if (!rawDisc.valid) inconsistentAdjusted = true;
  const discountCop = Math.min(rawDisc.val, subtotalCop);

  const rawTax = safeNonNegInt(order.tax);
  const rawIva = safeNonNegInt(order.ivaTax);
  const rawInc = safeNonNegInt(order.incTax);
  const rawTip = safeNonNegInt(order.tip);
  const rawTotal = safeNonNegInt(order.total);
  if (!rawTax.valid || !rawTip.valid || !rawTotal.valid) {
    inconsistentAdjusted = true;
  }

  let taxCop = rawTax.val;
  let ivaTaxCop = rawIva.valid ? rawIva.val : 0;
  let incTaxCop = rawInc.valid ? rawInc.val : 0;
  if (ivaTaxCop + incTaxCop !== taxCop) {
    // Combined tax is authoritative; the historic IVA/INC breakdown is unknown.
    ivaTaxCop = 0;
    incTaxCop = 0;
    inconsistentAdjusted = true;
  }

  let tipCop = rawTip.val;
  const totalBilledCop = rawTotal.val;
  if (taxCop + tipCop > totalBilledCop) {
    inconsistentAdjusted = true;
    const clampedTax = Math.min(taxCop, totalBilledCop);
    const remainingForTip = Math.max(0, totalBilledCop - clampedTax);
    taxCop = clampedTax;
    tipCop = Math.min(tipCop, remainingForTip);
  }

  const netSalesCop = Math.max(0, totalBilledCop - taxCop - tipCop);

  return {
    order,
    tsMs: getOrderTimestampMs(order),
    subtotalCop,
    discountCop,
    ivaTaxCop,
    incTaxCop,
    taxCop,
    tipCop,
    totalBilledCop,
    netSalesCop,
    unitsSold,
    inconsistentAdjusted,
  };
}

export function computeAdvancedRestaurantAnalytics(input: {
  restaurantId: string;
  restaurantName: string;
  orders: readonly OrderRecord[];
  products: readonly MenuProduct[];
  categories: readonly CategoryDefinition[];
  tables: readonly TableNode[];
  cashSessions: readonly CashSession[];
  range: BogotaPeriodRange;
  nowMs?: number;
  isCloudLinked?: boolean;
  historyLoadedForRange?: boolean;
  expenseInput?: OptionalExpenseSummaryInput | null;
}): AdvancedRestaurantAnalytics {
  const {
    restaurantId,
    restaurantName,
    orders,
    products,
    categories,
    tables,
    cashSessions,
    range,
    nowMs = Date.now(),
    isCloudLinked = false,
    historyLoadedForRange = false,
    expenseInput = null,
  } = input;

  const previousRange = resolvePreviousEquivalentPeriod(range);

  // 1. Strictly isolate by restaurantId and deduplicate by order.id
  const dedupedMap = new Map<string, OrderRecord>();
  let duplicateOrdersIgnoredCount = 0;
  let malformedOrdersIgnoredCount = 0;
  let oldestLocalOrderMs: number | null = null;

  for (const o of orders) {
    if (!o || typeof o.id !== 'string' || !o.id || o.restaurantId !== restaurantId) {
      continue;
    }
    const ts = getOrderTimestampMs(o);
    if (!Number.isFinite(ts) || ts <= 0) {
      malformedOrdersIgnoredCount += 1;
      continue;
    }
    if (oldestLocalOrderMs === null || ts < oldestLocalOrderMs) {
      oldestLocalOrderMs = ts;
    }
    const existing = dedupedMap.get(o.id);
    if (existing) {
      duplicateOrdersIgnoredCount += 1;
      const existingVer = Number.isFinite(existing.version) ? existing.version : 0;
      const nextVer = Number.isFinite(o.version) ? o.version : 0;
      if (nextVer >= existingVer) {
        dedupedMap.set(o.id, o);
      }
    } else {
      dedupedMap.set(o.id, o);
    }
  }

  const restaurantOrders = Array.from(dedupedMap.values());

  // 2. Partition into current & previous periods
  const curPaid: NormalizedPaidOrderFinancials[] = [];
  const prevPaid: NormalizedPaidOrderFinancials[] = [];
  let cancelledOrdersCount = 0;
  let cancelledItemsCount = 0;
  let partialOrdersCount = 0;
  let partialPaidAmountCop = 0;
  let openPendingOrdersCount = 0;
  let inconsistentTotalsAdjustedCount = 0;

  for (const ord of restaurantOrders) {
    const ts = getOrderTimestampMs(ord);
    const inCurrent = ts >= range.startMs && ts <= range.endMs;
    const inPrevious = ts >= previousRange.startMs && ts <= previousRange.endMs;

    if (inCurrent) {
      if (Array.isArray(ord.items)) {
        for (const it of ord.items) {
          if (it && it.kitchenStatus === 'cancelled') {
            const qty = Number.isFinite(it.quantity) && it.quantity > 0 ? Math.round(it.quantity) : 1;
            cancelledItemsCount += qty;
          }
        }
      }
      if (ord.status === 'paid') {
        const fin = extractPaidOrderFinancials(ord);
        if (!fin) { malformedOrdersIgnoredCount += 1; continue; }
        if (fin.inconsistentAdjusted) inconsistentTotalsAdjustedCount += 1;
        curPaid.push(fin);
      } else if (ord.status === 'cancelled') {
        cancelledOrdersCount += 1;
      } else {
        openPendingOrdersCount += 1;
        const paidAmt = safeNonNegInt(ord.paidAmount).val;
        if (paidAmt > 0 || (Array.isArray(ord.payments) && ord.payments.length > 0)) {
          partialOrdersCount += 1;
          partialPaidAmountCop += paidAmt;
        }
      }
    } else if (inPrevious && ord.status === 'paid') {
      const fin = extractPaidOrderFinancials(ord);
      if (!fin) { malformedOrdersIgnoredCount += 1; continue; }
      if (fin.inconsistentAdjusted) inconsistentTotalsAdjustedCount += 1;
      prevPaid.push(fin);
    }
  }

  // 3. Executive summary & previous period totals
  let grossSalesCop = 0;
  let netSalesCop = 0;
  let discountsCop = 0;
  let taxesCop = 0;
  let ivaTaxCop = 0;
  let incTaxCop = 0;
  let tipsCop = 0;
  let totalBilledCop = 0;
  let unitsSold = 0;

  for (const f of curPaid) {
    grossSalesCop += f.subtotalCop;
    netSalesCop += f.netSalesCop;
    discountsCop += f.discountCop;
    taxesCop += f.taxCop;
    ivaTaxCop += f.ivaTaxCop;
    incTaxCop += f.incTaxCop;
    tipsCop += f.tipCop;
    totalBilledCop += f.totalBilledCop;
    unitsSold += f.unitsSold;
  }

  let prevNetSalesCop = 0;
  let prevTotalBilledCop = 0;
  let prevDiscountsCop = 0;
  let prevUnitsSold = 0;
  for (const f of prevPaid) {
    prevNetSalesCop += f.netSalesCop;
    prevTotalBilledCop += f.totalBilledCop;
    prevDiscountsCop += f.discountCop;
    prevUnitsSold += f.unitsSold;
  }

  const paidOrdersCount = curPaid.length;
  const prevPaidOrdersCount = prevPaid.length;
  const avgTicketNetCop = paidOrdersCount > 0 ? roundCOP(netSalesCop / paidOrdersCount) : 0;
  const avgTicketTotalCop = paidOrdersCount > 0 ? roundCOP(totalBilledCop / paidOrdersCount) : 0;
  const prevAvgTicketNetCop =
    prevPaidOrdersCount > 0 ? roundCOP(prevNetSalesCop / prevPaidOrdersCount) : 0;
  const hasPreviousData = prevPaidOrdersCount > 0;

  // Cash register inflows / movements (strictly separated from net sales)
  const paymentMethodTotals = new Map<string, number>();
  let totalRecordedPaymentsCop = 0;
  for (const f of curPaid) {
    if (Array.isArray(f.order.payments)) {
      for (const p of f.order.payments) {
        if (!p) continue;
        const amt = safeNonNegInt(p.amount).val;
        if (amt <= 0) continue;
        const name = (typeof p.methodName === 'string' ? p.methodName.trim() : '') || 'Otro';
        paymentMethodTotals.set(name, (paymentMethodTotals.get(name) || 0) + amt);
        totalRecordedPaymentsCop += amt;
      }
    }
  }
  const paymentMethods = Array.from(paymentMethodTotals.entries())
    .map(([methodName, amountCop]) => ({
      methodName,
      amountCop,
      sharePct:
        totalRecordedPaymentsCop > 0
          ? Math.round((amountCop / totalRecordedPaymentsCop) * 1000) / 10
          : 0,
    }))
    .sort((a, b) => b.amountCop - a.amountCop);

  let sessionsCount = 0;
  let cashSessionSalesReportedCop = 0;
  let cashIncomesCop = 0;
  let cashOutflowsCop = 0;
  const seenMovementIds = new Set<string>();
  const seenSessionIds = new Set<string>();

  for (const s of cashSessions) {
    if (!s || s.restaurantId !== restaurantId || seenSessionIds.has(s.id)) continue;
    seenSessionIds.add(s.id);
    const sessionRefMs = s.closedAtMs || s.openedAtMs;
    if (Number.isFinite(sessionRefMs) && sessionRefMs >= range.startMs && sessionRefMs <= range.endMs) {
      sessionsCount += 1;
      cashSessionSalesReportedCop += safeNonNegInt(s.totalSales).val;
    }
    if (Array.isArray(s.movements)) {
      for (const m of s.movements) {
        if (!m || seenMovementIds.has(m.id)) continue;
        seenMovementIds.add(m.id);
        if (!Number.isFinite(m.createdAtMs) || m.createdAtMs < range.startMs || m.createdAtMs > range.endMs) {
          continue;
        }
        const amt = safeNonNegInt(m.amount).val;
        if (m.type === 'income') cashIncomesCop += amt;
        else if (m.type === 'expense') cashOutflowsCop += amt;
      }
    }
  }

  let expensesContext: ExecutiveSummary['expensesContext'] = {
    available: false,
    expensesCop: null,
    costOfGoodsSoldCop: null,
    estimatedOperatingProfitCop: null,
    marginPct: null,
    note:
      'Los gastos operativos y el costo de insumos se gestionan en "Gastos y rentabilidad · Pro" y no se descargan automáticamente aquí para evitar lecturas innecesarias.',
  };

  if (expenseInput && Number.isFinite(expenseInput.expensesCop) && expenseInput.expensesCop >= 0) {
    const exp = roundCOP(expenseInput.expensesCop);
    const cogs =
      expenseInput.costOfGoodsSoldCop !== undefined &&
      expenseInput.costOfGoodsSoldCop !== null &&
      Number.isFinite(expenseInput.costOfGoodsSoldCop) &&
      expenseInput.costOfGoodsSoldCop >= 0
        ? roundCOP(expenseInput.costOfGoodsSoldCop)
        : null;
    const profit =
      expenseInput.verifiedFullHistory && cogs !== null ? netSalesCop - cogs - exp : null;
    expensesContext = {
      available: true,
      expensesCop: exp,
      costOfGoodsSoldCop: cogs,
      estimatedOperatingProfitCop: profit,
      marginPct: profit !== null && netSalesCop > 0 ? Math.round((profit / netSalesCop) * 1000) / 10 : null,
      note:
        expenseInput.note ||
        (profit === null
          ? 'Se requieren costos de ventas confirmados y verificación de historial completo para estimar resultado operativo.'
          : 'Resultado operativo estimado (ventas netas sin impuestos/propinas menos costo vendido y gastos registrados).'),
    };
  }

  // 4. Time Analysis (America/Bogota)
  const hourlyAcc = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}:00`,
    ordersCount: 0,
    netSalesCop: 0,
    totalBilledCop: 0,
    avgTicketNetCop: 0,
    unitsSold: 0,
  }));
  const weekdayAcc = Array.from({ length: 7 }, (_, idx) => ({
    weekdayIndex: idx,
    shortLabel: WEEKDAY_SHORT[idx],
    fullLabel: WEEKDAY_FULL[idx],
    ordersCount: 0,
    netSalesCop: 0,
    totalBilledCop: 0,
    avgTicketNetCop: 0,
  }));
  const heatmapRaw: { ordersCount: number; netSalesCop: number }[][] = Array.from(
    { length: 7 },
    () => Array.from({ length: 24 }, () => ({ ordersCount: 0, netSalesCop: 0 }))
  );
  const dailyMap = new Map<string, DailySeriesEntry>();

  for (const f of curPaid) {
    const { dateStr, hour, weekdayMonFirst } = getBogotaDateParts(f.tsMs);
    const h = hourlyAcc[hour];
    h.ordersCount += 1;
    h.netSalesCop += f.netSalesCop;
    h.totalBilledCop += f.totalBilledCop;
    h.unitsSold += f.unitsSold;

    const w = weekdayAcc[weekdayMonFirst];
    w.ordersCount += 1;
    w.netSalesCop += f.netSalesCop;
    w.totalBilledCop += f.totalBilledCop;

    const cell = heatmapRaw[weekdayMonFirst][hour];
    cell.ordersCount += 1;
    cell.netSalesCop += f.netSalesCop;

    const d = dailyMap.get(dateStr) || {
      dateStr,
      ordersCount: 0,
      netSalesCop: 0,
      totalBilledCop: 0,
    };
    d.ordersCount += 1;
    d.netSalesCop += f.netSalesCop;
    d.totalBilledCop += f.totalBilledCop;
    dailyMap.set(dateStr, d);
  }

  for (const h of hourlyAcc) {
    h.avgTicketNetCop = h.ordersCount > 0 ? roundCOP(h.netSalesCop / h.ordersCount) : 0;
  }
  for (const w of weekdayAcc) {
    w.avgTicketNetCop = w.ordersCount > 0 ? roundCOP(w.netSalesCop / w.ordersCount) : 0;
  }

  let maxHeatSales = 0;
  let maxHeatOrders = 0;
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      if (heatmapRaw[d][h].netSalesCop > maxHeatSales) maxHeatSales = heatmapRaw[d][h].netSalesCop;
      if (heatmapRaw[d][h].ordersCount > maxHeatOrders) maxHeatOrders = heatmapRaw[d][h].ordersCount;
    }
  }
  const heatmap: HeatmapCell[][] = heatmapRaw.map((row, weekdayIndex) =>
    row.map((cell, hour) => ({
      weekdayIndex,
      hour,
      ordersCount: cell.ordersCount,
      netSalesCop: cell.netSalesCop,
      intensity:
        maxHeatSales > 0
          ? cell.netSalesCop / maxHeatSales
          : maxHeatOrders > 0
          ? cell.ordersCount / maxHeatOrders
          : 0,
    }))
  );

  const activeHours = hourlyAcc.filter((h) => h.ordersCount > 0);
  const peakHours = [...activeHours]
    .sort((a, b) => b.netSalesCop - a.netSalesCop || b.ordersCount - a.ordersCount)
    .slice(0, 3);

  const lowDemandWindows: LowDemandWindow[] = [];
  if (activeHours.length >= 4 && paidOrdersCount >= 5) {
    const minActiveHour = activeHours[0].hour;
    const maxActiveHour = activeHours[activeHours.length - 1].hour;
    const avgActiveHourSales =
      activeHours.reduce((s, h) => s + h.netSalesCop, 0) / activeHours.length;
    const lowThreshold = avgActiveHourSales * 0.45;

    let runStart: number | null = null;
    for (let hour = minActiveHour; hour <= maxActiveHour; hour++) {
      const bucket = hourlyAcc[hour];
      const isLow = bucket.netSalesCop < lowThreshold;
      if (isLow && runStart === null) {
        runStart = hour;
      } else if (!isLow && runStart !== null) {
        const endH = hour - 1;
        const slice = hourlyAcc.slice(runStart, endH + 1);
        const totalSliceSales = slice.reduce((s, b) => s + b.netSalesCop, 0);
        const totalSliceOrders = slice.reduce((s, b) => s + b.ordersCount, 0);
        if (slice.length >= 2 || totalSliceOrders > 0) {
          lowDemandWindows.push({
            startHour: runStart,
            endHour: endH,
            label: `${String(runStart).padStart(2, '0')}:00 - ${String(endH + 1).padStart(2, '0')}:00`,
            ordersCount: totalSliceOrders,
            netSalesCop: totalSliceSales,
            avgHourlySalesCop: roundCOP(totalSliceSales / slice.length),
          });
        }
        runStart = null;
      }
    }
    if (runStart !== null) {
      const endH = maxActiveHour;
      const slice = hourlyAcc.slice(runStart, endH + 1);
      const totalSliceSales = slice.reduce((s, b) => s + b.netSalesCop, 0);
      const totalSliceOrders = slice.reduce((s, b) => s + b.ordersCount, 0);
      if (slice.length >= 2 || totalSliceOrders > 0) {
        lowDemandWindows.push({
          startHour: runStart,
          endHour: endH,
          label: `${String(runStart).padStart(2, '0')}:00 - ${String(endH + 1).padStart(2, '0')}:00`,
          ordersCount: totalSliceOrders,
          netSalesCop: totalSliceSales,
          avgHourlySalesCop: roundCOP(totalSliceSales / slice.length),
        });
      }
    }
    lowDemandWindows.sort((a, b) => a.avgHourlySalesCop - b.avgHourlySalesCop);
  }

  const dailySeries = Array.from(dailyMap.values()).sort((a, b) =>
    a.dateStr.localeCompare(b.dateStr)
  );

  // 5. Product & Category Analysis
  const restaurantProducts = products.filter(
    (p) => p && p.restaurantId === restaurantId && !p.deleted
  );
  const productById = new Map(restaurantProducts.map((p) => [p.id, p]));
  const catNameById = new Map(categories.map((c) => [c.id, c.name]));

  interface ProdAcc {
    productId: string;
    name: string;
    categoryId: string;
    categoryName: string;
    qty: number;
    grossLineSalesCop: number;
    orderIds: Set<string>;
    previousQty: number;
    previousGrossLineSalesCop: number;
  }

  const prodAccMap = new Map<string, ProdAcc>();
  const catAccMap = new Map<
    string,
    {
      categoryId: string;
      categoryName: string;
      qty: number;
      grossLineSalesCop: number;
      previousGrossLineSalesCop: number;
    }
  >();
  const pairCounts = new Map<
    string,
    { productAId: string; productAName: string; productBId: string; productBName: string; count: number }
  >();

  let totalLineGrossCop = 0;
  let totalProductUnits = 0;

  for (const f of curPaid) {
    const items = Array.isArray(f.order.items) ? f.order.items : [];
    const distinctInOrder = new Map<string, string>();
    for (const it of items) {
      if (!it || it.kitchenStatus === 'cancelled') continue;
      const qty = Number.isFinite(it.quantity) && it.quantity > 0 ? Math.round(it.quantity) : 0;
      if (qty <= 0) continue;
      const lineGross = calcItemLineTotal(it);
      totalLineGrossCop += lineGross;
      totalProductUnits += qty;

      const catalogProd = productById.get(it.productId);
      const catId = catalogProd?.categoryId || 'uncategorized';
      const catName = catNameById.get(catId) || 'Otros';
      const prodName = catalogProd?.name || it.productName || 'Producto';

      const acc = prodAccMap.get(it.productId) || {
        productId: it.productId,
        name: prodName,
        categoryId: catId,
        categoryName: catName,
        qty: 0,
        grossLineSalesCop: 0,
        orderIds: new Set<string>(),
        previousQty: 0,
        previousGrossLineSalesCop: 0,
      };
      acc.qty += qty;
      acc.grossLineSalesCop += lineGross;
      acc.orderIds.add(f.order.id);
      prodAccMap.set(it.productId, acc);

      const cAcc = catAccMap.get(catId) || {
        categoryId: catId,
        categoryName: catName,
        qty: 0,
        grossLineSalesCop: 0,
        previousGrossLineSalesCop: 0,
      };
      cAcc.qty += qty;
      cAcc.grossLineSalesCop += lineGross;
      catAccMap.set(catId, cAcc);

      distinctInOrder.set(it.productId, prodName);
    }

    const keys = Array.from(distinctInOrder.keys()).sort();
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const aId = keys[i];
        const bId = keys[j];
        const pairKey = `${aId}::${bId}`;
        const existing = pairCounts.get(pairKey) || {
          productAId: aId,
          productAName: distinctInOrder.get(aId) || aId,
          productBId: bId,
          productBName: distinctInOrder.get(bId) || bId,
          count: 0,
        };
        existing.count += 1;
        pairCounts.set(pairKey, existing);
      }
    }
  }

  for (const f of prevPaid) {
    const items = Array.isArray(f.order.items) ? f.order.items : [];
    for (const it of items) {
      if (!it || it.kitchenStatus === 'cancelled') continue;
      const qty = Number.isFinite(it.quantity) && it.quantity > 0 ? Math.round(it.quantity) : 0;
      if (qty <= 0) continue;
      const lineGross = calcItemLineTotal(it);
      const catalogProd = productById.get(it.productId);
      const catId = catalogProd?.categoryId || 'uncategorized';
      const catName = catNameById.get(catId) || 'Otros';
      const prodName = catalogProd?.name || it.productName || 'Producto';

      const acc = prodAccMap.get(it.productId);
      if (acc) {
        acc.previousQty += qty;
        acc.previousGrossLineSalesCop += lineGross;
      } else {
        prodAccMap.set(it.productId, {
          productId: it.productId,
          name: prodName,
          categoryId: catId,
          categoryName: catName,
          qty: 0,
          grossLineSalesCop: 0,
          orderIds: new Set<string>(),
          previousQty: qty,
          previousGrossLineSalesCop: lineGross,
        });
      }

      const cAcc = catAccMap.get(catId);
      if (cAcc) {
        cAcc.previousGrossLineSalesCop += lineGross;
      } else {
        catAccMap.set(catId, {
          categoryId: catId,
          categoryName: catName,
          qty: 0,
          grossLineSalesCop: 0,
          previousGrossLineSalesCop: lineGross,
        });
      }
    }
  }

  const currentSoldEntries = Array.from(prodAccMap.values())
    .filter((p) => p.qty > 0)
    .sort((a, b) => b.grossLineSalesCop - a.grossLineSalesCop || b.qty - a.qty);

  let cumulativeCop = 0;
  const allSold: ProductAnalyticsRow[] = currentSoldEntries.map((p, idx) => {
    cumulativeCop += p.grossLineSalesCop;
    const shareRevenuePct =
      totalLineGrossCop > 0
        ? Math.round((p.grossLineSalesCop / totalLineGrossCop) * 1000) / 10
        : 0;
    const shareUnitsPct =
      totalProductUnits > 0 ? Math.round((p.qty / totalProductUnits) * 1000) / 10 : 0;
    const cumulativeSharePct =
      totalLineGrossCop > 0 ? Math.round((cumulativeCop / totalLineGrossCop) * 1000) / 10 : 0;
    let abcClass: AbcClass = 'C';
    if (totalLineGrossCop > 0) {
      if (idx === 0 || cumulativeSharePct <= 80) abcClass = 'A';
      else if (cumulativeSharePct <= 95) abcClass = 'B';
      else abcClass = 'C';
    }
    const delta = computeMetricDelta(
      p.grossLineSalesCop,
      p.previousGrossLineSalesCop,
      hasPreviousData
    );
    return {
      productId: p.productId,
      name: p.name,
      categoryId: p.categoryId,
      categoryName: p.categoryName,
      qty: p.qty,
      grossLineSalesCop: p.grossLineSalesCop,
      ordersCount: p.orderIds.size,
      shareRevenuePct,
      shareUnitsPct,
      cumulativeSharePct,
      abcClass,
      previousQty: p.previousQty,
      previousGrossLineSalesCop: p.previousGrossLineSalesCop,
      qtyDelta: p.qty - p.previousQty,
      salesDeltaCop: delta.deltaCop,
      salesDeltaPct: delta.deltaPct,
    };
  });

  const soldIdSet = new Set(allSold.map((p) => p.productId));
  const topByQty = [...allSold].sort((a, b) => b.qty - a.qty || b.grossLineSalesCop - a.grossLineSalesCop).slice(0, 8);
  const topByRevenue = allSold.slice(0, 8);
  const lowestRotation = [...allSold]
    .sort((a, b) => a.qty - b.qty || a.grossLineSalesCop - b.grossLineSalesCop)
    .slice(0, 8);

  const zeroRotationAvailable: ZeroRotationProduct[] = restaurantProducts
    .filter((p) => p.available && !soldIdSet.has(p.id))
    .map((p) => ({
      productId: p.id,
      name: p.name,
      categoryName: catNameById.get(p.categoryId) || 'Otros',
      priceCop: roundCOP(p.price),
      favorite: Boolean(p.favorite),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const categoriesSummary: CategoryAnalyticsRow[] = Array.from(catAccMap.values())
    .filter((c) => c.qty > 0 || c.previousGrossLineSalesCop > 0)
    .map((c) => {
      const delta = computeMetricDelta(
        c.grossLineSalesCop,
        c.previousGrossLineSalesCop,
        hasPreviousData
      );
      return {
        categoryId: c.categoryId,
        categoryName: c.categoryName,
        qty: c.qty,
        grossLineSalesCop: c.grossLineSalesCop,
        sharePct:
          totalLineGrossCop > 0
            ? Math.round((c.grossLineSalesCop / totalLineGrossCop) * 1000) / 10
            : 0,
        previousGrossLineSalesCop: c.previousGrossLineSalesCop,
        salesDeltaCop: delta.deltaCop,
        salesDeltaPct: delta.deltaPct,
      };
    })
    .sort((a, b) => b.grossLineSalesCop - a.grossLineSalesCop);

  const coOccurrences: ProductCoOccurrencePair[] =
    paidOrdersCount >= 3
      ? Array.from(pairCounts.values())
          .filter((pair) => pair.count >= 2)
          .sort((a, b) => b.count - a.count)
          .slice(0, 6)
          .map((pair) => ({
            productAId: pair.productAId,
            productAName: pair.productAName,
            productBId: pair.productBId,
            productBName: pair.productBName,
            togetherOrdersCount: pair.count,
            supportPct: Math.round((pair.count / paidOrdersCount) * 1000) / 10,
          }))
      : [];

  // 6. Table & Service Analysis
  const activeTables = tables.filter(
    (t) => t && t.restaurantId === restaurantId && !t.deleted && t.kind === 'table'
  );
  const tableNameById = new Map(activeTables.map((t) => [t.id, t.name]));

  let dineInPaidOrdersCount = 0;
  let takeawayPaidOrdersCount = 0;
  let directPaidOrdersCount = 0;

  let totalServiceMinutes = 0;
  let validDurationOrdersCount = 0;
  let excludedDurationOutliersCount = 0;

  const tableAccMap = new Map<
    string,
    {
      tableId: string;
      tableName: string;
      ordersCount: number;
      netSalesCop: number;
      totalBilledCop: number;
      durationSumMin: number;
      durationCount: number;
    }
  >();

  const waiterAccMap = new Map<
    string,
    { waiterId: string; waiterName: string; ordersCount: number; netSalesCop: number; totalBilledCop: number }
  >();

  for (const f of curPaid) {
    const o = f.order;
    if (o.orderType === 'dine_in') dineInPaidOrdersCount += 1;
    else if (o.orderType === 'takeaway') takeawayPaidOrdersCount += 1;
    else directPaidOrdersCount += 1;

    const wId = o.waiterId || 'unknown';
    const wName = (typeof o.waiterName === 'string' ? o.waiterName.trim() : '') || 'Sin asignar';
    const wAcc = waiterAccMap.get(wId) || {
      waiterId: wId,
      waiterName: wName,
      ordersCount: 0,
      netSalesCop: 0,
      totalBilledCop: 0,
    };
    wAcc.ordersCount += 1;
    wAcc.netSalesCop += f.netSalesCop;
    wAcc.totalBilledCop += f.totalBilledCop;
    waiterAccMap.set(wId, wAcc);

    if (o.orderType === 'dine_in' && o.tableId) {
      const tName = tableNameById.get(o.tableId) || o.tableName || o.tableId;
      const tAcc = tableAccMap.get(o.tableId) || {
        tableId: o.tableId,
        tableName: tName,
        ordersCount: 0,
        netSalesCop: 0,
        totalBilledCop: 0,
        durationSumMin: 0,
        durationCount: 0,
      };
      tAcc.ordersCount += 1;
      tAcc.netSalesCop += f.netSalesCop;
      tAcc.totalBilledCop += f.totalBilledCop;

      if (
        typeof o.closedAtMs === 'number' &&
        Number.isFinite(o.closedAtMs) &&
        Number.isFinite(o.openedAtMs) &&
        o.closedAtMs >= o.openedAtMs
      ) {
        const diffMs = o.closedAtMs - o.openedAtMs;
        if (diffMs <= MAX_REASONABLE_SERVICE_DURATION_MS) {
          const mins = diffMs / 60000;
          tAcc.durationSumMin += mins;
          tAcc.durationCount += 1;
          totalServiceMinutes += mins;
          validDurationOrdersCount += 1;
        } else {
          excludedDurationOutliersCount += 1;
        }
      }

      tableAccMap.set(o.tableId, tAcc);
    }
  }

  const tableRows: TableAnalyticsRow[] = Array.from(tableAccMap.values()).map((t) => ({
    tableId: t.tableId,
    tableName: t.tableName,
    ordersCount: t.ordersCount,
    netSalesCop: t.netSalesCop,
    totalBilledCop: t.totalBilledCop,
    avgTicketNetCop: t.ordersCount > 0 ? roundCOP(t.netSalesCop / t.ordersCount) : 0,
    avgOpenToCloseMinutes:
      t.durationCount > 0 ? Math.round((t.durationSumMin / t.durationCount) * 10) / 10 : null,
  }));

  const waiters: WaiterAnalyticsRow[] = Array.from(waiterAccMap.values())
    .map((w) => ({
      waiterId: w.waiterId,
      waiterName: w.waiterName,
      ordersCount: w.ordersCount,
      netSalesCop: w.netSalesCop,
      totalBilledCop: w.totalBilledCop,
      avgTicketNetCop: w.ordersCount > 0 ? roundCOP(w.netSalesCop / w.ordersCount) : 0,
      sharePct: netSalesCop > 0 ? Math.round((w.netSalesCop / netSalesCop) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.netSalesCop - a.netSalesCop || b.ordersCount - a.ordersCount);

  const serviceSufficient = paidOrdersCount >= 3 && (tableRows.length > 0 || waiters.length > 0);
  const estimatedTurnoverPerTable =
    dineInPaidOrdersCount >= 5 && activeTables.length > 0
      ? Math.round((dineInPaidOrdersCount / activeTables.length / range.days) * 100) / 100
      : null;

  // 7. Promotions Analysis (existing OrderRecord.appliedMenuOffer)
  let promoOrdersCount = 0;
  let nonPromoOrdersCount = 0;
  let promoNetSum = 0;
  let nonPromoNetSum = 0;
  let totalPromoDiscountCop = 0;
  const offerAccMap = new Map<
    string,
    {
      offerId: string;
      name: string;
      ordersCount: number;
      totalDiscountCop: number;
      netSalesCop: number;
      totalBilledCop: number;
    }
  >();

  for (const f of curPaid) {
    const applied = f.order.appliedMenuOffer;
    if (applied && typeof applied.offerId === 'string' && applied.offerId) {
      promoOrdersCount += 1;
      promoNetSum += f.netSalesCop;
      const disc = safeNonNegInt(applied.discountCop).val || f.discountCop;
      totalPromoDiscountCop += disc;

      const oAcc = offerAccMap.get(applied.offerId) || {
        offerId: applied.offerId,
        name: (typeof applied.name === 'string' ? applied.name.trim() : '') || 'Promoción',
        ordersCount: 0,
        totalDiscountCop: 0,
        netSalesCop: 0,
        totalBilledCop: 0,
      };
      oAcc.ordersCount += 1;
      oAcc.totalDiscountCop += disc;
      oAcc.netSalesCop += f.netSalesCop;
      oAcc.totalBilledCop += f.totalBilledCop;
      offerAccMap.set(applied.offerId, oAcc);
    } else {
      nonPromoOrdersCount += 1;
      nonPromoNetSum += f.netSalesCop;
    }
  }

  const avgTicketWithPromoNetCop =
    promoOrdersCount > 0 ? roundCOP(promoNetSum / promoOrdersCount) : null;
  const avgTicketWithoutPromoNetCop =
    nonPromoOrdersCount > 0 ? roundCOP(nonPromoNetSum / nonPromoOrdersCount) : null;
  const avgTicketDifferenceCop =
    avgTicketWithPromoNetCop !== null && avgTicketWithoutPromoNetCop !== null
      ? roundCOP(avgTicketWithPromoNetCop - avgTicketWithoutPromoNetCop)
      : null;

  const offers: PromotionUsageRow[] = Array.from(offerAccMap.values())
    .map((o) => ({
      offerId: o.offerId,
      name: o.name,
      ordersCount: o.ordersCount,
      totalDiscountCop: o.totalDiscountCop,
      netSalesCop: o.netSalesCop,
      totalBilledCop: o.totalBilledCop,
      avgTicketNetCop: o.ordersCount > 0 ? roundCOP(o.netSalesCop / o.ordersCount) : 0,
    }))
    .sort((a, b) => b.ordersCount - a.ordersCount || b.netSalesCop - a.netSalesCop);

  // 8. Data Completeness & Partial History Assessment
  const warnings: string[] = [];
  const oldestLocalOrderDateStr =
    oldestLocalOrderMs !== null ? formatBogotaDateStr(oldestLocalOrderMs) : null;

  // Existing historical pagination queries openedAtMs, while revenue uses closedAtMs.
  // Exhausting those pages does not establish complete sales coverage.
  const isPotentiallyIncompleteHistory = isCloudLinked || malformedOrdersIgnoredCount > 0 || inconsistentTotalsAdjustedCount > 0;

  if (isPotentiallyIncompleteHistory) {
    warnings.push(
      isCloudLinked
        ? (historyLoadedForRange
          ? 'Se consultaron las páginas disponibles. El historial sigue sin cobertura garantizada: la consulta existente usa fecha de apertura, no de cierre. Los indicadores y comparaciones describen únicamente los registros disponibles.'
          : 'Estos resultados usan únicamente los pedidos descargados en este dispositivo. Pulsa "Traer historial guardado" para ampliar ambos períodos. No se garantiza la cobertura completa.')
        : 'Se excluyeron o identificaron registros inconsistentes. Los indicadores disponibles son orientativos hasta revisar el historial.'
    );
  } else if (!isCloudLinked && paidOrdersCount === 0) {
    warnings.push('No se encontraron pedidos pagados locales en el período seleccionado.');
  }

  if (partialOrdersCount > 0) {
    warnings.push(
      `Hay ${partialOrdersCount} pedido(s) abiertos con abonos parciales (${partialPaidAmountCop.toLocaleString('es-CO')} COP) que no se suman como ventas pagadas cerradas.`
    );
  }
  if (duplicateOrdersIgnoredCount > 0) {
    warnings.push(
      `Se depuraron ${duplicateOrdersIgnoredCount} registro(s) duplicados por identificador de pedido.`
    );
  }
  if (malformedOrdersIgnoredCount > 0 || inconsistentTotalsAdjustedCount > 0) {
    warnings.push(
      'Algunos registros tienen fechas, importes o desgloses inconsistentes. Los pedidos con totales inválidos se excluyeron; no se modificó ningún registro original.'
    );
  }
  if (range.endMs < bogotaEndOfDayMs(range.endDate)) {
    warnings.push('El día actual está en curso. Se compara hasta la misma hora del último día del período anterior.');
  }
  warnings.push('Ventas de pedidos cerrados: no incluyen devoluciones o ajustes posteriores que no estén reflejados en el pedido. No equivalen a utilidad ni conciliación de caja.');
  if (range.rangeNormalized) {
    warnings.push('El rango personalizado fue ajustado automáticamente para mantener fechas válidas.');
  }

  return {
    restaurantId,
    restaurantName,
    generatedAtMs: nowMs,
    range,
    previousRange,
    executive: {
      grossSalesCop,
      netSalesCop,
      discountsCop,
      taxesCop,
      ivaTaxCop,
      incTaxCop,
      tipsCop,
      totalBilledCop,
      paidOrdersCount,
      avgTicketNetCop,
      avgTicketTotalCop,
      unitsSold,
      cancelledOrdersCount,
      cancelledItemsCount,
      partialOrdersCount,
      partialPaidAmountCop,
      openPendingOrdersCount,
      comparison: {
        hasPreviousData,
        previousPaidOrdersCount: prevPaidOrdersCount,
        netSales: computeMetricDelta(netSalesCop, prevNetSalesCop, hasPreviousData),
        totalBilled: computeMetricDelta(totalBilledCop, prevTotalBilledCop, hasPreviousData),
        paidOrders: computeMetricDelta(paidOrdersCount, prevPaidOrdersCount, hasPreviousData),
        avgTicketNet: computeMetricDelta(avgTicketNetCop, prevAvgTicketNetCop, hasPreviousData),
        discounts: computeMetricDelta(discountsCop, prevDiscountsCop, hasPreviousData),
        unitsSold: computeMetricDelta(unitsSold, prevUnitsSold, hasPreviousData),
      },
      cashSeparation: {
        sessionsCount,
        cashSessionSalesReportedCop,
        cashIncomesCop,
        cashOutflowsCop,
        paymentMethods,
      },
      expensesContext,
    },
    dailySeries,
    hourly: hourlyAcc,
    weekdays: weekdayAcc,
    heatmap,
    peakHours,
    lowDemandWindows,
    products: {
      hasUnitCostData: false,
      lineRevenueNote:
        'Los montos por producto y categoría corresponden a ventas brutas de línea antes de descuentos globales del pedido, impuestos y propinas. No se calcula margen unitario porque el catálogo no registra costo unitario por producto.',
      totalLineGrossCop,
      abcReliable: totalLineGrossCop > 0 && allSold.length >= 3,
      allSold,
      topByQty,
      topByRevenue,
      lowestRotation,
      zeroRotationAvailable,
      categories: categoriesSummary,
      coOccurrences,
    },
    service: {
      sufficientData: serviceSufficient,
      insufficientReason: serviceSufficient
        ? ''
        : 'Se requieren al menos 3 pedidos pagados con datos de mesa o mesero para mostrar métricas de servicio confiables.',
      dineInPaidOrdersCount,
      takeawayPaidOrdersCount,
      directPaidOrdersCount,
      activeTablesCount: activeTables.length,
      estimatedTurnoverPerTable,
      avgOpenToCloseMinutes:
        validDurationOrdersCount > 0
          ? Math.round((totalServiceMinutes / validDurationOrdersCount) * 10) / 10
          : null,
      validDurationOrdersCount,
      excludedDurationOutliersCount,
      durationLabel:
        'Tiempo promedio entre apertura y cierre del pedido (no equivale necesariamente al tiempo físico de permanencia del cliente en mesa).',
      allTables: tableRows,
      topTablesByOrders: [...tableRows].sort((a, b) => b.ordersCount - a.ordersCount || b.netSalesCop - a.netSalesCop).slice(0, 8),
      topTablesByRevenue: [...tableRows].sort((a, b) => b.netSalesCop - a.netSalesCop || b.ordersCount - a.ordersCount).slice(0, 8),
      waiters,
    },
    promotions: {
      promoOrdersCount,
      nonPromoOrdersCount,
      promoShareOrdersPct:
        paidOrdersCount > 0 ? Math.round((promoOrdersCount / paidOrdersCount) * 1000) / 10 : 0,
      totalPromoDiscountCop,
      avgTicketWithPromoNetCop,
      avgTicketWithoutPromoNetCop,
      avgTicketDifferenceCop,
      offers,
      disclaimer:
        'Comparación descriptiva entre pedidos con y sin promoción aplicada. Una diferencia de ticket promedio no demuestra causalidad por sí sola (puede deberse a pedidos grupales o estacionalidad).',
    },
    dataCompleteness: {
      totalRawOrdersReceived: orders.length,
      restaurantOrdersCount: restaurantOrders.length,
      duplicateOrdersIgnoredCount,
      malformedOrdersIgnoredCount,
      inconsistentTotalsAdjustedCount,
      oldestLocalOrderMs,
      oldestLocalOrderDateStr,
      hasCurrentPeriodData: paidOrdersCount > 0,
      hasPreviousPeriodData: hasPreviousData,
      isPotentiallyIncompleteHistory,
      warnings,
    },
  };
}
