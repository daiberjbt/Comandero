import type {
  CashSession,
  CategoryDefinition,
  MenuProduct,
  OrderRecord,
  TableNode,
} from '../types/models';
import {
  bogotaEndOfDayMs,
  bogotaStartOfDayMs,
  computeAdvancedRestaurantAnalytics,
  diffDaysInclusive,
  formatBogotaDateStr,
  isValidIsoDate,
  resolveBogotaPeriodRange,
  shiftBogotaDateStr,
  type AdvancedRestaurantAnalytics,
  type BogotaPeriodRange,
} from './advancedAnalytics';
import {
  answerQuickQuery,
  generateSmartAssistantReport,
} from './smartAssistantEngine';
import { formatCOP } from './currency';

export type ChatIntent =
  | 'greeting'
  | 'sales_summary'
  | 'comparison'
  | 'best_products'
  | 'low_rotation'
  | 'product_detail'
  | 'category_detail'
  | 'peak_hours'
  | 'table_detail'
  | 'waiter_detail'
  | 'promotions'
  | 'discounts'
  | 'cancellations'
  | 'payment_methods'
  | 'business_health'
  | 'clarify'
  | 'unsupported_data'
  | 'out_of_scope';

export type MetricFocus = 'both' | 'units' | 'revenue';

export interface EntityRef {
  id: string;
  name: string;
}

export interface ConversationContext {
  lastIntent: ChatIntent | null;
  lastMetricFocus: MetricFocus;
  lastRange: BogotaPeriodRange | null;
  lastProduct: EntityRef | null;
  lastCategory: EntityRef | null;
  lastTable: EntityRef | null;
  lastWaiter: EntityRef | null;
  pendingClarification?: {
    kind: 'product' | 'category' | 'table' | 'waiter' | 'general';
    baseIntent: ChatIntent;
    baseMetricFocus: MetricFocus;
    baseRange: BogotaPeriodRange;
    candidates: EntityRef[];
  } | null;
}

export interface ChatMetricChip {
  label: string;
  value: string;
}

export interface AssistantChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  headline?: string;
  metrics?: ChatMetricChip[];
  limitations?: string[];
  resolvedPeriodLabel?: string;
  clarificationOptions?: string[];
  createdAtMs: number;
}

export interface AssistantChatQueryInput {
  question: string;
  context: ConversationContext;
  defaultRange: BogotaPeriodRange;
  restaurantId: string;
  restaurantName: string;
  orders: readonly OrderRecord[];
  products: readonly MenuProduct[];
  categories: readonly CategoryDefinition[];
  tables: readonly TableNode[];
  cashSessions: readonly CashSession[];
  nowMs?: number;
  isCloudLinked?: boolean;
  historyLoadedForRange?: boolean;
}

export interface AssistantChatReply {
  message: AssistantChatMessage;
  nextContext: ConversationContext;
}

export const INITIAL_CONVERSATION_CONTEXT: ConversationContext = {
  lastIntent: null,
  lastMetricFocus: 'both',
  lastRange: null,
  lastProduct: null,
  lastCategory: null,
  lastTable: null,
  lastWaiter: null,
  pendingClarification: null,
};

export const SUGGESTED_CHAT_QUESTIONS: readonly string[] = [
  '¿Cuánto vendí ayer?',
  '¿Qué productos vendí más esta semana?',
  '¿En qué horarios y días vendo más?',
  '¿Qué productos tienen poca salida?',
  '¿Qué mesa generó más ventas?',
  '¿Vendí más este mes que el mes pasado?',
];

export function createWelcomeChatMessage(
  restaurantName: string,
  nowMs = Date.now()
): AssistantChatMessage {
  return {
    id: `ast_welcome_${nowMs}`,
    role: 'assistant',
    headline: `Asistente de ${restaurantName || 'tu restaurante'}`,
    text: 'Pregúntame en lenguaje natural sobre tus ventas, platos más o menos vendidos, horarios pico, mesas, meseros, promociones o comparaciones entre períodos. Todo se calcula localmente con tus registros de Comandero.',
    limitations: [
      'Solo consulta datos registrados en Comandero (lectura únicamente; nunca modifica precios ni pedidos).',
    ],
    createdAtMs: nowMs,
  };
}

const SPANISH_MONTHS: Record<string, number> = {
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
};

// Matches getBogotaDateParts weekdayMonFirst (0=lun..6=dom)
const SPANISH_WEEKDAYS: Record<string, number> = {
  lunes: 0,
  martes: 1,
  miercoles: 2,
  jueves: 3,
  viernes: 4,
  sabado: 5,
  domingo: 6,
};

const STOP_WORDS = new Set([
  'el',
  'la',
  'los',
  'las',
  'un',
  'una',
  'unos',
  'unas',
  'de',
  'del',
  'al',
  'a',
  'en',
  'por',
  'para',
  'con',
  'sin',
  'y',
  'o',
  'que',
  'cual',
  'cuales',
  'como',
  'cuanto',
  'cuantos',
  'cuanta',
  'cuantas',
  'vendi',
  'vendio',
  'vendieron',
  'vendido',
  'vendidos',
  'vendida',
  'vendidas',
  'ventas',
  'venta',
  'fueron',
  'fue',
  'son',
  'es',
  'hay',
  'hubo',
  'tengo',
  'tiene',
  'tienen',
  'mi',
  'mis',
  'tu',
  'se',
  'me',
  'mas',
  'menos',
  'mejor',
  'peor',
  'hoy',
  'ayer',
  'anteayer',
  'semana',
  'mes',
  'ano',
  'dia',
  'dias',
  'pasado',
  'pasada',
  'anterior',
  'actual',
  'este',
  'esta',
  'ultimos',
  'ultimas',
  'dinero',
  'plata',
  'ingreso',
  'ingresos',
  'genero',
  'generaron',
  'genera',
  'producto',
  'productos',
  'plato',
  'platos',
  'mesa',
  'mesas',
  'mesero',
  'meseros',
  'categoria',
  'categorias',
]);

export function normalizeSpanishText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9:/\-\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stemSpanishToken(token: string): string {
  if (token.length <= 3) return token;
  if (token.endsWith('es') && token.length > 4) {
    // e.g. limonadas -> limonada, carnes -> carne, hamburguesas handled below
    if (token.endsWith('ces')) return token.slice(0, -3) + 'z';
    if (/(?:a|e|i|o|u)s$/.test(token)) return token.slice(0, -1);
    return token.slice(0, -2);
  }
  if (token.endsWith('s') && token.length > 3) {
    return token.slice(0, -1);
  }
  return token;
}

function tokenizeNormalized(norm: string): string[] {
  return norm
    .split(' ')
    .map((t) => t.trim())
    .filter(Boolean);
}

function buildCustomRange(
  startDate: string,
  endDate: string,
  label: string,
  nowMs: number
): BogotaPeriodRange {
  const todayStr = formatBogotaDateStr(nowMs);
  const clampedStart = startDate > todayStr ? todayStr : startDate;
  const clampedEnd = endDate > todayStr ? todayStr : endDate;
  const finalStart = clampedStart <= clampedEnd ? clampedStart : clampedEnd;
  const finalEnd = clampedStart <= clampedEnd ? clampedEnd : clampedStart;
  return {
    preset: 'custom',
    startDate: finalStart,
    endDate: finalEnd,
    startMs: bogotaStartOfDayMs(finalStart),
    endMs: Math.min(bogotaEndOfDayMs(finalEnd), nowMs),
    days: diffDaysInclusive(finalStart, finalEnd),
    label,
    rangeNormalized: false,
  };
}

function parseDmyOrIsoDate(rawToken: string): string | null {
  const isoMatch = rawToken.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    return isValidIsoDate(rawToken) ? rawToken : null;
  }
  const dmyMatch = rawToken.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = dmyMatch[2].padStart(2, '0');
    const year = dmyMatch[3];
    const iso = `${year}-${month}-${day}`;
    return isValidIsoDate(iso) ? iso : null;
  }
  return null;
}

export interface ParsedPeriodResult {
  range: BogotaPeriodRange | null;
  explicitMention: boolean;
  isComparisonTwoPeriods: boolean;
  error?: string;
}

export function extractPeriodFromSpanishQuery(
  normText: string,
  nowMs: number
): ParsedPeriodResult {
  const todayStr = formatBogotaDateStr(nowMs);
  const [todayYear, todayMonth] = todayStr.split('-').map(Number);
  const invalidPeriod = (error: string): ParsedPeriodResult => ({ range: null, explicitMention: true, isComparisonTwoPeriods: false, error });
  if (/\b(manana|pasado manana|proximo mes|proxima semana)\b/.test(normText)) return invalidPeriod('No hay ventas reales de fechas futuras. Indica un período ya transcurrido.');

  // Explicit comparison between two canonical periods like "este mes que el mes pasado" or "hoy vs ayer"
  const isComparisonTwoPeriods =
    /\b(mas|menos|mejor|peor|comparad|frente|versus|vs|respecto|diferencia)\b/.test(
      normText
    ) &&
    (/\b(este mes|mes actual)\b.*\b(mes pasado|mes anterior)\b/.test(normText) ||
      /\bhoy\b.*\bayer\b/.test(normText) ||
      /\besta semana\b.*\bsemana pasada\b/.test(normText));

  // If "este mes vs mes pasado", anchor primary period on current_month (so comparison compares vs previous)
  if (/\b(este mes|mes actual)\b/.test(normText)) {
    return {
      range: resolveBogotaPeriodRange('current_month', undefined, undefined, nowMs),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }

  if (/\b(el mes pasado|mes pasado|mes anterior)\b/.test(normText)) {
    return {
      range: resolveBogotaPeriodRange('previous_month', undefined, undefined, nowMs),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }

  if (/\bhoy\b/.test(normText)) {
    return {
      range: resolveBogotaPeriodRange('today', undefined, undefined, nowMs),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }

  if (/\b(anteayer|antier|antes de ayer)\b/.test(normText)) {
    const d = shiftBogotaDateStr(todayStr, -2);
    return {
      range: buildCustomRange(d, d, `Anteayer (${d})`, nowMs),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }

  if (/\bayer\b/.test(normText)) {
    return {
      range: resolveBogotaPeriodRange('yesterday', undefined, undefined, nowMs),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }

  const lastNDaysMatch = normText.match(/\bultim[oa]s?\s+(\d{1,2})\s+dias?\b/);
  if (lastNDaysMatch) {
    const n = Math.min(90, Math.max(1, Number(lastNDaysMatch[1])));
    if (n === 7) {
      return {
        range: resolveBogotaPeriodRange('last_7_days', undefined, undefined, nowMs),
        explicitMention: true,
        isComparisonTwoPeriods,
      };
    }
    if (n === 30) {
      return {
        range: resolveBogotaPeriodRange('last_30_days', undefined, undefined, nowMs),
        explicitMention: true,
        isComparisonTwoPeriods,
      };
    }
    const startDate = shiftBogotaDateStr(todayStr, -(n - 1));
    return {
      range: buildCustomRange(startDate, todayStr, `Últimos ${n} días`, nowMs),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }

  if (/\b(esta semana|en la semana)\b/.test(normText)) {
    const utcDay = new Date(`${todayStr}T12:00:00Z`).getUTCDay();
    const monFirst = (utcDay + 6) % 7;
    const monday = shiftBogotaDateStr(todayStr, -monFirst);
    return {
      range: buildCustomRange(
        monday,
        todayStr,
        `Esta semana (${monday} a ${todayStr})`,
        nowMs
      ),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }

  if (/\b(la semana pasada|semana pasada|semana anterior|ultima semana)\b/.test(normText)) {
    const utcDay = new Date(`${todayStr}T12:00:00Z`).getUTCDay();
    const monFirst = (utcDay + 6) % 7;
    const thisMonday = shiftBogotaDateStr(todayStr, -monFirst);
    const lastMonday = shiftBogotaDateStr(thisMonday, -7);
    const lastSunday = shiftBogotaDateStr(thisMonday, -1);
    return {
      range: buildCustomRange(
        lastMonday,
        lastSunday,
        `Semana pasada (${lastMonday} a ${lastSunday})`,
        nowMs
      ),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }

  if (/\bultimo mes\b/.test(normText)) {
    return {
      range: resolveBogotaPeriodRange('last_30_days', undefined, undefined, nowMs),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }

  // Reject invalid or future explicit dates instead of substituting today's sales.
  const rawDates = normText.split(/\s+/).filter(t => /^(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4})$/.test(t));
  const parsedDates = rawDates.map(parseDmyOrIsoDate);
  if (parsedDates.some(d => !d)) return invalidPeriod('La fecha indicada no es válida. Usa día/mes/año.');
  const dateTokens = parsedDates.filter((d): d is string => Boolean(d));
  if (dateTokens.some(d => d > todayStr)) return invalidPeriod('La fecha indicada todavía no ha ocurrido. Indica un período ya transcurrido.');
  if (dateTokens.length > 2) return invalidPeriod('Indica una fecha o un rango de dos fechas.');
  if (dateTokens.length === 2 && dateTokens[0] > dateTokens[1]) return invalidPeriod('La fecha inicial debe ser anterior o igual a la fecha final.');
  if (dateTokens.length >= 2) {
    return {
      range: buildCustomRange(
        dateTokens[0],
        dateTokens[1],
        `${dateTokens[0]} a ${dateTokens[1]}`,
        nowMs
      ),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }
  if (dateTokens.length === 1) {
    return {
      range: buildCustomRange(
        dateTokens[0],
        dateTokens[0],
        `Día ${dateTokens[0]}`,
        nowMs
      ),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }

  // Specific Spanish month name (e.g. "diciembre", "noviembre 2026", "en octubre")
  const monthRegex = new RegExp(
    `\\b(${Object.keys(SPANISH_MONTHS).join('|')})(?:\\s+(?:de\\s+)?(20\\d{2}))?\\b`
  );
  const monthMatch = normText.match(monthRegex);
  if (monthMatch) {
    const monthName = monthMatch[1];
    const m = SPANISH_MONTHS[monthName];
    const explicitYear = monthMatch[2] ? Number(monthMatch[2]) : null;
    const year =
      explicitYear ?? (m <= todayMonth ? todayYear : todayYear - 1);
    const prefix = `${year}-${String(m).padStart(2, '0')}`;
    const lastDayNum = new Date(Date.UTC(year, m, 0)).getUTCDate();
    const startDate = `${prefix}-01`;
    let endDate = `${prefix}-${String(lastDayNum).padStart(2, '0')}`;
    const capitalizedMonth = monthName[0].toUpperCase() + monthName.slice(1);
    let label = `${capitalizedMonth} ${year}`;
    if (year === todayYear && m === todayMonth) {
      endDate = todayStr;
      label = `${capitalizedMonth} ${year} (al ${todayStr})`;
    } else if (startDate > todayStr) {
      return invalidPeriod('El mes indicado aún no ha ocurrido. Elige un mes anterior o el actual.');
    }
    return {
      range: buildCustomRange(startDate, endDate, label, nowMs),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }

  // Most recent completed Saturday–Sunday, or the current weekend if it is underway.
  if (/\bfin de semana\b/.test(normText)) {
    const wd = new Date(`${todayStr}T12:00:00Z`).getUTCDay();
    const back = wd === 6 ? 0 : wd === 0 ? 1 : wd + 1;
    let saturday = shiftBogotaDateStr(todayStr, -back);
    if ((wd === 0 || wd === 6) && /\bfin de semana pasado\b/.test(normText)) saturday = shiftBogotaDateStr(saturday, -7);
    const sunday = shiftBogotaDateStr(saturday, 1);
    return { range: buildCustomRange(saturday, sunday, `Fin de semana (${saturday} a ${sunday > todayStr ? todayStr : sunday})`, nowMs), explicitMention: true, isComparisonTwoPeriods };
  }
  // Specific weekday (e.g. "el sabado", "el viernes pasado") when not asking "que dia" generally
  const weekdayRegex = new RegExp(
    `\\b(?:el\\s+)?(${Object.keys(SPANISH_WEEKDAYS).join('|')})(\\s+pasado)?\\b`
  );
  const wdMatch = normText.match(weekdayRegex);
  if (wdMatch) {
    const wdName = wdMatch[1];
    const targetMonFirst = SPANISH_WEEKDAYS[wdName];
    const utcDay = new Date(`${todayStr}T12:00:00Z`).getUTCDay();
    const todayMonFirst = (utcDay + 6) % 7;
    let backDays = (todayMonFirst - targetMonFirst + 7) % 7;
    if (backDays === 0 && wdMatch[2]) {
      backDays = 7;
    }
    const targetDate = shiftBogotaDateStr(todayStr, -backDays);
    const capitalized = wdName[0].toUpperCase() + wdName.slice(1);
    return {
      range: buildCustomRange(targetDate, targetDate, `${capitalized} (${targetDate})`, nowMs),
      explicitMention: true,
      isComparisonTwoPeriods,
    };
  }

  return { range: null, explicitMention: false, isComparisonTwoPeriods };
}

interface MatchCandidate {
  id: string;
  name: string;
  score: number;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scoreEntityName(normQuery: string, queryStems: string[], candidateName: string): number {
  const normCand = normalizeSpanishText(candidateName);
  if (!normCand) return 0;

  if (new RegExp(`\\b${escapeRegex(normCand)}\\b`).test(normQuery)) {
    return 100 + normCand.length;
  }

  const candTokens = tokenizeNormalized(normCand).filter((t) => !STOP_WORDS.has(t));
  if (candTokens.length === 0) return 0;
  const candStems = candTokens.map(stemSpanishToken);

  let matchedCount = 0;
  for (const cs of candStems) {
    if (cs.length < 3) {
      if (queryStems.includes(cs)) matchedCount += 1;
      continue;
    }
    if (queryStems.some((qs) => qs === cs || (qs.length >= 4 && (qs.includes(cs) || cs.includes(qs))))) {
      matchedCount += 1;
    }
  }

  if (matchedCount === 0) return 0;
  if (matchedCount === candStems.length) {
    return 80 + matchedCount * 5;
  }
  if (matchedCount >= 1 && candStems.length <= 3) {
    return 40 + matchedCount * 10;
  }
  return 0;
}

function matchBestEntity(
  normQuery: string,
  candidates: readonly EntityRef[]
): { exact: EntityRef | null; ambiguous: EntityRef[] } {
  const qTokens = tokenizeNormalized(normQuery).filter((t) => !STOP_WORDS.has(t));
  if (qTokens.length === 0) return { exact: null, ambiguous: [] };
  const qStems = qTokens.map(stemSpanishToken);

  const scored: MatchCandidate[] = [];
  for (const c of candidates) {
    const score = scoreEntityName(normQuery, qStems, c.name);
    if (score > 0) {
      scored.push({ id: c.id, name: c.name, score });
    }
  }
  if (scored.length === 0) return { exact: null, ambiguous: [] };

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  if (top.score >= 80) {
    const tiedTop = scored.filter((s) => s.score === top.score);
    if (tiedTop.length > 1) {
      return { exact: null, ambiguous: tiedTop.slice(0, 4).map(({ id, name }) => ({ id, name })) };
    }
    return { exact: { id: top.id, name: top.name }, ambiguous: [] };
  }

  // Partial overlap (score 40..79)
  const near = scored.filter((s) => top.score - s.score <= 10);
  if (near.length === 1) {
    return { exact: { id: near[0].id, name: near[0].name }, ambiguous: [] };
  }
  return {
    exact: null,
    ambiguous: near.slice(0, 4).map(({ id, name }) => ({ id, name })),
  };
}

function collectKnownProducts(
  restaurantId: string,
  products: readonly MenuProduct[],
  orders: readonly OrderRecord[]
): EntityRef[] {
  const byId = new Map<string, string>();
  for (const p of products) {
    if (p && p.restaurantId === restaurantId && !p.deleted && p.name.trim()) {
      byId.set(p.id, p.name.trim());
    }
  }
  for (const o of orders) {
    if (!o || o.restaurantId !== restaurantId || !Array.isArray(o.items)) continue;
    for (const it of o.items) {
      if (it && it.productId && it.productName && !byId.has(it.productId)) {
        byId.set(it.productId, it.productName.trim());
      }
    }
  }
  return Array.from(byId.entries()).map(([id, name]) => ({ id, name }));
}

function collectKnownTables(
  restaurantId: string,
  tables: readonly TableNode[],
  orders: readonly OrderRecord[]
): EntityRef[] {
  const byId = new Map<string, string>();
  for (const t of tables) {
    if (t && t.restaurantId === restaurantId && !t.deleted && t.kind === 'table' && t.name.trim()) {
      byId.set(t.id, t.name.trim());
    }
  }
  for (const o of orders) {
    if (o && o.restaurantId === restaurantId && o.tableId && o.tableName && !byId.has(o.tableId)) {
      byId.set(o.tableId, o.tableName.trim());
    }
  }
  return Array.from(byId.entries()).map(([id, name]) => ({ id, name }));
}

function collectKnownWaiters(restaurantId: string, orders: readonly OrderRecord[]): EntityRef[] {
  const byId = new Map<string, string>();
  for (const o of orders) {
    if (o && o.restaurantId === restaurantId && o.waiterId && o.waiterName && o.waiterName.trim()) {
      byId.set(o.waiterId, o.waiterName.trim());
    }
  }
  return Array.from(byId.entries()).map(([id, name]) => ({ id, name }));
}

function detectMetricFocus(normText: string): MetricFocus {
  const wantsUnits = /\b(cuantas?|unidades?|cantidad|uds?|porciones|veces)\b/.test(normText);
  const wantsMoney = /\b(dinero|plata|cuanto genero|ingresos?|factur|monto|pesos|cop|valor)\b/.test(
    normText
  );
  if (wantsUnits && !wantsMoney) return 'units';
  if (wantsMoney && !wantsUnits) return 'revenue';
  return 'both';
}

function isFollowUpQuery(normText: string): boolean {
  const words = tokenizeNormalized(normText);
  if (words.length <= 6 && /^(y|pero y|y en|y el|y la|y los|y las|y cuanto|y cuantas)\b/.test(normText)) {
    return true;
  }
  if (/^\b(cuantas fueron|cuantos fueron|y en dinero|y en plata|y cuanto generaron|y cuanto genero|y ayer|y hoy|y el mes pasado|y la semana pasada|y esta semana)\b/.test(normText)) {
    return true;
  }
  return false;
}

function detectOutOfScopeOrUnsupported(normText: string): 'unsupported_data' | 'out_of_scope' | null {
  if (
    /\b(margen por producto|utilidad por plato|costo unitario|costo de cada plato|ganancia neta por plato|cuanto gaste en|arriendo|nomina|servicios publicos|domicilios|reservas|fidelizacion)\b/.test(
      normText
    )
  ) {
    return 'unsupported_data';
  }
  if (
    /\b(clima|lluvia|temperatura|futbol|partido|seleccion|presidente|noticias|chiste|receta|horoscopo|dolar|bitcoin|capital de|quien gano|pelicula|musica|traduc)\b/.test(
      normText
    )
  ) {
    return 'out_of_scope';
  }
  return null;
}

function isGreetingOnly(normText: string): boolean {
  return /^(hola|buenos dias|buenas tardes|buenas noches|hey|saludos|gracias|muchas gracias|ok|listo|perfecto)$/.test(
    normText
  );
}

function rangeCovers(outer: BogotaPeriodRange, inner: BogotaPeriodRange): boolean {
  return outer.startMs <= inner.startMs && outer.endMs >= inner.endMs;
}

function formatPctDelta(deltaPct: number | null): string {
  if (deltaPct === null) return 'N/D';
  return `${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%`;
}

function buildPartialCaveatList(a: AdvancedRestaurantAnalytics): string[] {
  const list: string[] = [];
  if (a.dataCompleteness.isPotentiallyIncompleteHistory) {
    list.push(
      'Calculado con los pedidos disponibles en este dispositivo. Si operaste en otro equipo o días atrás, usa "Traer historial guardado" para ampliar el historial.'
    );
  }
  if (a.executive.paidOrdersCount > 0 && a.executive.paidOrdersCount < 5) {
    list.push(
      `Muestra pequeña (${a.executive.paidOrdersCount} pedido(s) pagado(s)): toma promedios y porcentajes como referencia.`
    );
  }
  return list;
}

export function interpretAndAnswerChatQuery(
  input: AssistantChatQueryInput
): AssistantChatReply {
  const nowMs = input.nowMs ?? Date.now();
  const rawQuestion = input.question.trim();
  const norm = normalizeSpanishText(rawQuestion);
  const msgBaseId = `ast_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;

  if (!norm) {
    return {
      nextContext: input.context,
      message: {
        id: msgBaseId,
        role: 'assistant',
        headline: '¿Qué te gustaría consultar?',
        text: 'Escribe una pregunta sobre tus ventas, productos, horarios pico, mesas, meseros, descuentos o comparaciones entre períodos.',
        createdAtMs: nowMs,
      },
    };
  }

  // 0. Check pending clarification resolution
  if (input.context.pendingClarification) {
    const pending = input.context.pendingClarification;
    const exact = pending.candidates.filter(c => normalizeSpanishText(c.name) === norm);
    const candidates = exact.length ? exact : pending.candidates.filter(c => normalizeSpanishText(c.name).includes(norm));
    if (candidates.length > 1) {
      return { nextContext: input.context, message: { id: msgBaseId, role: 'assistant', headline: 'Necesito que precises cuál', text: 'Hay varias coincidencias. Escribe el nombre completo de una opción.', clarificationOptions: candidates.map(c => c.name), resolvedPeriodLabel: pending.baseRange.label, createdAtMs: nowMs } };
    }
    const picked = candidates[0];
    if (picked) {
      const cleanCtx: ConversationContext = {
        ...input.context,
        pendingClarification: null,
        lastProduct: pending.kind === 'product' ? picked : input.context.lastProduct,
        lastCategory: pending.kind === 'category' ? picked : input.context.lastCategory,
        lastTable: pending.kind === 'table' ? picked : input.context.lastTable,
        lastWaiter: pending.kind === 'waiter' ? picked : input.context.lastWaiter,
      };
      return answerResolvedIntent({
        intent: pending.baseIntent,
        metricFocus: pending.baseMetricFocus,
        range: pending.baseRange,
        product: pending.kind === 'product' ? picked : null,
        category: pending.kind === 'category' ? picked : null,
        table: pending.kind === 'table' ? picked : null,
        waiter: pending.kind === 'waiter' ? picked : null,
        context: cleanCtx,
        input,
        nowMs,
        msgId: msgBaseId,
      });
    }
  }

  // 1. Greeting / thank-you
  if (isGreetingOnly(norm)) {
    const isThanks = /gracias/.test(norm);
    return {
      nextContext: { ...input.context, pendingClarification: null },
      message: {
        id: msgBaseId,
        role: 'assistant',
        headline: isThanks ? 'Con gusto' : 'Hola, estoy listo',
        text: isThanks
          ? 'Cuando necesites revisar ventas, platos, horarios o mesas, pregúntame por aquí.'
          : 'Puedes preguntarme, por ejemplo: "¿Cuánto vendí ayer?", "¿Cuál fue el producto más vendido esta semana?" o "¿En qué horario vendo más?".',
        createdAtMs: nowMs,
      },
    };
  }

  // 2. Domain & unsupported data checks
  const outScope = detectOutOfScopeOrUnsupported(norm);
  if (outScope === 'out_of_scope') {
    return {
      nextContext: { ...input.context, pendingClarification: null },
      message: {
        id: msgBaseId,
        role: 'assistant',
        headline: 'Consulta fuera del alcance del restaurante',
        text: 'Solo puedo responder preguntas basadas en los registros de Comandero de tu restaurante (ventas, pedidos, productos, horarios, mesas, meseros, promociones y descuentos). No tengo acceso a información externa ni temas generales.',
        createdAtMs: nowMs,
      },
    };
  }
  if (outScope === 'unsupported_data') {
    return {
      nextContext: { ...input.context, pendingClarification: null },
      message: {
        id: msgBaseId,
        role: 'assistant',
        headline: 'Dato no registrado en este módulo',
        text: 'En Comandero este asistente analiza ventas, unidades vendidas, precios de carta, horarios, mesas, meseros y descuentos, pero el catálogo no incluye costo unitario por plato ni descarga aquí los gastos operativos. Para registrar o revisar gastos y egresos, abre la pestaña "Gastos y rentabilidad · Pro".',
        limitations: [
          'No invento costos ni utilidades cuando el dato no existe en los registros.',
        ],
        createdAtMs: nowMs,
      },
    };
  }

  // 3. Parse period, entities, and metric focus
  const periodParsed = extractPeriodFromSpanishQuery(norm, nowMs);
  if (periodParsed.error) return { nextContext: input.context, message: { id: msgBaseId, role: 'assistant', headline: 'Revisa el período', text: periodParsed.error, createdAtMs: nowMs } };
  const followUp = isFollowUpQuery(norm);
  const resolvedRange =
    periodParsed.range ||
    (followUp && input.context.lastRange ? input.context.lastRange : input.defaultRange);
  const metricFocus = detectMetricFocus(norm);

  const knownProducts = collectKnownProducts(input.restaurantId, input.products, input.orders);
  const knownCategories: EntityRef[] = input.categories
    .filter((c) => c && c.name)
    .map((c) => ({ id: c.id, name: c.name }));
  const knownTables = collectKnownTables(input.restaurantId, input.tables, input.orders);
  const knownWaiters = collectKnownWaiters(input.restaurantId, input.orders);

  // Match entities only when not strictly asking for global rankings unless a concrete entity is named
  const prodMatch = matchBestEntity(norm, knownProducts);
  const catMatch = matchBestEntity(norm, knownCategories);
  const tableMatch = /\bmesa\b/.test(norm)
    ? matchBestEntity(norm, knownTables)
    : { exact: null, ambiguous: [] };
  const waiterMatch = matchBestEntity(norm, knownWaiters);
  if (waiterMatch.ambiguous.length >= 2 && !waiterMatch.exact && /\bmeseros?\b/.test(norm)) {
    return { nextContext: { ...input.context, pendingClarification: { kind: 'waiter', baseIntent: 'waiter_detail', baseMetricFocus: metricFocus, baseRange: resolvedRange, candidates: waiterMatch.ambiguous } }, message: { id: msgBaseId, role: 'assistant', headline: '¿Cuál mesero?', text: 'Encontré varios meseros coincidentes.', clarificationOptions: waiterMatch.ambiguous.map(c => c.name), resolvedPeriodLabel: resolvedRange.label, createdAtMs: nowMs } };
  }

  // Ambiguous product clarification
  if (prodMatch.ambiguous.length >= 2 && !prodMatch.exact) {
    const options = prodMatch.ambiguous.map((c) => c.name);
    return {
      nextContext: {
        ...input.context,
        pendingClarification: {
          kind: 'product',
          baseIntent: 'product_detail',
          baseMetricFocus: metricFocus,
          baseRange: resolvedRange,
          candidates: prodMatch.ambiguous,
        },
      },
      message: {
        id: msgBaseId,
        role: 'assistant',
        headline: 'Encontré varios productos similares',
        text: `¿Sobre cuál de estos productos quieres consultar en ${resolvedRange.label}?`,
        clarificationOptions: options,
        resolvedPeriodLabel: resolvedRange.label,
        createdAtMs: nowMs,
      },
    };
  }

  // Ambiguous table clarification (e.g. generic match)
  if (tableMatch.ambiguous.length >= 2 && !tableMatch.exact) {
    return {
      nextContext: {
        ...input.context,
        pendingClarification: {
          kind: 'table',
          baseIntent: 'table_detail',
          baseMetricFocus: metricFocus,
          baseRange: resolvedRange,
          candidates: tableMatch.ambiguous,
        },
      },
      message: {
        id: msgBaseId,
        role: 'assistant',
        headline: 'Varias mesas coinciden con tu consulta',
        text: '¿A cuál mesa te refieres exactamente?',
        clarificationOptions: tableMatch.ambiguous.map((t) => t.name),
        resolvedPeriodLabel: resolvedRange.label,
        createdAtMs: nowMs,
      },
    };
  }

  // 4. Intent Classification
  let intent: ChatIntent | null = null;
  let targetProduct = prodMatch.exact;
  let targetCategory = catMatch.exact;
  let targetTable = tableMatch.exact;
  let targetWaiter = waiterMatch.exact;

  const asksGlobalSummary = /\b(restaurante|negocio|todo|total general|todos los productos|en general)\b/.test(norm);

  if (
    followUp &&
    !asksGlobalSummary &&
    !targetProduct &&
    !targetCategory &&
    !targetTable &&
    !targetWaiter &&
    !periodParsed.isComparisonTwoPeriods &&
    (metricFocus === 'units' || metricFocus === 'revenue') &&
    input.context.lastIntent &&
    (input.context.lastProduct ||
      input.context.lastCategory ||
      input.context.lastTable ||
      input.context.lastWaiter)
  ) {
    intent = input.context.lastIntent;
    targetProduct = input.context.lastProduct;
    targetCategory = input.context.lastCategory;
    targetTable = input.context.lastTable;
    targetWaiter = input.context.lastWaiter;
  } else if (periodParsed.isComparisonTwoPeriods) {
    intent = 'comparison';
  } else if (
    /\b(poca salida|baja rotacion|menos vendido|menos vendidos|menor rotacion|sin ventas?|no se vende|no rotan|no tienen salida)\b/.test(
      norm
    )
  ) {
    intent = 'low_rotation';
  } else if (
    /\b(mas vendido|mas vendidos|que vendi mas|que se vendio mas|producto estrella|productos estrella|top productos|plato mas vendido|platos mas vendidos|favoritos)\b/.test(
      norm
    )
  ) {
    intent = 'best_products';
  } else if (
    /\b(horario|horarios|hora pico|horas pico|a que hora|mejor hora|peor hora|franja|mejor dia|que dia vendo|dias de la semana|semana)\b/.test(
      norm
    ) &&
    !targetProduct &&
    !/\b(esta semana|semana pasada|semana anterior|ultima semana)\b/.test(norm)
  ) {
    intent = 'peak_hours';
  } else if (/\b(horario|horarios|hora pico|horas pico|a que hora|mejor hora|peor hora|franja|mejor dia|que dia se vende mas|que dia vendo mas)\b/.test(norm)) {
    intent = 'peak_hours';
  } else if (/\b(cancelad[oa]s?|anulad[oa]s?|anulaciones|cancelaciones|cancelaron)\b/.test(norm)) {
    intent = 'cancellations';
  } else if (/\b(descuentos?|desconte|descontaron|rebajas?)\b/.test(norm)) {
    intent = 'discounts';
  } else if (/\b(promocion|promociones|promo|promos|oferta|ofertas|combo|combos)\b/.test(norm)) {
    intent = 'promotions';
  } else if (/\b(efectivo|nequi|daviplata|tarjeta|transferencia|medios? de pago|como pagaron|forma de pago)\b/.test(norm)) {
    intent = 'payment_methods';
  } else if (targetTable || /\b(mesas?|rotacion de mesa|tiempo promedio en mesa|tiempo en mesa)\b/.test(norm)) {
    intent = 'table_detail';
  } else if (targetWaiter || /\b(mesero|meseros|atendio|vendedor)\b/.test(norm)) {
    intent = 'waiter_detail';
  } else if (targetProduct) {
    intent = 'product_detail';
  } else if (targetCategory) {
    intent = 'category_detail';
  } else if (/\b(como va|resumen|diagnostico|alerta|alertas|recomendacion|recomendaciones|mejorar|oportunidad|oportunidades|salud)\b/.test(norm)) {
    intent = 'business_health';
  } else if (
    /\b(comparad|frente a|frente al|versus|vs|vendi mas|como voy contra)\b/.test(norm)
  ) {
    intent = 'comparison';
  } else if (
    /\b(cuanto vendi|ventas|vendi|ingresos?|factur|plata|pedidos?|ordenes|ticket|consumo promedio|total)\b/.test(
      norm
    )
  ) {
    intent = 'sales_summary';
  }

  // An unknown named product must not silently turn into a restaurant-wide sales total.
  if (!followUp && intent === 'sales_summary' && !targetProduct && !targetCategory && !targetTable && !targetWaiter && /\bcuant[oa]s?\s+([a-z]+)\s+vend[iemo]/.test(norm) && !/\bcuant[oa]s?\s+(pedidos?|ordenes?|unidades?|productos?|platos?|bebidas?|dinero|pesos|plata)\b/.test(norm)) {
    return { nextContext: input.context, message: { id: msgBaseId, role: 'assistant', headline: '¿Cuál producto?', text: 'No identifiqué el producto. Escribe su nombre tal como aparece en tu carta.', resolvedPeriodLabel: resolvedRange.label, createdAtMs: nowMs } };
  }

  // Follow-up resolution inheriting previous context
  if (!intent && followUp && input.context.lastIntent) {
    intent = input.context.lastIntent;
    if (!targetProduct && intent === 'product_detail') targetProduct = input.context.lastProduct;
    if (!targetCategory && intent === 'category_detail') targetCategory = input.context.lastCategory;
    if (!targetTable && intent === 'table_detail') targetTable = input.context.lastTable;
    if (!targetWaiter && intent === 'waiter_detail') targetWaiter = input.context.lastWaiter;
  } else if (
    followUp &&
    (metricFocus === 'units' || metricFocus === 'revenue') &&
    input.context.lastProduct &&
    !targetProduct
  ) {
    intent = 'product_detail';
    targetProduct = input.context.lastProduct;
  } else if (!intent && periodParsed.explicitMention) {
    // e.g. user wrote "¿Y el mes pasado?" or "Diciembre"
    if (input.context.lastIntent && input.context.lastIntent !== 'greeting' && input.context.lastIntent !== 'clarify') {
      intent = input.context.lastIntent;
      targetProduct = input.context.lastProduct;
      targetCategory = input.context.lastCategory;
      targetTable = input.context.lastTable;
      targetWaiter = input.context.lastWaiter;
    } else {
      intent = 'sales_summary';
    }
  }

  // If user asked about a product explicitly (e.g. "¿Cuantas pizzetas vendi?" where product doesn't exist in menu/orders)
  if (!intent) {
    const looksLikeProductQuestion = /\b(cuant[oa]s?\s+[a-z]{3,}|vendi\s+[a-z]{3,})\b/.test(norm);
    if (looksLikeProductQuestion) {
      return {
        nextContext: { ...input.context, pendingClarification: null },
        message: {
          id: msgBaseId,
          role: 'assistant',
          headline: 'No identifiqué ese producto en tu carta',
          text: `No encontré un producto coincidente en tu menú ni en los pedidos de ${resolvedRange.label}. Verifica el nombre exacto del plato o pregúntame "¿Qué productos vendí más?" para ver tu lista.`,
          resolvedPeriodLabel: resolvedRange.label,
          createdAtMs: nowMs,
        },
      };
    }

    return {
      nextContext: { ...input.context, pendingClarification: null },
      message: {
        id: msgBaseId,
        role: 'assistant',
        headline: '¿Me puedes dar un poco más de detalle?',
        text: 'No alcancé a identificar exactamente qué dato necesitas. Puedes preguntarme por ventas totales, productos más o menos vendidos, horarios pico, mesas, meseros, descuentos o comparaciones entre períodos.',
        clarificationOptions: [
          '¿Cuánto vendí hoy?',
          '¿Qué vendí más esta semana?',
          '¿En qué horarios vendo más?',
          '¿Qué mesa generó más ventas?',
        ],
        createdAtMs: nowMs,
      },
    };
  }

  return answerResolvedIntent({
    intent,
    metricFocus,
    range: resolvedRange,
    product: targetProduct,
    category: targetCategory,
    table: targetTable,
    waiter: targetWaiter,
    context: input.context,
    input,
    nowMs,
    msgId: msgBaseId,
  });
}

function answerResolvedIntent(params: {
  intent: ChatIntent;
  metricFocus: MetricFocus;
  range: BogotaPeriodRange;
  product: EntityRef | null;
  category: EntityRef | null;
  table: EntityRef | null;
  waiter: EntityRef | null;
  context: ConversationContext;
  input: AssistantChatQueryInput;
  nowMs: number;
  msgId: string;
}): AssistantChatReply {
  const { intent, metricFocus, range, product, category, table, waiter, input, nowMs, msgId } =
    params;

  const isRangeCoveredByLoadedHistory = Boolean(
    input.historyLoadedForRange && rangeCovers(input.defaultRange, range)
  );

  const analytics = computeAdvancedRestaurantAnalytics({
    restaurantId: input.restaurantId,
    restaurantName: input.restaurantName,
    orders: input.orders,
    products: input.products,
    categories: input.categories,
    tables: input.tables,
    cashSessions: input.cashSessions,
    range,
    nowMs,
    isCloudLinked: input.isCloudLinked,
    historyLoadedForRange: isRangeCoveredByLoadedHistory,
  });

  const ex = analytics.executive;
  const prod = analytics.products;
  const limitations = buildPartialCaveatList(analytics);

  const nextContext: ConversationContext = {
    lastIntent: intent,
    lastMetricFocus: metricFocus,
    lastRange: range,
    lastProduct: product ?? (intent === 'product_detail' ? input.context.lastProduct : null),
    lastCategory: category ?? (intent === 'category_detail' ? input.context.lastCategory : null),
    lastTable: table ?? (intent === 'table_detail' ? input.context.lastTable : null),
    lastWaiter: waiter ?? (intent === 'waiter_detail' ? input.context.lastWaiter : null),
    pendingClarification: null,
  };

  if (
    ex.paidOrdersCount === 0 &&
    intent !== 'cancellations' &&
    intent !== 'low_rotation'
  ) {
    const emptyText = analytics.dataCompleteness.isPotentiallyIncompleteHistory
      ? `No encontré pedidos pagados descargados en este dispositivo para ${range.label}. Si operaste en esas fechas, presiona "Traer historial guardado" arriba para revisar registros guardados en la nube.`
      : `No hay pedidos pagados registrados para ${range.label}.`;
    return {
      nextContext,
      message: {
        id: msgId,
        role: 'assistant',
        headline: `Sin ventas registradas en ${range.label}`,
        text: emptyText,
        metrics: [
          { label: 'Pedidos pagados', value: '0' },
          { label: 'Pedidos abiertos', value: String(ex.openPendingOrdersCount) },
          { label: 'Cancelados', value: String(ex.cancelledOrdersCount) },
        ],
        limitations,
        resolvedPeriodLabel: range.label,
        createdAtMs: nowMs,
      },
    };
  }

  switch (intent) {
    case 'sales_summary': {
      const compText =
        ex.comparison.hasPreviousData && ex.comparison.netSales.deltaPct !== null
          ? ` Frente al período equivalente anterior (${analytics.previousRange.label}), ${
              ex.comparison.netSales.deltaCop >= 0 ? 'subiste' : 'bajaste'
            } ${Math.abs(ex.comparison.netSales.deltaPct).toFixed(1)}% (${formatCOP(
              Math.abs(ex.comparison.netSales.deltaCop)
            )}).`
          : '';
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `Ventas de ${range.label}`,
          text: `En ${range.label} registraste ${formatCOP(
            ex.netSalesCop
          )} en ventas (sin impuestos ni propinas) a través de ${
            ex.paidOrdersCount
          } pedido(s) pagado(s), con un consumo promedio por pedido de ${formatCOP(
            ex.avgTicketNetCop
          )}. Con impuestos y propinas, el total cobrado fue ${formatCOP(
            ex.totalBilledCop
          )}.${compText}`,
          metrics: [
            { label: 'Ventas (sin imp./prop.)', value: formatCOP(ex.netSalesCop) },
            { label: 'Total cobrado', value: formatCOP(ex.totalBilledCop) },
            { label: 'Pedidos pagados', value: String(ex.paidOrdersCount) },
            { label: 'Consumo promedio', value: formatCOP(ex.avgTicketNetCop) },
          ],
          limitations,
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'comparison': {
      if (!ex.comparison.hasPreviousData || ex.comparison.netSales.deltaPct === null) {
        return {
          nextContext,
          message: {
            id: msgId,
            role: 'assistant',
            headline: `Comparación de ${range.label}`,
            text: `En ${range.label} sumas ${formatCOP(ex.netSalesCop)} en ${
              ex.paidOrdersCount
            } pedido(s), pero no hay suficientes pedidos pagados cargados en el período anterior (${
              analytics.previousRange.label
            }) para hacer una comparación justa.`,
            metrics: [
              { label: range.label, value: formatCOP(ex.netSalesCop) },
              { label: analytics.previousRange.label, value: 'Sin pedidos' },
            ],
            limitations,
            resolvedPeriodLabel: range.label,
            createdAtMs: nowMs,
          },
        };
      }
      const diff = ex.comparison.netSales.deltaCop;
      const pct = ex.comparison.netSales.deltaPct;
      const verdict = analytics.dataCompleteness.isPotentiallyIncompleteHistory
        ? `En los registros disponibles, la diferencia es ${formatCOP(diff)} (${pct.toFixed(1)}%); no confirma el resultado de todo el restaurante.`
        : diff > 0
          ? `Sí, vendiste ${formatCOP(diff)} más (+${pct.toFixed(1)}%)`
          : diff < 0
          ? `No, vendiste ${formatCOP(Math.abs(diff))} menos (${pct.toFixed(1)}%)`
          : 'Vendiste exactamente lo mismo';
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `${range.label} vs. ${analytics.previousRange.label}`,
          text: `${verdict} en ventas sin impuestos ni propinas: ${formatCOP(
            ex.netSalesCop
          )} (${ex.paidOrdersCount} pedidos) frente a ${formatCOP(
            ex.comparison.netSales.previous
          )} (${ex.comparison.previousPaidOrdersCount} pedidos) en ${
            analytics.previousRange.label
          }. El consumo promedio pasó de ${formatCOP(
            ex.comparison.avgTicketNet.previous
          )} a ${formatCOP(ex.avgTicketNetCop)}.`,
          metrics: [
            { label: range.label, value: formatCOP(ex.netSalesCop) },
            {
              label: analytics.previousRange.label,
              value: formatCOP(ex.comparison.netSales.previous),
            },
            { label: 'Diferencia', value: `${diff >= 0 ? '+' : ''}${formatCOP(diff)}` },
            { label: 'Variación %', value: formatPctDelta(pct) },
          ],
          limitations,
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'best_products': {
      const top3 = prod.topByQty.slice(0, 3);
      const top3Gross = top3.reduce((sum, p) => sum + p.grossLineSalesCop, 0);
      const report = generateSmartAssistantReport(analytics);
      const qa = answerQuickQuery('best_products', analytics, report);
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `Productos más vendidos (${range.label})`,
          text:
            top3.length > 0
              ? `Tus productos con mayor movimiento en ${range.label} fueron: ${top3
                  .map(
                    (p, idx) =>
                      `${idx + 1}. ${p.name} (${p.qty} uds., ${formatCOP(p.grossLineSalesCop)})`
                  )
                  .join('; ')}.${metricFocus === 'revenue' ? ` Estos productos sumaron ${formatCOP(top3Gross)} en ventas brutas de línea (antes de descuentos e impuestos).` : ''}`
              : qa.paragraphs.join(' '),
          metrics: qa.metrics,
          limitations: [...limitations, prod.lineRevenueNote],
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'low_rotation': {
      const report = generateSmartAssistantReport(analytics);
      const qa = answerQuickQuery('low_rotation', analytics, report);
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `Productos de poca salida (${range.label})`,
          text: qa.paragraphs.join(' '),
          metrics: qa.metrics,
          limitations,
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'product_detail': {
      const target = product || input.context.lastProduct;
      if (!target) {
        return {
          nextContext,
          message: {
            id: msgId,
            role: 'assistant',
            headline: '¿De qué producto quieres saber?',
            text: 'Indícame el nombre del plato o bebida para decirte cuántas unidades se vendieron y cuánto dinero generaron.',
            resolvedPeriodLabel: range.label,
            createdAtMs: nowMs,
          },
        };
      }
      const row = prod.allSold.find(
        (p) => p.productId === target.id
      );
      if (!row) {
        return {
          nextContext,
          message: {
            id: msgId,
            role: 'assistant',
            headline: `${target.name} en ${range.label}`,
            text: `No se registraron ventas de "${target.name}" en los pedidos cargados para ${range.label}.`,
            metrics: [
              { label: 'Unidades vendidas', value: '0' },
              { label: 'Ingreso bruto de línea', value: formatCOP(0) },
            ],
            limitations,
            resolvedPeriodLabel: range.label,
            createdAtMs: nowMs,
          },
        };
      }

      let bodyText = '';
      if (metricFocus === 'units') {
        bodyText = `En ${range.label} se vendieron ${row.qty} unidad(es) de "${row.name}" en ${row.ordersCount} pedido(s).`;
      } else if (metricFocus === 'revenue') {
        bodyText = `En ${range.label}, "${row.name}" generó ${formatCOP(
          row.grossLineSalesCop
        )} en ventas brutas de línea (${row.shareRevenuePct.toFixed(
          1
        )}% de tu carta), correspondientes a ${row.qty} unidad(es).`;
      } else {
        bodyText = `En ${range.label} vendiste ${row.qty} unidad(es) de "${row.name}" en ${row.ordersCount} pedido(s), generando ${formatCOP(
          row.grossLineSalesCop
        )} (${row.shareRevenuePct.toFixed(1)}% de las ventas de carta).`;
      }

      if (ex.comparison.hasPreviousData && row.previousQty > 0) {
        const diffQty = row.qty - row.previousQty;
        bodyText += ` Frente al período anterior (${row.previousQty} uds.), ${
          diffQty >= 0 ? 'subió' : 'bajó'
        } ${Math.abs(diffQty)} unidad(es).`;
      }

      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `${row.name} · ${range.label}`,
          text: bodyText,
          metrics: [
            { label: 'Unidades', value: `${row.qty} uds.` },
            { label: 'Ventas de línea', value: formatCOP(row.grossLineSalesCop) },
            { label: 'Pedidos con este plato', value: String(row.ordersCount) },
            { label: '% del menú', value: `${row.shareRevenuePct.toFixed(1)}%` },
          ],
          limitations: [
            ...limitations,
            'El valor por producto corresponde al precio de línea antes de descuentos globales e impuestos.',
          ],
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'category_detail': {
      const target = category || input.context.lastCategory;
      if (!target) {
        const topCat = prod.categories[0];
        return {
          nextContext,
          message: {
            id: msgId,
            role: 'assistant',
            headline: `Categorías en ${range.label}`,
            text: topCat
              ? `La categoría líder fue "${topCat.categoryName}" con ${formatCOP(
                  topCat.grossLineSalesCop
                )} (${topCat.sharePct.toFixed(1)}% de tu venta).`
              : `No hay ventas por categoría en ${range.label}.`,
            metrics: prod.categories.slice(0, 4).map((c) => ({
              label: c.categoryName,
              value: `${formatCOP(c.grossLineSalesCop)} (${c.sharePct.toFixed(1)}%)`,
            })),
            limitations,
            resolvedPeriodLabel: range.label,
            createdAtMs: nowMs,
          },
        };
      }

      const catRow = prod.categories.find(
        (c) => c.categoryId === target.id
      );
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `Categoría ${target.name} · ${range.label}`,
          text: catRow
            ? `En ${range.label}, la categoría "${catRow.categoryName}" sumó ${catRow.qty} unidad(es) por ${formatCOP(
                catRow.grossLineSalesCop
              )} (${catRow.sharePct.toFixed(1)}% de las ventas de carta).`
            : `No se registraron ventas en la categoría "${target.name}" durante ${range.label}.`,
          metrics: catRow
            ? [
                { label: 'Unidades', value: `${catRow.qty} uds.` },
                { label: 'Venta bruta línea', value: formatCOP(catRow.grossLineSalesCop) },
                { label: 'Participación', value: `${catRow.sharePct.toFixed(1)}%` },
              ]
            : [{ label: 'Unidades', value: '0' }],
          limitations,
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'peak_hours': {
      const peaks = analytics.peakHours;
      const bestDay = [...analytics.weekdays].sort((a, b) => b.netSalesCop - a.netSalesCop)[0];
      const lowWin = analytics.lowDemandWindows[0];
      const textParts: string[] = [];
      if (peaks.length > 0) {
        textParts.push(
          `Tu horario de mayor actividad en ${range.label} inicia a las ${peaks[0].label} (${formatCOP(
            peaks[0].netSalesCop
          )} en ${peaks[0].ordersCount} pedidos).`
        );
      }
      if (bestDay && bestDay.ordersCount > 0) {
        textParts.push(
          `El día con mayores ventas registradas fue ${bestDay.fullLabel} (${formatCOP(
            bestDay.netSalesCop
          )} en ${bestDay.ordersCount} pedidos).`
        );
      }
      if (!analytics.dataCompleteness.isPotentiallyIncompleteHistory && lowWin) {
        textParts.push(
          `La franja con menor movimiento dentro de tu operación fue ${lowWin.label} (${lowWin.ordersCount} pedidos).`
        );
      }
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `Horarios y días fuertes (${range.label})`,
          text:
            textParts.join(' ') ||
            `No hay suficiente actividad registrada por hora en ${range.label}.`,
          metrics: [
            ...peaks.slice(0, 2).map((h, i) => ({
              label: `Hora pico #${i + 1} (${h.label})`,
              value: `${formatCOP(h.netSalesCop)} · ${h.ordersCount} ped.`,
            })),
            ...(bestDay && bestDay.ordersCount > 0
              ? [
                  {
                    label: `Mejor día (${bestDay.fullLabel})`,
                    value: formatCOP(bestDay.netSalesCop),
                  },
                ]
              : []),
          ],
          limitations,
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'table_detail': {
      const target = table;
      if (target) {
        const row = analytics.service.allTables.find(
          (t) => t.tableId === target.id
        );
        return {
          nextContext,
          message: {
            id: msgId,
            role: 'assistant',
            headline: `${target.name} · ${range.label}`,
            text: row
              ? `${row.tableName} atendió ${row.ordersCount} pedido(s) pagado(s) en ${range.label}, generando ${formatCOP(
                  row.netSalesCop
                )} (consumo promedio ${formatCOP(row.avgTicketNetCop)})${
                  row.avgOpenToCloseMinutes !== null
                    ? ` y un tiempo promedio apertura-cierre de ${row.avgOpenToCloseMinutes} min.`
                    : '.'
                }`
              : `No hay pedidos pagados registrados en ${target.name} durante ${range.label}.`,
            metrics: row
              ? [
                  { label: 'Pedidos', value: String(row.ordersCount) },
                  { label: 'Ventas netas', value: formatCOP(row.netSalesCop) },
                  { label: 'Consumo promedio', value: formatCOP(row.avgTicketNetCop) },
                ]
              : [{ label: 'Pedidos', value: '0' }],
            limitations,
            resolvedPeriodLabel: range.label,
            createdAtMs: nowMs,
          },
        };
      }

      const topTables = analytics.service.topTablesByRevenue.slice(0, 3);
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `Desempeño por mesas (${range.label})`,
          text:
            topTables.length > 0
              ? `La mesa con mayores ventas en ${range.label} fue ${topTables[0].tableName} con ${formatCOP(
                  topTables[0].netSalesCop
                )} en ${topTables[0].ordersCount} pedido(s).${
                  analytics.service.avgOpenToCloseMinutes !== null
                    ? ` El tiempo promedio entre apertura y cierre de pedido fue ${analytics.service.avgOpenToCloseMinutes} min.`
                    : ''
                }`
              : `No hay pedidos pagados asociados a mesas en ${range.label}.`,
          metrics: topTables.map((t) => ({
            label: `${t.tableName} (${t.ordersCount} ped.)`,
            value: formatCOP(t.netSalesCop),
          })),
          limitations: [
            ...limitations,
            analytics.service.durationLabel,
          ],
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'waiter_detail': {
      const target = waiter;
      if (target) {
        const wRow = analytics.service.waiters.find(
          (w) => w.waiterId === target.id
        );
        return {
          nextContext,
          message: {
            id: msgId,
            role: 'assistant',
            headline: `Mesero ${target.name} · ${range.label}`,
            text: wRow
              ? `${wRow.waiterName} atendió ${wRow.ordersCount} pedido(s) pagado(s) en ${range.label}, por ${formatCOP(
                  wRow.netSalesCop
                )} (${wRow.sharePct.toFixed(1)}% de las ventas, promedio ${formatCOP(
                  wRow.avgTicketNetCop
                )}).`
              : `${target.name} no registra pedidos pagados en ${range.label}.`,
            metrics: wRow
              ? [
                  { label: 'Pedidos', value: String(wRow.ordersCount) },
                  { label: 'Ventas netas', value: formatCOP(wRow.netSalesCop) },
                  { label: 'Participación', value: `${wRow.sharePct.toFixed(1)}%` },
                ]
              : [{ label: 'Pedidos', value: '0' }],
            limitations,
            resolvedPeriodLabel: range.label,
            createdAtMs: nowMs,
          },
        };
      }
      const topW = analytics.service.waiters.slice(0, 3);
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `Ventas por mesero (${range.label})`,
          text:
            topW.length > 0
              ? `En ${range.label} lideró ${topW[0].waiterName} con ${formatCOP(
                  topW[0].netSalesCop
                )} en ${topW[0].ordersCount} pedido(s) (${topW[0].sharePct.toFixed(1)}%).`
              : `No hay ventas asignadas a meseros en ${range.label}.`,
          metrics: topW.map((w) => ({
            label: `${w.waiterName} (${w.ordersCount} ped.)`,
            value: formatCOP(w.netSalesCop),
          })),
          limitations,
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'promotions': {
      const p = analytics.promotions;
      if (p.promoOrdersCount === 0) {
        return {
          nextContext,
          message: {
            id: msgId,
            role: 'assistant',
            headline: `Promociones en ${range.label}`,
            text: `No se aplicaron promociones del menú en pedidos pagados durante ${range.label}.`,
            metrics: [{ label: 'Pedidos con promoción', value: '0' }],
            limitations,
            resolvedPeriodLabel: range.label,
            createdAtMs: nowMs,
          },
        };
      }
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `Promociones aplicadas (${range.label})`,
          text: `En ${range.label} hubo ${p.promoOrdersCount} pedido(s) con promoción (${p.promoShareOrdersPct.toFixed(
            1
          )}% del total), con ${formatCOP(
            p.totalPromoDiscountCop
          )} en descuentos otorgados. Consumo promedio con promoción: ${
            p.avgTicketWithPromoNetCop !== null
              ? formatCOP(p.avgTicketWithPromoNetCop)
              : 'N/D'
          } vs. sin promoción: ${
            p.avgTicketWithoutPromoNetCop !== null
              ? formatCOP(p.avgTicketWithoutPromoNetCop)
              : 'N/D'
          }.`,
          metrics: [
            { label: 'Pedidos con promo', value: `${p.promoOrdersCount} (${p.promoShareOrdersPct.toFixed(1)}%)` },
            { label: 'Descuentos por ofertas', value: formatCOP(p.totalPromoDiscountCop) },
          ],
          limitations: [...limitations, p.disclaimer],
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'discounts': {
      const discPct =
        ex.grossSalesCop > 0
          ? ((ex.discountsCop / ex.grossSalesCop) * 100).toFixed(1)
          : '0.0';
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `Descuentos concedidos (${range.label})`,
          text: `En ${range.label} concediste ${formatCOP(
            ex.discountsCop
          )} en descuentos (${discPct}% del subtotal de platos). De ese monto, ${formatCOP(
            analytics.promotions.totalPromoDiscountCop
          )} correspondieron a promociones configuradas en ${analytics.promotions.promoOrdersCount} pedido(s).`,
          metrics: [
            { label: 'Total descuentos', value: formatCOP(ex.discountsCop) },
            { label: '% del subtotal', value: `${discPct}%` },
            { label: 'Por promociones', value: formatCOP(analytics.promotions.totalPromoDiscountCop) },
          ],
          limitations,
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'cancellations': {
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `Cancelaciones en ${range.label}`,
          text: `En ${range.label} se registran ${ex.cancelledOrdersCount} pedido(s) cancelado(s) y ${ex.cancelledItemsCount} producto(s) anulado(s) en comandas.`,
          metrics: [
            { label: 'Pedidos cancelados', value: String(ex.cancelledOrdersCount) },
            { label: 'Ítems anulados', value: String(ex.cancelledItemsCount) },
            { label: 'Pedidos pagados', value: String(ex.paidOrdersCount) },
          ],
          limitations,
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'payment_methods': {
      const methods = ex.cashSeparation.paymentMethods;
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `Medios de pago (${range.label})`,
          text:
            methods.length > 0
              ? `El recaudo en ${range.label} se distribuyó así: ${methods
                  .map((m) => `${m.methodName} ${formatCOP(m.amountCop)} (${m.sharePct.toFixed(1)}%)`)
                  .join(' · ')}.`
              : `No hay pagos detallados en los pedidos de ${range.label}.`,
          metrics: methods.slice(0, 4).map((m) => ({
            label: m.methodName,
            value: `${formatCOP(m.amountCop)} (${m.sharePct.toFixed(1)}%)`,
          })),
          limitations,
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }

    case 'business_health':
    default: {
      const report = generateSmartAssistantReport(analytics);
      const alertsCount = report.alerts.length;
      const topRec = report.recommendations[0];
      const summary = [
        ...report.executiveSummaryParagraphs,
        alertsCount > 0
          ? `Alertas detectadas (${alertsCount}): ${report.alerts.map((a) => a.title).join('; ')}.`
          : '',
        topRec ? `Sugerencia principal: ${topRec.title} — ${topRec.suggestedAction}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      return {
        nextContext,
        message: {
          id: msgId,
          role: 'assistant',
          headline: `Resumen del negocio (${range.label})`,
          text: summary,
          metrics: [
            { label: 'Ventas (sin imp./prop.)', value: formatCOP(ex.netSalesCop) },
            { label: 'Pedidos pagados', value: String(ex.paidOrdersCount) },
            { label: 'Consumo promedio', value: formatCOP(ex.avgTicketNetCop) },
            { label: 'Alertas activas', value: String(alertsCount) },
          ],
          limitations,
          resolvedPeriodLabel: range.label,
          createdAtMs: nowMs,
        },
      };
    }
  }
}
