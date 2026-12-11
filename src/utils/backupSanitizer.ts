import {normalizeQrThumbnailJpeg} from './qrThumbnail';
import {parseAppliedMenuOffer,canKeepAppliedMenuOffer} from './menuOffers';
import type {
  CashMovement,
  CashSession,
  MenuProduct,
  OrderItem,
  OrderPayment,
  OrderRecord,
  OrderStatus,
  OrderType,
  PrintFormat,
  RestaurantConfig,
  TableKind,
  TableNode,
  TableShape,
  TableStatus,
} from '../types/models';
import {
  calculateOrderTotals,
  isSafeHttpUrl,
  isSafeLocalImageDataUrl,
  roundCOP,
  sanitizeText,
} from './currency';

export const MAX_BACKUP_BYTES = 25 * 1024 * 1024;
const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;

function safeParseJsonNoProto(jsonString: string): unknown {
  if (typeof jsonString !== 'string' || jsonString.length === 0) {
    throw new Error('El respaldo está vacío.');
  }
  if (new TextEncoder().encode(jsonString).byteLength > MAX_BACKUP_BYTES) {
    throw new Error('El archivo de respaldo supera el límite máximo permitido (25 MB).');
  }

  return JSON.parse(jsonString, (key, value) => {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return undefined;
    }
    return value;
  });
}

function asFiniteNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function safeId(raw: unknown, fallbackPrefix: string, index: number): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return VALID_ID.test(s) ? s : `${fallbackPrefix}_${index + 1}`;
}

export interface SanitizedBackupResult {
  restaurant: RestaurantConfig;
  tables: TableNode[];
  products: MenuProduct[];
  orders: OrderRecord[];
  cashSessions: CashSession[];
}

export function parseAndSanitizeBackup(
  jsonString: string,
  currentRestaurant: RestaurantConfig
): SanitizedBackupResult {
  const raw = safeParseJsonNoProto(jsonString) as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object' || raw.schemaVersion !== 1 || !raw.restaurant || typeof raw.restaurant !== 'object') {
    throw new Error('El archivo de respaldo no tiene una estructura válida de Comandero (v1).');
  }

  // Reject unsupported nested limits rather than silently losing data.
  const check=(value:unknown,max:number,label:string)=>{
    if(Array.isArray(value)&&value.length>max)throw new Error('El respaldo supera el límite de '+label+'; no se importó ningún dato.');
  };
  const r = raw.restaurant as Record<string, unknown>;
  check(r.zones,20,'espacios');check(r.categories,30,'categorías');check(r.paymentMethods,15,'medios de pago');
  for(const p of Array.isArray(raw.products)?raw.products:[]){check(p?.variants,20,'variantes');check(p?.addons,30,'adiciones');}
  for(const o of Array.isArray(raw.orders)?raw.orders:[]){check(o?.items,100,'productos por pedido');check(o?.payments,20,'pagos por pedido');for(const i of Array.isArray(o?.items)?o.items:[])check(i?.addons,20,'adiciones por producto');}
  for(const c of Array.isArray(raw.cashSessions)?raw.cashSessions:[]){check(c?.movements,150,'movimientos de caja');check(c?.appliedPaymentIds,300,'pagos de caja');if(c?.salesByMethod&&typeof c.salesByMethod==='object')check(Object.keys(c.salesByMethod),20,'medios de caja');}
  const targetRestId = currentRestaurant.id;
  const printFormat: PrintFormat =
    r.printFormat === '58mm' || r.printFormat === '80mm' || r.printFormat === 'letter'
      ? r.printFormat
      : currentRestaurant.printFormat;

  const zones = Array.isArray(r.zones)
    ? r.zones
        .slice(0, 20)
        .filter((z): z is Record<string, unknown> => Boolean(z && typeof z === 'object'))
        .map((z, idx) => ({
          id: safeId(z.id, 'zone', idx),
          name: sanitizeText(String(z.name || `Zona ${idx + 1}`), 60) || `Zona ${idx + 1}`,
        }))
    : currentRestaurant.zones;

  const categories = Array.isArray(r.categories)
    ? r.categories
        .slice(0, 30)
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c, idx) => ({
          id: safeId(c.id, 'cat', idx),
          name: sanitizeText(String(c.name || `Categoría ${idx + 1}`), 40) || `Categoría ${idx + 1}`,
        }))
    : currentRestaurant.categories;

  const paymentMethods = Array.isArray(r.paymentMethods)
    ? r.paymentMethods
        .slice(0, 15)
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .map((m, idx) => ({
          id: safeId(m.id, 'pm', idx),
          name: sanitizeText(String(m.name || `Medio ${idx + 1}`), 30) || `Medio ${idx + 1}`,
          enabled: Boolean(m.enabled),
          isCash: Boolean(m.isCash),
        }))
    : currentRestaurant.paymentMethods;

  // NEVER trust or import `plan` from a JSON backup; preserve current verified plan
  const sanitizedRestaurant: RestaurantConfig = {
    id: targetRestId,
    ownerId: currentRestaurant.ownerId,
    name: sanitizeText(String(r.name || currentRestaurant.name), 120) || currentRestaurant.name,
    nit: r.nit ? sanitizeText(String(r.nit), 40) : undefined,
    address: r.address ? sanitizeText(String(r.address), 200) : undefined,
    phone: r.phone ? sanitizeText(String(r.phone), 40) : undefined,
    logoDataUrl: isSafeLocalImageDataUrl(r.logoDataUrl as string | undefined)
      ? (r.logoDataUrl as string)
      : currentRestaurant.logoDataUrl,
    currency: sanitizeText(String(r.currency || 'COP'), 10) || 'COP',
    taxRate: Math.max(0, Math.min(100, asFiniteNum(r.taxRate, currentRestaurant.taxRate))),
    incRate: Math.max(0, Math.min(100, asFiniteNum(r.incRate, currentRestaurant.incRate))),
    suggestedTipRate: Math.max(
      0,
      Math.min(100, asFiniteNum(r.suggestedTipRate, currentRestaurant.suggestedTipRate))
    ),
    printFormat,
    plan: currentRestaurant.plan,
    zones: zones.length > 0 ? zones : currentRestaurant.zones,
    paymentMethods: paymentMethods.length > 0 ? paymentMethods : currentRestaurant.paymentMethods,
    categories: categories.length > 0 ? categories : currentRestaurant.categories,
    version: currentRestaurant.version + 1,
    updatedAtMs: Date.now(),
  };

  const validKinds: TableKind[] = ['table', 'wall', 'bar', 'column', 'decor'];
  const validShapes: TableShape[] = ['square', 'rectangle', 'circle'];
  const validTableStatuses: TableStatus[] = [
    'available',
    'occupied',
    'preparing',
    'ready',
    'pending_payment',
    'out_of_service',
    'reserved',
  ];

  const tables: TableNode[] = Array.isArray(raw.tables)
    ? raw.tables
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
        .map((t, idx) => ({
          id: safeId(t.id, 'tbl', idx),
          restaurantId: targetRestId,
          zoneId: sanitizeText(String(t.zoneId || sanitizedRestaurant.zones[0].id), 128),
          name: sanitizeText(String(t.name || `Mesa ${idx + 1}`), 60) || `Mesa ${idx + 1}`,
          number: t.number ? sanitizeText(String(t.number), 20) : undefined,
          kind: validKinds.includes(t.kind as TableKind) ? (t.kind as TableKind) : 'table',
          shape: validShapes.includes(t.shape as TableShape) ? (t.shape as TableShape) : 'square',
          x: Math.max(-200, Math.min(2000, asFiniteNum(t.x, 40))),
          y: Math.max(-200, Math.min(2000, asFiniteNum(t.y, 40))),
          width: Math.max(20, Math.min(1200, asFiniteNum(t.width, 96))),
          height: Math.max(20, Math.min(1200, asFiniteNum(t.height, 96))),
          rotation: Math.max(-360, Math.min(360, asFiniteNum(t.rotation, 0))),
          capacity: Math.max(0, Math.min(50, Math.round(asFiniteNum(t.capacity, 4)))),
          status: validTableStatuses.includes(t.status as TableStatus)
            ? (t.status as TableStatus)
            : 'available',
          currentOrderId:
            typeof t.currentOrderId === 'string' && VALID_ID.test(t.currentOrderId)
              ? t.currentOrderId
              : undefined,
          guestCount:
            typeof t.guestCount === 'number'
              ? Math.max(0, Math.min(50, Math.round(t.guestCount)))
              : undefined,
          occupiedAt: typeof t.occupiedAt === 'number' && t.occupiedAt >= 0 ? t.occupiedAt : undefined,
          deleted: Boolean(t.deleted),
          version: Math.max(1, Math.round(asFiniteNum(t.version, 1))),
          updatedAtMs: Date.now(),
        }))
    : [];

  const products: MenuProduct[] = Array.isArray(raw.products)
    ? raw.products
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
        .map((p, idx) => ({
          id: safeId(p.id, 'prod', idx),
          restaurantId: targetRestId,
          name: sanitizeText(String(p.name || `Producto ${idx + 1}`), 100) || `Producto ${idx + 1}`,
          description: p.description ? sanitizeText(String(p.description), 300) : undefined,
          categoryId: sanitizeText(String(p.categoryId || sanitizedRestaurant.categories[0].id), 64),
          price: Math.max(0, Math.min(100_000_000, roundCOP(asFiniteNum(p.price, 0)))),
          available: p.available !== false,
          favorite: Boolean(p.favorite),
          variants: Array.isArray(p.variants)
            ? p.variants
                .slice(0, 20)
                .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
                .map((v, vIdx) => ({
                  id: safeId(v.id, 'var', vIdx),
                  name: sanitizeText(String(v.name || 'Variante'), 60),
                  extraPrice: Math.max(-10_000_000, Math.min(100_000_000, roundCOP(asFiniteNum(v.extraPrice, 0)))),
                }))
            : [],
          addons: Array.isArray(p.addons)
            ? p.addons
                .slice(0, 30)
                .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
                .map((a, aIdx) => ({
                  id: safeId(a.id, 'add', aIdx),
                  name: sanitizeText(String(a.name || 'Adición'), 60),
                  extraPrice: Math.max(0, Math.min(100_000_000, roundCOP(asFiniteNum(a.extraPrice, 0)))),
                }))
            : [],
          imageUrl: isSafeHttpUrl(p.imageUrl as string | undefined)
            ? String(p.imageUrl).trim().slice(0, 400)
            : undefined,
          localImageDataUrl: isSafeLocalImageDataUrl(p.localImageDataUrl as string | undefined)
            ? (p.localImageDataUrl as string)
            : undefined,
          qrThumbnailJpeg:normalizeQrThumbnailJpeg(p.qrThumbnailJpeg),
          deleted: Boolean(p.deleted),
          version: Math.max(1, Math.round(asFiniteNum(p.version, 1))),
          updatedAtMs: Date.now(),
        }))
    : [];

  const validOrderTypes: OrderType[] = ['dine_in', 'takeaway', 'direct'];
  const validOrderStatuses: OrderStatus[] = [
    'open',
    'pending',
    'preparing',
    'ready',
    'delivered',
    'paid',
    'cancelled',
  ];

  const orders: OrderRecord[] = Array.isArray(raw.orders)
    ? raw.orders
        .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
        .map((o, idx) => {
          const items: OrderItem[] = Array.isArray(o.items)
            ? o.items
                .slice(0, 100)
                .filter((i): i is Record<string, unknown> => Boolean(i && typeof i === 'object'))
                .map((i, iIdx) => ({
                  itemId: safeId(i.itemId, 'itm', iIdx),
                  productId: safeId(i.productId, 'prod', iIdx),
                  productName: sanitizeText(String(i.productName || 'Producto'), 100),
                  unitPrice: Math.max(0, Math.min(100_000_000, roundCOP(asFiniteNum(i.unitPrice, 0)))),
                  quantity: Math.max(1, Math.min(200, Math.round(asFiniteNum(i.quantity, 1)))),
                  variantName: i.variantName ? sanitizeText(String(i.variantName), 60) : undefined,
                  variantPrice: Math.max(0, Math.min(100_000_000, roundCOP(asFiniteNum(i.variantPrice, 0)))),
                  addons: Array.isArray(i.addons)
                    ? i.addons
                        .slice(0, 20)
                        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
                        .map((a, aIdx) => ({
                          id: safeId(a.id, 'add', aIdx),
                          name: sanitizeText(String(a.name || 'Adición'), 60),
                          extraPrice: Math.max(0, Math.min(100_000_000, roundCOP(asFiniteNum(a.extraPrice, 0)))),
                        }))
                    : [],
                  notes: i.notes ? sanitizeText(String(i.notes), 120) : undefined,
                  batchNumber: Math.max(0, Math.round(asFiniteNum(i.batchNumber, 0))),
                  kitchenStatus: ['draft', 'pending', 'preparing', 'ready', 'delivered', 'cancelled'].includes(
                    String(i.kitchenStatus)
                  )
                    ? (i.kitchenStatus as OrderItem['kitchenStatus'])
                    : 'draft',
                }))
            : [];

          const payments: OrderPayment[] = Array.isArray(o.payments)
            ? o.payments
                .slice(0, 20)
                .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
                .map((p, pIdx) => ({
                  paymentId: safeId(p.paymentId, 'pay', pIdx),
                  methodId: safeId(p.methodId, 'pm', pIdx),
                  methodName: sanitizeText(String(p.methodName || 'Pago'), 40),
                  amount: Math.max(0, Math.min(500_000_000, roundCOP(asFiniteNum(p.amount, 0)))),
                  receivedAmount: Math.max(0, Math.min(500_000_000, roundCOP(asFiniteNum(p.receivedAmount, 0)))),
                  changeAmount: Math.max(0, Math.min(500_000_000, roundCOP(asFiniteNum(p.changeAmount, 0)))),
                  tipAmount: Math.max(0, Math.min(100_000_000, roundCOP(asFiniteNum(p.tipAmount, 0)))),
                  paidAtMs: Math.max(0, asFiniteNum(p.paidAtMs, Date.now())),
                  cashierId: safeId(p.cashierId, 'user', 0),
                  cashierName: sanitizeText(String(p.cashierName || 'Cajero'), 100),
                }))
            : [];

          const totals = calculateOrderTotals({
            items,
            discount: asFiniteNum(o.discount, 0),
            taxRate: sanitizedRestaurant.taxRate,
            incRate: sanitizedRestaurant.incRate,
            tipAmount: asFiniteNum(o.tip, 0),
          });
          const paidAmount = payments.reduce((s, p) => s + p.amount, 0);
          // Preserve recorded historical amounts rather than applying today's tax configuration.
          const terminal=o.status==='paid'||o.status==='cancelled';
          const monetary=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
          const original=[o.subtotal,o.discount,o.tax,o.tip,o.total];
          if(terminal&&original.every(monetary)){
            const [subtotal,discount,tax,tip,total]=original as number[];
            if(discount>subtotal||subtotal-discount+tax+tip!==total)throw new Error('Un pedido histórico tiene totales inconsistentes. No se importó el respaldo.');
            const hasTaxSplit=monetary(o.ivaTax)&&monetary(o.incTax)&&Number(o.ivaTax)+Number(o.incTax)===tax;
            Object.assign(totals,{subtotal,discount,tax,tip,total,ivaTax:hasTaxSplit?o.ivaTax:undefined,incTax:hasTaxSplit?o.incTax:undefined});
          }

          // Preserve promotional attribution only for validated historical orders.
          // Restored active orders are never reopened by the importer.
          const appliedMenuOffer=o.appliedMenuOffer===undefined?undefined:parseAppliedMenuOffer(o.appliedMenuOffer);
          if(appliedMenuOffer&&(!canKeepAppliedMenuOffer(appliedMenuOffer,items,totals.discount)||!original.every(monetary)))throw new Error('Un pedido con promoción tiene datos inconsistentes. No se importó el respaldo.');
          return {
            ...(appliedMenuOffer?{appliedMenuOffer}:{}),
            id: safeId(o.id, 'ord', idx),
            restaurantId: targetRestId,
            orderNumber: Math.max(1, Math.round(asFiniteNum(o.orderNumber, idx + 1))),
            tableId: typeof o.tableId === 'string' && VALID_ID.test(o.tableId) ? o.tableId : undefined,
            tableName: o.tableName ? sanitizeText(String(o.tableName), 80) : undefined,
            orderType: validOrderTypes.includes(o.orderType as OrderType)
              ? (o.orderType as OrderType)
              : 'dine_in',
            status: validOrderStatuses.includes(o.status as OrderStatus)
              ? (o.status as OrderStatus)
              : 'open',
            items,
            ...totals,
            paidAmount,
            payments,
            waiterId: safeId(o.waiterId, 'local_user', 0),
            waiterName: sanitizeText(String(o.waiterName || 'Mesero'), 100),
            guestCount:
              typeof o.guestCount === 'number'
                ? Math.max(0, Math.min(50, Math.round(o.guestCount)))
                : undefined,
            openedAtMs: Math.max(0, asFiniteNum(o.openedAtMs, Date.now())),
            closedAtMs: typeof o.closedAtMs === 'number' && o.closedAtMs >= 0 ? o.closedAtMs : undefined,
            version: Math.max(1, Math.round(asFiniteNum(o.version, 1))),
            updatedAtMs: Date.now(),
          };
        })
    : [];

  const cashSessions: CashSession[] = Array.isArray(raw.cashSessions)
    ? raw.cashSessions
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s, idx) => {
          const movements: CashMovement[] = Array.isArray(s.movements)
            ? s.movements
                .slice(0, 150)
                .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
                .map((m, mIdx) => ({
                  id: safeId(m.id, 'mov', mIdx),
                  type: m.type === 'income' ? 'income' : 'expense',
                  amount: Math.max(0, Math.min(500_000_000, roundCOP(asFiniteNum(m.amount, 0)))),
                  reason: sanitizeText(String(m.reason || 'Movimiento'), 150),
                  createdBy: sanitizeText(String(m.createdBy || 'Cajero'), 100),
                  createdAtMs: Math.max(0, asFiniteNum(m.createdAtMs, Date.now())),
                }))
            : [];

          const rawSalesByMethod =
            s.salesByMethod && typeof s.salesByMethod === 'object' && !Array.isArray(s.salesByMethod)
              ? (s.salesByMethod as Record<string, unknown>)
              : null;
          const salesByMethod: Record<string, number> | undefined = rawSalesByMethod
            ? Object.fromEntries(
                Object.entries(rawSalesByMethod)
                  .slice(0, 20)
                  .map(([k, v]) => [
                    sanitizeText(String(k), 40) || 'Otro',
                    Math.max(0, Math.min(500_000_000, roundCOP(asFiniteNum(v, 0)))),
                  ])
              )
            : undefined;
          const appliedPaymentIds: string[] | undefined = Array.isArray(s.appliedPaymentIds)
            ? s.appliedPaymentIds
                .slice(0, 300)
                .filter((id): id is string => typeof id === 'string' && VALID_ID.test(id))
            : undefined;

          return {
            id: safeId(s.id, 'cash', idx),
            restaurantId: targetRestId,
            status: s.status === 'closed' ? 'closed' : 'open',
            openedBy: safeId(s.openedBy, 'local_user', 0),
            openedByName: sanitizeText(String(s.openedByName || 'Cajero'), 100),
            openedAtMs: Math.max(0, asFiniteNum(s.openedAtMs, Date.now())),
            initialBase: Math.max(0, Math.min(500_000_000, roundCOP(asFiniteNum(s.initialBase, 0)))),
            movements,
            expectedCash: roundCOP(asFiniteNum(s.expectedCash, 0)),
            countedCash:
              typeof s.countedCash === 'number' ? Math.max(0, roundCOP(s.countedCash)) : undefined,
            difference: typeof s.difference === 'number' ? roundCOP(s.difference) : undefined,
            totalSales: Math.max(0, Math.min(500_000_000, roundCOP(asFiniteNum(s.totalSales, 0)))),
            ...(salesByMethod ? { salesByMethod } : {}),
            ...(appliedPaymentIds ? { appliedPaymentIds } : {}),
            closedBy:
              typeof s.closedBy === 'string' && VALID_ID.test(s.closedBy) ? s.closedBy : undefined,
            closedByName: s.closedByName ? sanitizeText(String(s.closedByName), 100) : undefined,
            closedAtMs: typeof s.closedAtMs === 'number' && s.closedAtMs >= 0 ? s.closedAtMs : undefined,
            version: Math.max(1, Math.round(asFiniteNum(s.version, 1))),
            updatedAtMs: Date.now(),
          };
        })
    : [];

  return {
    restaurant: sanitizedRestaurant,
    tables,
    products,
    orders,
    cashSessions,
  };
}
