import type { AdvancedRestaurantAnalytics } from './advancedAnalytics';
import { formatCOP } from './currency';

export const ASSISTANT_THRESHOLDS = {
  MIN_ORDERS_FOR_DROP_ALERT: 5,
  SALES_DROP_PCT_THRESHOLD: -20,
  MIN_ORDERS_FOR_TICKET_ALERT: 5,
  TICKET_DROP_PCT_THRESHOLD: -15,
  MIN_ORDERS_FOR_ZERO_ROTATION_ALERT: 10,
  MIN_ORDERS_FOR_CANCELLATION_ALERT: 5,
  CANCELLATION_RATE_PCT_THRESHOLD: 15,
  MIN_ORDERS_FOR_CONCENTRATION_ALERT: 5,
  MIN_DISTINCT_PRODUCTS_FOR_CONCENTRATION: 4,
  TOP2_CONCENTRATION_PCT_THRESHOLD: 55,
  MIN_ORDERS_FOR_DISCOUNT_ALERT: 5,
  DISCOUNT_SHARE_PCT_THRESHOLD: 15,
  MIN_ORDERS_FOR_WEEKDAY_INSIGHT: 8,
  MIN_DAYS_FOR_WEEKDAY_INSIGHT: 5,
  MIN_ORDERS_FOR_COMBO_INSIGHT: 5,
} as const;

export type AssistantAlertSeverity = 'info' | 'warning' | 'attention';

export interface AssistantAlert {
  id: string;
  severity: AssistantAlertSeverity;
  title: string;
  thresholdRule: string;
  observedFinding: string;
  supportingData: string;
  suggestedAction: string;
  limitations: string;
}

export type RecommendationCategory =
  | 'horarios'
  | 'productos'
  | 'combos'
  | 'promociones'
  | 'ticket'
  | 'operacion'
  | 'rentabilidad';

export interface AssistantRecommendation {
  id: string;
  category: RecommendationCategory;
  title: string;
  finding: string;
  supportingData: string;
  suggestedAction: string;
  limitations: string;
}

export type QuickQueryId =
  | 'how_is_restaurant'
  | 'best_products'
  | 'peak_hours'
  | 'low_rotation'
  | 'promo_ideas'
  | 'sales_behavior'
  | 'improvement_opportunities';

export interface QuickQueryOption {
  id: QuickQueryId;
  question: string;
}

export const QUICK_QUERY_OPTIONS: readonly QuickQueryOption[] = [
  { id: 'how_is_restaurant', question: '¿Cómo va mi restaurante?' },
  { id: 'best_products', question: '¿Cuáles son mis mejores productos?' },
  { id: 'peak_hours', question: '¿En qué horarios vendo más?' },
  { id: 'low_rotation', question: '¿Qué productos tienen poca rotación?' },
  { id: 'promo_ideas', question: '¿Qué promociones podría evaluar?' },
  { id: 'sales_behavior', question: '¿Cómo se comportan mis ventas?' },
  { id: 'improvement_opportunities', question: '¿Qué oportunidades de mejora tengo?' },
];

export interface QuickQueryAnswer {
  id: QuickQueryId;
  question: string;
  headline: string;
  paragraphs: string[];
  metrics: { label: string; value: string }[];
  limitations: string[];
}

export interface SmartAssistantReport {
  generatedAtMs: number;
  rangeLabel: string;
  hasSufficientData: boolean;
  executiveSummaryParagraphs: string[];
  alerts: AssistantAlert[];
  recommendations: AssistantRecommendation[];
  globalLimitations: string[];
}

function buildGlobalLimitations(a: AdvancedRestaurantAnalytics): string[] {
  const list: string[] = [];
  if (a.dataCompleteness.isPotentiallyIncompleteHistory) {
    list.push(
      'Historial posiblemente parcial en este dispositivo: usa "Traer historial guardado" si requieres confirmar períodos anteriores.'
    );
  }
  list.push(
    'El catálogo no incluye costo unitario por plato; por ello el asistente evalúa volumen e ingresos brutos de línea sin afirmar margen individual por producto.'
  );
  if (!a.executive.expensesContext.available) {
    list.push(
      'Los gastos operativos y el costo de ventas no se descargan automáticamente en este módulo; consúltalos en "Gastos y rentabilidad · Pro".'
    );
  }
  if (a.executive.paidOrdersCount < 5) {
    list.push(
      `Muestra reducida (${a.executive.paidOrdersCount} pedidos pagados): interpreta porcentajes y promedios con cautela.`
    );
  }
  return list;
}

export function generateSmartAssistantReport(
  analytics: AdvancedRestaurantAnalytics
): SmartAssistantReport {
  const ex = analytics.executive;
  const comp = ex.comparison;
  const prod = analytics.products;
  const alerts: AssistantAlert[] = [];
  const recommendations: AssistantRecommendation[] = [];
  const globalLimitations = buildGlobalLimitations(analytics);
  const incompleteHistory = analytics.dataCompleteness.isPotentiallyIncompleteHistory;
  const partialCaveat = incompleteHistory
    ? 'Basado únicamente en pedidos disponibles localmente; puede omitir pedidos aún no descargados.'
    : 'Análisis calculado sobre los pedidos pagados disponibles en el rango seleccionado.';

  // 1. Automatic executive summary
  const executiveSummaryParagraphs: string[] = [];
  if (ex.paidOrdersCount === 0) {
    executiveSummaryParagraphs.push(
      `En ${analytics.range.label} no hay pedidos pagados registrados en los datos disponibles localmente.`
    );
    if (analytics.dataCompleteness.isPotentiallyIncompleteHistory) {
      executiveSummaryParagraphs.push(
        'Tu cuenta está sincronizada en la nube: si operaste en este rango desde otro dispositivo o en días anteriores, presiona "Traer historial guardado" antes de evaluar el desempeño.'
      );
    } else {
      executiveSummaryParagraphs.push(
        'Cuando registres pedidos pagados en este período, verás aquí el resumen automático, alertas y recomendaciones.'
      );
    }
  } else {
    let lead = `En ${analytics.range.label} registraste ${ex.paidOrdersCount} pedido(s) pagado(s) con ventas netas (sin impuestos ni propinas) de ${formatCOP(ex.netSalesCop)}, un total facturado de ${formatCOP(ex.totalBilledCop)} y un ticket promedio neto de ${formatCOP(ex.avgTicketNetCop)}.`;
    if (comp.hasPreviousData && comp.netSales.deltaPct !== null) {
      const dir = comp.netSales.deltaCop >= 0 ? 'por encima' : 'por debajo';
      const sign = comp.netSales.deltaPct >= 0 ? '+' : '';
      lead += ` En los registros disponibles, frente al período anterior (${analytics.previousRange.label}), las ventas netas están ${sign}${comp.netSales.deltaPct.toFixed(1)}% (${formatCOP(Math.abs(comp.netSales.deltaCop))} ${dir}).`;
    } else {
      lead += ` No hay suficientes pedidos pagados en el período equivalente anterior (${analytics.previousRange.label}) para comparar variaciones porcentuales.`;
    }
    executiveSummaryParagraphs.push(lead);

    if (prod.topByRevenue.length > 0 && analytics.peakHours.length > 0) {
      const star = prod.topByRevenue[0];
      const peak = analytics.peakHours[0];
      executiveSummaryParagraphs.push(
        `El producto con mayor ingreso bruto de línea fue "${star.name}" (${star.qty} uds., ${star.shareRevenuePct.toFixed(1)}% del ingreso de carta) y la franja horaria de mayor venta inició a las ${peak.label} (${formatCOP(peak.netSalesCop)} en ${peak.ordersCount} pedidos).`
      );
    }

    if (ex.discountsCop > 0 || ex.cancelledOrdersCount > 0 || ex.partialOrdersCount > 0) {
      const notes: string[] = [];
      if (ex.discountsCop > 0) notes.push(`descuentos por ${formatCOP(ex.discountsCop)}`);
      if (ex.cancelledOrdersCount > 0)
        notes.push(`${ex.cancelledOrdersCount} pedido(s) cancelado(s)`);
      if (ex.partialOrdersCount > 0)
        notes.push(
          `${ex.partialOrdersCount} pedido(s) con abono parcial abierto (${formatCOP(ex.partialPaidAmountCop)})`
        );
      executiveSummaryParagraphs.push(
        `En el detalle operativo también se registran ${notes.join(', ')}.`
      );
    }
  }

  // 2. Smart Alerts with explicit thresholds
  if (
    !incompleteHistory && comp.hasPreviousData &&
    comp.previousPaidOrdersCount >= ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_DROP_ALERT &&
    comp.netSales.deltaPct !== null &&
    comp.netSales.deltaPct <= ASSISTANT_THRESHOLDS.SALES_DROP_PCT_THRESHOLD
  ) {
    alerts.push({
      id: 'alert_sales_drop',
      severity: 'attention',
      title: 'Caída significativa en ventas netas frente al período anterior',
      thresholdRule: `Se activa cuando la variación de ventas netas es ≤ ${ASSISTANT_THRESHOLDS.SALES_DROP_PCT_THRESHOLD}% con al menos ${ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_DROP_ALERT} pedidos en el período base.`,
      observedFinding: `Las ventas netas bajaron ${Math.abs(comp.netSales.deltaPct).toFixed(1)}% frente a ${analytics.previousRange.label}.`,
      supportingData: `Actual: ${formatCOP(ex.netSalesCop)} (${ex.paidOrdersCount} pedidos) vs. Anterior: ${formatCOP(comp.netSales.previous)} (${comp.previousPaidOrdersCount} pedidos). Diferencia: ${formatCOP(comp.netSales.deltaCop)}.`,
      suggestedAction:
        'Revisa si hubo días sin operación, faltantes de historial descargado o cambios de tráfico en tus franjas fuertes.',
      limitations: partialCaveat,
    });
  }

  if (
    !incompleteHistory && comp.hasPreviousData &&
    ex.paidOrdersCount >= ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_TICKET_ALERT &&
    comp.previousPaidOrdersCount >= ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_TICKET_ALERT &&
    comp.avgTicketNet.deltaPct !== null &&
    comp.avgTicketNet.deltaPct <= ASSISTANT_THRESHOLDS.TICKET_DROP_PCT_THRESHOLD
  ) {
    alerts.push({
      id: 'alert_ticket_drop',
      severity: 'warning',
      title: 'Disminución relevante del ticket promedio neto',
      thresholdRule: `Se activa cuando el ticket promedio neto cae ≤ ${ASSISTANT_THRESHOLDS.TICKET_DROP_PCT_THRESHOLD}% con ≥ ${ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_TICKET_ALERT} pedidos en ambos períodos.`,
      observedFinding: `El ticket promedio neto descendió ${Math.abs(comp.avgTicketNet.deltaPct).toFixed(1)}% (${formatCOP(Math.abs(comp.avgTicketNet.deltaCop))} por pedido).`,
      supportingData: `Ticket actual: ${formatCOP(ex.avgTicketNetCop)} vs. Anterior: ${formatCOP(comp.avgTicketNet.previous)}.`,
      suggestedAction:
        'Evalúa si aumentaron los pedidos individuales rápidos o si disminuyó la venta de acompañamientos y bebidas junto al plato principal.',
      limitations:
        'Un menor ticket promedio no siempre es negativo si creció el volumen de pedidos rápidos; contrasta con el total de pedidos.',
    });
  }

  if (
    !incompleteHistory && ex.paidOrdersCount >= ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_ZERO_ROTATION_ALERT &&
    prod.zeroRotationAvailable.length > 0
  ) {
    const sampleNames = prod.zeroRotationAvailable
      .slice(0, 4)
      .map((p) => p.name)
      .join(', ');
    alerts.push({
      id: 'alert_zero_rotation',
      severity: 'info',
      title: 'Productos disponibles en carta sin ventas en el período',
      thresholdRule: `Se activa cuando hay productos disponibles sin unidades vendidas y el período suma ≥ ${ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_ZERO_ROTATION_ALERT} pedidos pagados.`,
      observedFinding: `${prod.zeroRotationAvailable.length} producto(s) activo(s) del menú no registraron ventas en ${analytics.range.label}.`,
      supportingData: `Ejemplos: ${sampleNames}${prod.zeroRotationAvailable.length > 4 ? ` y ${prod.zeroRotationAvailable.length - 4} más` : ''}. Base observada: ${ex.paidOrdersCount} pedidos pagados.`,
      suggestedAction:
        'Verifica visibilidad en carta y menú QR, ajusta descripción o evalúa rotar o pausar temporalmente los ítems que no roten para simplificar inventario.',
      limitations: partialCaveat,
    });
  }

  const totalClosedOrCancelled = ex.paidOrdersCount + ex.cancelledOrdersCount;
  const cancelledOrderPct =
    totalClosedOrCancelled > 0
      ? Math.round((ex.cancelledOrdersCount / totalClosedOrCancelled) * 1000) / 10
      : 0;
  const totalOrderedUnits = ex.unitsSold + ex.cancelledItemsCount;
  const cancelledItemPct =
    totalOrderedUnits > 0
      ? Math.round((ex.cancelledItemsCount / totalOrderedUnits) * 1000) / 10
      : 0;

  if (
    totalClosedOrCancelled >= ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_CANCELLATION_ALERT &&
    (cancelledOrderPct >= ASSISTANT_THRESHOLDS.CANCELLATION_RATE_PCT_THRESHOLD ||
      cancelledItemPct >= ASSISTANT_THRESHOLDS.CANCELLATION_RATE_PCT_THRESHOLD)
  ) {
    alerts.push({
      id: 'alert_cancellations',
      severity: 'attention',
      title: 'Tasa de cancelaciones elevada en el período',
      thresholdRule: `Se activa cuando pedidos cancelados o ítems anulados alcanzan ≥ ${ASSISTANT_THRESHOLDS.CANCELLATION_RATE_PCT_THRESHOLD}% con al menos ${ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_CANCELLATION_ALERT} pedidos totales.`,
      observedFinding: `Se registran ${ex.cancelledOrdersCount} pedido(s) cancelado(s) (${cancelledOrderPct.toFixed(1)}%) y ${ex.cancelledItemsCount} ítem(s) cancelado(s) (${cancelledItemPct.toFixed(1)}%).`,
      supportingData: `Pedidos pagados: ${ex.paidOrdersCount} · Pedidos cancelados: ${ex.cancelledOrdersCount} · Unidades vendidas: ${ex.unitsSold} · Ítems anulados: ${ex.cancelledItemsCount}.`,
      suggestedAction:
        'Revisa con cocina y meseros si las anulaciones se deben a platos agotados no marcados en carta o errores al tomar la comanda.',
      limitations:
        'Las cancelaciones en borrador no representan pérdida directa de dinero cobrado, pero sí fricción operativa.',
    });
  }

  if (
    ex.paidOrdersCount >= ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_CONCENTRATION_ALERT &&
    prod.allSold.length >= ASSISTANT_THRESHOLDS.MIN_DISTINCT_PRODUCTS_FOR_CONCENTRATION &&
    prod.topByRevenue.length >= 2
  ) {
    const top2Share =
      Math.round(
        (prod.topByRevenue[0].shareRevenuePct + prod.topByRevenue[1].shareRevenuePct) * 10
      ) / 10;
    if (top2Share >= ASSISTANT_THRESHOLDS.TOP2_CONCENTRATION_PCT_THRESHOLD) {
      alerts.push({
        id: 'alert_concentration',
        severity: 'info',
        title: 'Alta concentración de ingresos en dos productos',
        thresholdRule: `Se activa cuando los 2 productos principales superan ${ASSISTANT_THRESHOLDS.TOP2_CONCENTRATION_PCT_THRESHOLD}% del ingreso bruto de carta (≥ ${ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_CONCENTRATION_ALERT} pedidos y ≥ ${ASSISTANT_THRESHOLDS.MIN_DISTINCT_PRODUCTS_FOR_CONCENTRATION} productos vendidos).`,
        observedFinding: `"${prod.topByRevenue[0].name}" y "${prod.topByRevenue[1].name}" concentran ${top2Share.toFixed(1)}% de las ventas brutas de línea.`,
      supportingData: `${prod.topByRevenue[0].name}: ${prod.topByRevenue[0].shareRevenuePct.toFixed(1)}% (${formatCOP(prod.topByRevenue[0].grossLineSalesCop)}) · ${prod.topByRevenue[1].name}: ${prod.topByRevenue[1].shareRevenuePct.toFixed(1)}% (${formatCOP(prod.topByRevenue[1].grossLineSalesCop)}).`,
        suggestedAction:
          'Asegura disponibilidad prioritaria de insumos para estos dos platos y promueve complementos para diversificar el ingreso por cuenta.',
        limitations:
          'Participación medida sobre valor bruto de línea antes de descuentos globales; no refleja rentabilidad neta al no contar con costo unitario.',
      });
    }
  }

  const discountRatePct =
    ex.grossSalesCop > 0 ? Math.round((ex.discountsCop / ex.grossSalesCop) * 1000) / 10 : 0;
  if (
    ex.paidOrdersCount >= ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_DISCOUNT_ALERT &&
    discountRatePct >= ASSISTANT_THRESHOLDS.DISCOUNT_SHARE_PCT_THRESHOLD
  ) {
    alerts.push({
      id: 'alert_high_discounts',
      severity: 'warning',
      title: 'Descuentos altos respecto al subtotal de carta',
      thresholdRule: `Se activa cuando los descuentos totales alcanzan ≥ ${ASSISTANT_THRESHOLDS.DISCOUNT_SHARE_PCT_THRESHOLD}% del subtotal bruto con ≥ ${ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_DISCOUNT_ALERT} pedidos.`,
      observedFinding: `Los descuentos representan ${discountRatePct.toFixed(1)}% de las ventas brutas de ítems (${formatCOP(ex.discountsCop)} de ${formatCOP(ex.grossSalesCop)}).`,
      supportingData: `Pedidos con promoción: ${analytics.promotions.promoOrdersCount} (${formatCOP(analytics.promotions.totalPromoDiscountCop)}) · Descuentos totales aplicados: ${formatCOP(ex.discountsCop)}.`,
      suggestedAction:
        'Audita descuentos manuales vs. promociones configuradas para validar que no estén erosionando tus ingresos en horas pico sin necesidad.',
      limitations:
        'Sin costo unitario por producto no es posible determinar si los descuentos mantienen margen positivo.',
    });
  }

  // 3. Actionable Data-Backed Recommendations
  if (ex.paidOrdersCount >= 3 && analytics.peakHours.length > 0) {
    const p1 = analytics.peakHours[0];
    const peakList = analytics.peakHours
      .map((p) => `${p.label} (${formatCOP(p.netSalesCop)}, ${p.ordersCount} ped.)`)
      .join(' · ');
    recommendations.push({
      id: 'rec_peak_hours',
      category: 'horarios',
      title: `Refuerza alistamiento antes de tu franja pico (${p1.label})`,
      finding: `Tu mayor concentración de demanda en hora Colombia ocurre alrededor de las ${p1.label}, acumulando ${formatCOP(p1.netSalesCop)} netos en ${p1.ordersCount} pedidos.`,
      supportingData: `Top franjas horarias: ${peakList}.`,
      suggestedAction:
        'Adelanta mise en place en cocina y garantiza disponibilidad de tus platos Clase A justo antes de estas horas para reducir tiempos de entrega.',
      limitations: partialCaveat,
    });
  }

  if (!incompleteHistory && analytics.lowDemandWindows.length > 0 && ex.paidOrdersCount >= 5) {
    const lowest = analytics.lowDemandWindows[0];
    recommendations.push({
      id: 'rec_low_demand',
      category: 'horarios',
      title: `Oportunidad para activar demanda en franja baja (${lowest.label})`,
      finding: `Dentro de tu horario operativo observado se identifica una franja de menor movimiento entre ${lowest.label}.`,
      supportingData: `En esa ventana se registraron ${lowest.ordersCount} pedidos y ${formatCOP(lowest.netSalesCop)} netos (${formatCOP(lowest.avgHourlySalesCop)}/hora promedio).`,
      suggestedAction:
        'Puedes evaluar en "Tu carta > Promociones y combos" una oferta horaria acotada exclusivamente para esa franja con platos de preparación rápida.',
      limitations:
        'Verifica primero si la franja corresponde a un horario en el que el restaurante estuvo cerrado o con atención parcial.',
    });
  }

  if (prod.allSold.length > 0) {
    const classA = prod.allSold.filter((p) => p.abcClass === 'A');
    const star = prod.topByRevenue[0];
    recommendations.push({
      id: 'rec_star_products',
      category: 'productos',
      title: `Protege tus productos motor (${classA.length} en clasificación A)`,
      finding: `"${star.name}" lidera la facturación de carta con ${star.qty} unidades vendidas (${star.shareRevenuePct.toFixed(1)}% del ingreso bruto de ítems).`,
      supportingData: `Los productos clase A (${classA.map((c) => c.name).slice(0, 3).join(', ')}) explican hasta el ~80% de las ventas brutas registradas (${formatCOP(prod.totalLineGrossCop)}).`,
      suggestedAction:
        'Destácalos en los primeros lugares del menú QR y revisa su rotación semanal para evitar quiebres de stock en días fuertes.',
      limitations: prod.lineRevenueNote,
    });
  }

  if (
    ex.paidOrdersCount >= ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_COMBO_INSIGHT &&
    prod.coOccurrences.length > 0
  ) {
    const topPair = prod.coOccurrences[0];
    recommendations.push({
      id: 'rec_combo_cooccurrence',
      category: 'combos',
      title: `Evalúa un combo con "${topPair.productAName}" + "${topPair.productBName}"`,
      finding: `Ambos productos aparecen juntos de forma natural en ${topPair.togetherOrdersCount} pedido(s) pagado(s) (${topPair.supportPct.toFixed(1)}% de las órdenes del período).`,
      supportingData: `Co-ocurrencia observada: ${topPair.togetherOrdersCount} de ${ex.paidOrdersCount} pedidos pagados.`,
      suggestedAction:
        'Si buscas elevar el ticket o acelerar decisiones en mesa, puedes probar crear un combo opcional con este par y comparar su adopción en el próximo período.',
      limitations:
        'La co-ocurrencia muestra qué se pide junto con frecuencia, no el margen combinado de ambos productos.',
    });
  }

  if (
    !incompleteHistory && ex.paidOrdersCount >= ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_ZERO_ROTATION_ALERT &&
    (prod.zeroRotationAvailable.length > 0 || prod.lowestRotation.length > 0)
  ) {
    const zeroCount = prod.zeroRotationAvailable.length;
    const lowItem = prod.lowestRotation[0];
    recommendations.push({
      id: 'rec_low_rotation',
      category: 'productos',
      title: 'Depura o impulsa referencias de baja rotación',
      finding:
        zeroCount > 0
          ? `Tienes ${zeroCount} producto(s) disponibles sin ventas y productos con rotación mínima como "${lowItem?.name || ''}".`
          : `El producto con menor rotación entre los vendidos fue "${lowItem.name}" (${lowItem.qty} ud.).`,
      supportingData:
        zeroCount > 0
          ? `Sin ventas: ${prod.zeroRotationAvailable.slice(0, 3).map((z) => z.name).join(', ')}. Menor venta activa: ${lowItem ? `${lowItem.name} (${lowItem.qty} ud.)` : 'N/A'}.`
          : `Menor rotación vendida: ${lowItem.name} (${lowItem.qty} uds., ${formatCOP(lowItem.grossLineSalesCop)}).`,
      suggestedAction:
        'Revisa si requieren mejor fotografía/ubicación en carta, ajuste de porción o pausa temporal para evitar desperdicios.',
      limitations:
        'Un plato nuevo o de fin de semana puede aparecer con baja rotación si el rango analizado es corto.',
    });
  }

  if (analytics.promotions.promoOrdersCount >= 2 && analytics.promotions.nonPromoOrdersCount >= 2) {
    const pStats = analytics.promotions;
    const diff = pStats.avgTicketDifferenceCop || 0;
    recommendations.push({
      id: 'rec_promo_review',
      category: 'promociones',
      title: 'Evalúa el comportamiento de pedidos con promoción',
      finding: `${pStats.promoOrdersCount} de ${ex.paidOrdersCount} pedidos (${pStats.promoShareOrdersPct.toFixed(1)}%) usaron una promoción del menú.`,
      supportingData: `Ticket neto con promoción: ${formatCOP(pStats.avgTicketWithPromoNetCop || 0)} vs. sin promoción: ${formatCOP(pStats.avgTicketWithoutPromoNetCop || 0)} (diferencia: ${diff >= 0 ? '+' : ''}${formatCOP(diff)}). Descuentos por ofertas: ${formatCOP(pStats.totalPromoDiscountCop)}.`,
      suggestedAction:
        'Revisa qué ofertas atraen más órdenes y valida si se concentran en franjas bajas o en horarios donde ya vendes a capacidad plena.',
      limitations: analytics.promotions.disclaimer,
    });
  }

  if (
    ex.paidOrdersCount >= ASSISTANT_THRESHOLDS.MIN_ORDERS_FOR_WEEKDAY_INSIGHT &&
    analytics.range.days >= ASSISTANT_THRESHOLDS.MIN_DAYS_FOR_WEEKDAY_INSIGHT
  ) {
    const activeDays = analytics.weekdays.filter((w) => w.ordersCount > 0);
    if (activeDays.length >= 3) {
      const sortedDays = [...activeDays].sort((a, b) => b.netSalesCop - a.netSalesCop);
      const bestDay = sortedDays[0];
      const slowDay = sortedDays[sortedDays.length - 1];
      recommendations.push({
        id: 'rec_weekday_balance',
        category: 'operacion',
        title: `Diferencia marcada entre ${bestDay.fullLabel} y ${slowDay.fullLabel}`,
        finding: `${bestDay.fullLabel} concentra el mejor desempeño semanal (${formatCOP(bestDay.netSalesCop)}) frente a ${slowDay.fullLabel} (${formatCOP(slowDay.netSalesCop)}).`,
        supportingData: `${bestDay.fullLabel}: ${bestDay.ordersCount} pedidos (ticket ${formatCOP(bestDay.avgTicketNetCop)}) vs. ${slowDay.fullLabel}: ${slowDay.ordersCount} pedidos (ticket ${formatCOP(slowDay.avgTicketNetCop)}).`,
        suggestedAction:
          `Planifica compras y turnos de personal priorizando ${bestDay.fullLabel}, y evalúa acciones puntuales para dinamizar ${slowDay.fullLabel} si opera con normalidad.`,
        limitations:
          'Solo contempla los días con actividad registrada dentro del rango consultado.',
      });
    }
  }

  if (
    ex.expensesContext.available &&
    ex.expensesContext.estimatedOperatingProfitCop !== null
  ) {
    recommendations.push({
      id: 'rec_operating_profit',
      category: 'rentabilidad',
      title:
        ex.expensesContext.estimatedOperatingProfitCop >= 0
          ? 'Seguimiento de margen operativo estimado'
          : 'Resultado operativo estimado negativo en el período',
      finding: `Con gastos registrados de ${formatCOP(ex.expensesContext.expensesCop || 0)} y costo de insumos de ${formatCOP(ex.expensesContext.costOfGoodsSoldCop || 0)}, el resultado operativo estimado es ${formatCOP(ex.expensesContext.estimatedOperatingProfitCop)}.`,
      supportingData: `Ventas netas: ${formatCOP(ex.netSalesCop)}${ex.expensesContext.marginPct !== null ? ` · Margen operativo estimado: ${ex.expensesContext.marginPct.toFixed(1)}%` : ''}.`,
      suggestedAction:
        'Contrasta el resultado en "Gastos y rentabilidad · Pro" revisando las categorías de gasto con mayor peso mensual.',
      limitations: ex.expensesContext.note,
    });
  }

  return {
    generatedAtMs: analytics.generatedAtMs,
    rangeLabel: analytics.range.label,
    hasSufficientData: ex.paidOrdersCount >= 3,
    executiveSummaryParagraphs,
    alerts,
    recommendations,
    globalLimitations,
  };
}

export function answerQuickQuery(
  queryId: QuickQueryId,
  analytics: AdvancedRestaurantAnalytics,
  report?: SmartAssistantReport
): QuickQueryAnswer {
  const r = report || generateSmartAssistantReport(analytics);
  const ex = analytics.executive;
  const prod = analytics.products;
  const option = QUICK_QUERY_OPTIONS.find((q) => q.id === queryId) || QUICK_QUERY_OPTIONS[0];
  const limitations = [...r.globalLimitations];
  if (analytics.dataCompleteness.isPotentiallyIncompleteHistory) limitations.push('No interpretes la ausencia de alertas como ausencia de problemas: algunas alertas se omiten por cobertura no confirmada.');

  if (ex.paidOrdersCount === 0) {
    return {
      id: queryId,
      question: option.question,
      headline: `Sin pedidos pagados en ${analytics.range.label}`,
      paragraphs: [
        `No existen pedidos pagados cargados en este dispositivo para ${analytics.range.label}.`,
        analytics.dataCompleteness.isPotentiallyIncompleteHistory
          ? 'Presiona "Traer historial guardado" si sincronizas con la nube y deseas consultar fechas anteriores.'
          : 'Registra o selecciona otro período para obtener respuestas basadas en ventas reales.',
      ],
      metrics: [
        { label: 'Pedidos pagados', value: '0' },
        { label: 'Pedidos abiertos', value: String(ex.openPendingOrdersCount) },
        { label: 'Cancelados', value: String(ex.cancelledOrdersCount) },
      ],
      limitations,
    };
  }

  switch (queryId) {
    case 'how_is_restaurant': {
      const deltaTxt =
        ex.comparison.hasPreviousData && ex.comparison.netSales.deltaPct !== null
          ? `${ex.comparison.netSales.deltaPct >= 0 ? '+' : ''}${ex.comparison.netSales.deltaPct.toFixed(1)}% vs. ${analytics.previousRange.label}`
          : 'Sin base comparativa suficiente';
      return {
        id: queryId,
        question: option.question,
        headline: `Resumen de desempeño para ${analytics.range.label}`,
        paragraphs: r.executiveSummaryParagraphs,
        metrics: [
          { label: 'Ventas netas (sin imp./propina)', value: formatCOP(ex.netSalesCop) },
          { label: 'Variación período anterior', value: deltaTxt },
          { label: 'Pedidos pagados', value: String(ex.paidOrdersCount) },
          { label: 'Ticket promedio neto', value: formatCOP(ex.avgTicketNetCop) },
        ],
        limitations,
      };
    }

    case 'best_products': {
      const topRev = prod.topByRevenue.slice(0, 5);
      const topQty = prod.topByQty.slice(0, 3);
      return {
        id: queryId,
        question: option.question,
        headline: `Líderes de carta en ${analytics.range.label}`,
        paragraphs: [
          topRev.length > 0
            ? `Por ingreso bruto de línea lideran: ${topRev
                .map(
                  (p, i) =>
                    `${i + 1}. ${p.name} (${formatCOP(p.grossLineSalesCop)}, ${p.shareRevenuePct.toFixed(1)}%, Clase ${p.abcClass})`
                )
                .join('; ')}.`
            : 'No hay productos vendidos registrados.',
          topQty.length > 0
            ? `Por cantidad de unidades destacan: ${topQty
                .map((p) => `${p.name} (${p.qty} uds.)`)
                .join(', ')}.`
            : '',
        ].filter(Boolean),
        metrics: topRev.slice(0, 4).map((p) => ({
          label: `${p.name} (Clase ${p.abcClass})`,
          value: `${p.qty} uds · ${formatCOP(p.grossLineSalesCop)}`,
        })),
        limitations,
      };
    }

    case 'peak_hours': {
      const peaks = analytics.peakHours;
      const bestDay = [...analytics.weekdays].sort((a, b) => b.netSalesCop - a.netSalesCop)[0];
      return {
        id: queryId,
        question: option.question,
        headline: 'Franjas de mayor venta (hora Colombia)',
        paragraphs: [
          peaks.length > 0
            ? `Tus horas con mayor venta neta son: ${peaks
                .map(
                  (h) =>
                    `${h.label} (${formatCOP(h.netSalesCop)} en ${h.ordersCount} pedidos, ticket ${formatCOP(h.avgTicketNetCop)})`
                )
                .join(' · ')}.`
            : 'No hay suficientes datos horarios.',
          bestDay && bestDay.ordersCount > 0
            ? `Por día de la semana, ${bestDay.fullLabel} registra ${formatCOP(bestDay.netSalesCop)} en ${bestDay.ordersCount} pedidos.`
            : '',
        ].filter(Boolean),
        metrics: peaks.map((h, idx) => ({
          label: `Hora pico #${idx + 1} (${h.label})`,
          value: `${formatCOP(h.netSalesCop)} · ${h.ordersCount} ped.`,
        })),
        limitations,
      };
    }

    case 'low_rotation': {
      const zeroCount = prod.zeroRotationAvailable.length;
      const lowList = prod.lowestRotation.slice(0, 4);
      return {
        id: queryId,
        question: option.question,
        headline: `Productos de menor salida en ${analytics.range.label}`,
        paragraphs: [
          zeroCount > 0
            ? `${zeroCount} producto(s) disponible(s) en carta no tienen ventas en los registros consultados: ${prod.zeroRotationAvailable
                .slice(0, 6)
                .map((z) => z.name)
                .join(', ')}${zeroCount > 6 ? ` y ${zeroCount - 6} más` : ''}.`
            : 'No se detectaron productos disponibles sin ventas en los registros consultados.',
          lowList.length > 0
            ? `Entre los que sí se vendieron, los de menor volumen fueron: ${lowList
                .map((p) => `${p.name} (${p.qty} ud.)`)
                .join(', ')}.`
            : '',
        ].filter(Boolean),
        metrics: [
          { label: 'Disponibles sin venta', value: String(zeroCount) },
          { label: 'Productos con rotación activa', value: String(prod.allSold.length) },
          ...(lowList[0]
            ? [{ label: 'Menor rotación vendida', value: `${lowList[0].name} (${lowList[0].qty})` }]
            : []),
        ],
        limitations,
      };
    }

    case 'promo_ideas': {
      const ideas: string[] = [];
      if (!analytics.dataCompleteness.isPotentiallyIncompleteHistory && analytics.lowDemandWindows.length > 0) {
        ideas.push(
          `Franja baja detectada (${analytics.lowDemandWindows[0].label}): puedes evaluar una oferta por horario para atraer clientes fuera del pico.`
        );
      }
      if (prod.coOccurrences.length > 0) {
        const pair = prod.coOccurrences[0];
        ideas.push(
          `Combo sugerido por datos: "${pair.productAName}" + "${pair.productBName}" se pidieron juntos en ${pair.togetherOrdersCount} pedidos (${pair.supportPct.toFixed(1)}%).`
        );
      }
      if (analytics.promotions.promoOrdersCount > 0) {
        ideas.push(
          `Promociones actuales: ${analytics.promotions.promoOrdersCount} pedidos usaron oferta (${formatCOP(analytics.promotions.totalPromoDiscountCop)} en descuentos). ${analytics.promotions.disclaimer}`
        );
      }
      if (ideas.length === 0) {
        ideas.push(
          'Aún no hay suficientes co-ocurrencias ni franjas diferenciadas para proponer una promoción específica con respaldo estadístico.'
        );
      }
      return {
        id: queryId,
        question: option.question,
        headline: 'Oportunidades de promociones y combos a evaluar',
        paragraphs: ideas,
        metrics: [
          { label: 'Pedidos con promoción', value: String(analytics.promotions.promoOrdersCount) },
          {
            label: 'Descuentos por ofertas',
            value: formatCOP(analytics.promotions.totalPromoDiscountCop),
          },
          {
            label: 'Pares frecuentes detectados',
            value: String(prod.coOccurrences.length),
          },
        ],
        limitations,
      };
    }

    case 'sales_behavior': {
      const methods = ex.cashSeparation.paymentMethods
        .slice(0, 3)
        .map((m) => `${m.methodName}: ${m.sharePct.toFixed(1)}% (${formatCOP(m.amountCop)})`)
        .join(' · ');
      return {
        id: queryId,
        question: option.question,
        headline: `Comportamiento de ingresos y medios de pago`,
        paragraphs: [
          `Subtotal bruto de ítems: ${formatCOP(ex.grossSalesCop)}. Descuentos: -${formatCOP(ex.discountsCop)}. Ventas netas sin impuestos ni propinas: ${formatCOP(ex.netSalesCop)}. Impuestos: ${formatCOP(ex.taxesCop)}. Propinas: ${formatCOP(ex.tipsCop)}. Total facturado: ${formatCOP(ex.totalBilledCop)}.`,
          methods
            ? `Distribución por medio de pago: ${methods}.`
            : 'No hay desglose de medios de pago en los pedidos seleccionados.',
          `Canales en pedidos pagados: ${analytics.service.dineInPaidOrdersCount} en mesa, ${analytics.service.takeawayPaidOrdersCount} para llevar, ${analytics.service.directPaidOrdersCount} directos.`,
        ],
        metrics: [
          { label: 'Ventas netas', value: formatCOP(ex.netSalesCop) },
          { label: 'Impuestos recaudados', value: formatCOP(ex.taxesCop) },
          { label: 'Propinas', value: formatCOP(ex.tipsCop) },
          { label: 'Total facturado', value: formatCOP(ex.totalBilledCop) },
        ],
        limitations,
      };
    }

    case 'improvement_opportunities': {
      const topRecs = r.recommendations.slice(0, 3);
      return {
        id: queryId,
        question: option.question,
        headline: `Prioridades detectadas para ${analytics.range.label}`,
        paragraphs: [
          r.alerts.length > 0
            ? `Alertas activas (${r.alerts.length}): ${r.alerts.map((a) => a.title).join('; ')}.`
            : 'No se activaron alertas con los registros y umbrales disponibles.',
          topRecs.length > 0
            ? topRecs.map((rec) => `• ${rec.title}: ${rec.suggestedAction}`).join(' ')
            : 'Acumula al menos 5 pedidos pagados para desbloquear recomendaciones más específicas.',
        ],
        metrics: [
          { label: 'Alertas activas', value: String(r.alerts.length) },
          { label: 'Recomendaciones', value: String(r.recommendations.length) },
          { label: 'Pedidos cancelados', value: String(ex.cancelledOrdersCount) },
          { label: 'Disponibles sin venta', value: String(prod.zeroRotationAvailable.length) },
        ],
        limitations,
      };
    }
  }
}
