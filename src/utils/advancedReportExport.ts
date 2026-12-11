import { jsPDF } from 'jspdf';
import type { RestaurantConfig } from '../types/models';
import type { AdvancedRestaurantAnalytics } from './advancedAnalytics';
import type { SmartAssistantReport } from './smartAssistantEngine';
import { formatCOP, formatDateTimeCO, sanitizeCsvCell } from './currency';

export interface ExportMetadata {
  restaurantName: string;
  nit?: string;
  periodLabel: string;
  rangeWindow: string;
  previousRangeWindow: string;
  generatedAtLabel: string;
}

export function buildExportMetadata(
  analytics: AdvancedRestaurantAnalytics,
  restaurant?: Pick<RestaurantConfig, 'name' | 'nit' | 'address' | 'phone'>
): ExportMetadata {
  return {
    restaurantName: restaurant?.name || analytics.restaurantName || 'Restaurante Comandero',
    nit: restaurant?.nit,
    periodLabel: analytics.range.label,
    rangeWindow: `${analytics.range.startDate} a ${analytics.range.endDate} (America/Bogota)`,
    previousRangeWindow: `${analytics.previousRange.startDate} a ${analytics.previousRange.endDate} (America/Bogota)`,
    generatedAtLabel: formatDateTimeCO(analytics.generatedAtMs),
  };
}

export function buildAdvancedAnalyticsCsvContent(
  analytics: AdvancedRestaurantAnalytics,
  assistant?: SmartAssistantReport,
  restaurant?: Pick<RestaurantConfig, 'name' | 'nit' | 'address' | 'phone'>
): string {
  const meta = buildExportMetadata(analytics, restaurant);
  const ex = analytics.executive;
  const rows: (string | number | null | undefined)[][] = [];

  const pushRow = (...cells: (string | number | null | undefined)[]) => {
    rows.push(cells);
  };

  pushRow('REPORTE ANÁLISIS AVANZADO · PRO — COMANDERO');
  pushRow('Restaurante', meta.restaurantName, meta.nit ? `NIT: ${meta.nit}` : '');
  pushRow('Período analizado', meta.periodLabel, meta.rangeWindow);
  pushRow('Período comparativo', meta.previousRangeWindow);
  pushRow('Generado el', meta.generatedAtLabel);
  pushRow('Nota', 'Documento interno de gestión. Sin validez fiscal ni emisión ante DIAN. Ventas de pedidos cerrados disponibles, sin ajustes posteriores no reflejados en el pedido.');
  for (const warning of analytics.dataCompleteness.warnings) pushRow('Advertencia',warning);
  if (analytics.dataCompleteness.isPotentiallyIncompleteHistory) {
    pushRow(
      'Advertencia de cobertura',
      'Calculado con los pedidos disponibles localmente en este dispositivo; puede ser parcial si no se sincronizó historial.'
    );
  }
  pushRow();

  pushRow('RESUMEN EJECUTIVO', 'Valor actual', 'Período anterior', 'Variación', 'Variación %');
  const prior = (v:number)=>ex.comparison.hasPreviousData?v:'N/D';
  const pctStr = (v: number | null) => (v === null ? 'N/D' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`);
  pushRow('Ventas brutas de ítems (COP)', ex.grossSalesCop, '', '', '');
  pushRow('Descuentos aplicados (COP)', ex.discountsCop, prior(ex.comparison.discounts.previous), prior(ex.comparison.discounts.deltaCop), pctStr(ex.comparison.discounts.deltaPct));
  pushRow('Ventas netas sin imp./propinas (COP)', ex.netSalesCop, prior(ex.comparison.netSales.previous), prior(ex.comparison.netSales.deltaCop), pctStr(ex.comparison.netSales.deltaPct));
  pushRow('Impuestos recaudados (COP)', ex.taxesCop, '', '', '');
  pushRow('Propinas (COP)', ex.tipsCop, '', '', '');
  pushRow('Total facturado (COP)', ex.totalBilledCop, prior(ex.comparison.totalBilled.previous), prior(ex.comparison.totalBilled.deltaCop), pctStr(ex.comparison.totalBilled.deltaPct));
  pushRow('Pedidos pagados', ex.paidOrdersCount, prior(ex.comparison.paidOrders.previous), prior(ex.comparison.paidOrders.deltaCop), pctStr(ex.comparison.paidOrders.deltaPct));
  pushRow('Ticket promedio neto (COP)', ex.avgTicketNetCop, prior(ex.comparison.avgTicketNet.previous), prior(ex.comparison.avgTicketNet.deltaCop), pctStr(ex.comparison.avgTicketNet.deltaPct));
  pushRow('Unidades vendidas', ex.unitsSold, prior(ex.comparison.unitsSold.previous), prior(ex.comparison.unitsSold.deltaCop), pctStr(ex.comparison.unitsSold.deltaPct));
  pushRow('Pedidos cancelados', ex.cancelledOrdersCount, '', '', '');
  pushRow('Pedidos abiertos con abono parcial', ex.partialOrdersCount, ex.partialPaidAmountCop, '', '');
  pushRow('Turnos de caja en período', ex.cashSeparation.sessionsCount, 'Ingresos caja reportados', ex.cashSeparation.cashSessionSalesReportedCop, '');
  pushRow('Salidas de caja (separadas)', ex.cashSeparation.cashOutflowsCop, '', '', '');
  pushRow();

  pushRow('PRODUCTOS (VENTAS BRUTAS DE LÍNEA ANTES DE DESCUENTOS GLOBALES)');
  pushRow('Producto', 'Categoría', 'Clase ABC', 'Unidades', 'Venta bruta línea (COP)', '% Ingreso', 'Var. unidades', 'Var. venta (COP)');
  for (const p of analytics.products.allSold) {
    pushRow(
      p.name,
      p.categoryName,
      p.abcClass,
      p.qty,
      p.grossLineSalesCop,
      `${p.shareRevenuePct.toFixed(1)}%`,
      p.qtyDelta,
      p.salesDeltaCop
    );
  }
  pushRow();

  if (analytics.products.zeroRotationAvailable.length > 0) {
    pushRow('PRODUCTOS DISPONIBLES SIN VENTAS EN LOS REGISTROS CONSULTADOS');
    pushRow('Producto', 'Categoría', 'Precio catálogo (COP)');
    for (const z of analytics.products.zeroRotationAvailable) {
      pushRow(z.name, z.categoryName, z.priceCop);
    }
    pushRow();
  }

  pushRow('DESEMPEÑO POR HORA (AMERICA/BOGOTA)');
  pushRow('Hora', 'Pedidos', 'Ventas netas (COP)', 'Ticket promedio neto (COP)', 'Unidades');
  for (const h of analytics.hourly) {
    if (h.ordersCount === 0) continue;
    pushRow(h.label, h.ordersCount, h.netSalesCop, h.avgTicketNetCop, h.unitsSold);
  }
  pushRow();

  if (analytics.service.waiters.length > 0 || analytics.service.topTablesByRevenue.length > 0) {
    pushRow('MESEROS Y MESAS');
    pushRow('Mesero', 'Pedidos', 'Ventas netas (COP)', 'Ticket promedio (COP)', '% Participación');
    for (const w of analytics.service.waiters) {
      pushRow(w.waiterName, w.ordersCount, w.netSalesCop, w.avgTicketNetCop, `${w.sharePct.toFixed(1)}%`);
    }
    if (analytics.service.topTablesByRevenue.length > 0) {
      pushRow('Mesa', 'Pedidos', 'Ventas netas (COP)', 'Ticket promedio (COP)', 'Min. apertura-cierre');
      for (const t of analytics.service.topTablesByRevenue) {
        pushRow(
          t.tableName,
          t.ordersCount,
          t.netSalesCop,
          t.avgTicketNetCop,
          t.avgOpenToCloseMinutes === null ? 'N/D' : t.avgOpenToCloseMinutes
        );
      }
    }
    pushRow();
  }

  if (analytics.promotions.promoOrdersCount > 0) {
    pushRow('PROMOCIONES APLICADAS (ANÁLISIS DESCRIPTIVO)');
    pushRow('Promoción', 'Pedidos', 'Descuentos otorgados (COP)', 'Ventas netas (COP)', 'Ticket promedio neto (COP)');
    for (const o of analytics.promotions.offers) {
      pushRow(o.name, o.ordersCount, o.totalDiscountCop, o.netSalesCop, o.avgTicketNetCop);
    }
    pushRow();
  }

  if (assistant && assistant.recommendations.length > 0) {
    pushRow('RECOMENDACIONES DEL ASISTENTE LOCAL · PRO');
    pushRow('Título', 'Hallazgo', 'Datos de respaldo', 'Acción sugerida', 'Limitaciones');
    for (const rec of assistant.recommendations) {
      pushRow(rec.title, rec.finding, rec.supportingData, rec.suggestedAction, rec.limitations);
    }
  }

  return '\uFEFF' + rows.map((row) => row.map((c) => sanitizeCsvCell(c)).join(';')).join('\r\n');
}

export function downloadAdvancedAnalyticsCsv(
  analytics: AdvancedRestaurantAnalytics,
  assistant?: SmartAssistantReport,
  restaurant?: Pick<RestaurantConfig, 'name' | 'nit' | 'address' | 'phone'>
): void {
  const csv = buildAdvancedAnalyticsCsvContent(analytics, assistant, restaurant);
  const safeName =
    `comandero_analisis_pro_${analytics.range.startDate}_${analytics.range.endDate}.csv`.replace(
      /[^a-zA-Z0-9._-]/g,
      '_'
    );
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildAdvancedAnalyticsPdfDoc(
  analytics: AdvancedRestaurantAnalytics,
  assistant?: SmartAssistantReport,
  restaurant?: Pick<RestaurantConfig, 'name' | 'nit' | 'address' | 'phone'>
): jsPDF {
  const meta = buildExportMetadata(analytics, restaurant);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  let y = 16;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 16) {
      doc.addPage();
      y = 16;
    }
  };

  const heading = (title: string) => {
    ensureSpace(12);
    doc.setFillColor(253, 246, 231);
    doc.rect(margin, y - 4, contentWidth, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(28, 25, 23);
    doc.text(title, margin + 2, y + 1);
    y += 8;
  };

  const kvRow = (left: string, right: string, bold = false) => {
    ensureSpace(6);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(9);
    doc.setTextColor(40, 36, 32);
    const lines = doc.splitTextToSize(left, contentWidth * 0.62);
    doc.text(lines, margin + 1, y);
    doc.text(right, pageWidth - margin - 1, y, { align: 'right' });
    y += Math.max(lines.length, 1) * 4.1 + 1;
  };

  const paragraph = (text: string, fontSize = 8.5) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(80, 74, 68);
    const lines = doc.splitTextToSize(text, contentWidth - 2);
    ensureSpace(lines.length * 3.8 + 2);
    doc.text(lines, margin + 1, y);
    y += lines.length * 3.8 + 2;
  };

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(28, 25, 23);
  doc.text(meta.restaurantName, margin, y);
  y += 5.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(90, 84, 77);
  if (meta.nit) {
    doc.text(`NIT: ${meta.nit}`, margin, y);
    y += 4.2;
  }
  doc.text(`Reporte: Análisis Avanzado · Pro | Período: ${meta.periodLabel}`, margin, y);
  y += 4.2;
  doc.text(`Rango: ${meta.rangeWindow} | Comparativo: ${meta.previousRangeWindow}`, margin, y);
  y += 4.2;
  doc.text(`Generado: ${meta.generatedAtLabel}`, margin, y);
  y += 6;

  if (analytics.dataCompleteness.isPotentiallyIncompleteHistory) {
    paragraph(
      'AVISO DE COBERTURA: Calculado con los pedidos disponibles localmente en este dispositivo. Si requieres historial previo, sincroniza primero desde "Traer historial guardado".',
      8
    );
  }
  paragraph(
    'USO INTERNO DE GESTIÓN. Este reporte no es factura electrónica, documento equivalente ni soporte fiscal ante la DIAN.',
    7.8
  );

  const ex = analytics.executive;
  heading('1. Resumen Ejecutivo');
  kvRow('Ventas brutas de ítems', formatCOP(ex.grossSalesCop));
  kvRow('Descuentos aplicados', `-${formatCOP(ex.discountsCop)}`);
  kvRow('Ventas netas (sin impuestos ni propinas)', formatCOP(ex.netSalesCop), true);
  kvRow('Impuestos recaudados (IVA/INC)', formatCOP(ex.taxesCop));
  kvRow('Propinas registradas', formatCOP(ex.tipsCop));
  kvRow('Total facturado (pedidos pagados)', formatCOP(ex.totalBilledCop), true);
  kvRow('Pedidos pagados / Ticket promedio neto', `${ex.paidOrdersCount} / ${formatCOP(ex.avgTicketNetCop)}`);
  kvRow('Unidades vendidas / Pedidos cancelados', `${ex.unitsSold} / ${ex.cancelledOrdersCount}`);
  if (ex.comparison.hasPreviousData && ex.comparison.netSales.deltaPct !== null) {
    const sign = ex.comparison.netSales.deltaPct >= 0 ? '+' : '';
    kvRow(
      'Variación ventas netas vs. período anterior',
      `${sign}${ex.comparison.netSales.deltaPct.toFixed(1)}% (${formatCOP(ex.comparison.netSales.deltaCop)})`
    );
  }
  kvRow(
    'Caja (reportado en sesiones / salidas de caja)',
    `${formatCOP(ex.cashSeparation.cashSessionSalesReportedCop)} / ${formatCOP(ex.cashSeparation.cashOutflowsCop)}`
  );

  heading('2. Productos Principales y Clasificación ABC');
  paragraph(analytics.products.lineRevenueNote, 7.8);
  if (analytics.products.allSold.length === 0) {
    paragraph('Sin productos vendidos en el período.');
  } else {
    for (const p of analytics.products.allSold.slice(0, 14)) {
      kvRow(
        `[${p.abcClass}] ${p.qty}x ${p.name} (${p.categoryName})`,
        `${formatCOP(p.grossLineSalesCop)} (${p.shareRevenuePct.toFixed(1)}%)`
      );
    }
  }

  heading('3. Horarios de Mayor Actividad (America/Bogota)');
  if (analytics.peakHours.length === 0) {
    paragraph('Sin ventas registradas por franja horaria en el período.');
  } else {
    for (const h of analytics.peakHours) {
      kvRow(
        `Franja ${h.label} (${h.ordersCount} pedidos)`,
        `${formatCOP(h.netSalesCop)} · Ticket ${formatCOP(h.avgTicketNetCop)}`
      );
    }
  }

  if (analytics.service.waiters.length > 0) {
    heading('4. Desempeño de Servicio y Meseros');
    if (analytics.service.avgOpenToCloseMinutes !== null) {
      kvRow(
        'Tiempo promedio entre apertura y cierre de pedido',
        `${analytics.service.avgOpenToCloseMinutes} min (${analytics.service.validDurationOrdersCount} ped.)`
      );
    }
    for (const w of analytics.service.waiters.slice(0, 8)) {
      kvRow(
        `${w.waiterName} (${w.ordersCount} pedidos)`,
        `${formatCOP(w.netSalesCop)} (${w.sharePct.toFixed(1)}%)`
      );
    }
  }

  if (analytics.promotions.promoOrdersCount > 0) {
    heading('5. Promociones Aplicadas (Descriptivo)');
    kvRow(
      'Pedidos con promoción / Descuentos ofertas',
      `${analytics.promotions.promoOrdersCount} (${analytics.promotions.promoShareOrdersPct.toFixed(1)}%) / ${formatCOP(analytics.promotions.totalPromoDiscountCop)}`
    );
    for (const o of analytics.promotions.offers.slice(0, 8)) {
      kvRow(
        `${o.name} (${o.ordersCount} ped.)`,
        `Desc: ${formatCOP(o.totalDiscountCop)} · Ventas: ${formatCOP(o.netSalesCop)}`
      );
    }
  }

  if (assistant && assistant.recommendations.length > 0) {
    heading('6. Recomendaciones del Asistente Local · Pro');
    for (const rec of assistant.recommendations.slice(0, 6)) {
      kvRow(rec.title, rec.category.toUpperCase(), true);
      paragraph(`${rec.finding} ${rec.suggestedAction} Limitaciones: ${rec.limitations}`, 8);
    }
  }

  return doc;
}

export function generateAdvancedAnalyticsPdf(
  analytics: AdvancedRestaurantAnalytics,
  assistant?: SmartAssistantReport,
  restaurant?: Pick<RestaurantConfig, 'name' | 'nit' | 'address' | 'phone'>
): void {
  const doc = buildAdvancedAnalyticsPdfDoc(analytics, assistant, restaurant);
  const safeName =
    `comandero_reporte_pro_${analytics.range.startDate}_${analytics.range.endDate}.pdf`.replace(
      /[^a-zA-Z0-9._-]/g,
      '_'
    );
  doc.save(safeName);
}
