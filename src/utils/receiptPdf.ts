import { jsPDF } from 'jspdf';
import type { OrderRecord, PrintFormat, RestaurantConfig } from '../types/models';
import { calcItemLineTotal, formatCOP, formatDateTimeCO } from './currency';

export function generateReceiptPDF(
  order: OrderRecord,
  restaurant: RestaurantConfig,
  format: PrintFormat = restaurant.printFormat,
  isPreBill = false,
  options?: { pendingSync?: boolean }
): void {
  const widthMm = format === '58mm' ? 58 : format === '80mm' ? 80 : 215.9;
  const activeItems = order.items.filter((i) => i.kitchenStatus !== 'cancelled');
  const estimatedHeightMm =
    format === 'letter' ? 279.4 : Math.max(165, 125 + activeItems.length * 10 + order.payments.length * 7);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [widthMm, estimatedHeightMm],
  });

  const margin = format === '58mm' ? 4 : format === '80mm' ? 5 : 18;
  const contentWidth = widthMm - margin * 2;
  const baseFont = format === '58mm' ? 7.5 : format === '80mm' ? 8.5 : 10.5;
  let y = format === 'letter' ? 18 : 8;

  const centerText = (text: string, size: number, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(text, contentWidth);
    doc.text(lines, widthMm / 2, y, { align: 'center' });
    y += lines.length * (size * 0.42) + 1.2;
  };

  const rowText = (left: string, right: string, bold = false, size = baseFont) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    const maxLeftWidth = contentWidth * 0.64;
    const leftLines = doc.splitTextToSize(left, maxLeftWidth);
    doc.text(leftLines, margin, y);
    doc.text(right, widthMm - margin, y, { align: 'right' });
    y += Math.max(leftLines.length, 1) * (size * 0.42) + 1.2;
  };

  const divider = () => {
    doc.setDrawColor(160, 160, 160);
    doc.setLineDashPattern([1, 1], 0);
    doc.line(margin, y, widthMm - margin, y);
    doc.setLineDashPattern([], 0);
    y += 3;
  };

  centerText(restaurant.name || 'Restaurante Comandero', baseFont + 2.5, true);
  if (restaurant.nit) centerText(`NIT: ${restaurant.nit}`, baseFont - 0.5);
  if (restaurant.address) centerText(restaurant.address, baseFont - 0.5);
  if (restaurant.phone) centerText(`Tel: ${restaurant.phone}`, baseFont - 0.5);

  y += 1;
  divider();

  centerText(
    isPreBill ? 'CUENTA DE COBRO (DOCUMENTO INTERNO)' : 'COMPROBANTE DE CONTROL INTERNO',
    baseFont + 0.5,
    true
  );
  centerText('USO INTERNO — SIN VALIDEZ FISCAL', baseFont - 0.5, true);
  if (options?.pendingSync) {
    centerText('PENDIENTE DE SINCRONIZACIÓN EN LA NUBE', baseFont - 0.5, true);
  }
  rowText(`Pedido #${order.orderNumber}`, formatDateTimeCO(order.closedAtMs || order.openedAtMs));
  rowText(
    order.tableName ? `Mesa: ${order.tableName}` : order.orderType === 'takeaway' ? 'Para llevar' : 'Atención directa',
    `Mesero: ${order.waiterName}`
  );
  divider();

  rowText('Cant. / Producto', 'Total', true);
  for (const item of activeItems) {
    const label = `${item.quantity}x ${item.productName}${item.variantName ? ` (${item.variantName})` : ''}`;
    rowText(label, formatCOP(calcItemLineTotal(item)));
    if (item.addons && item.addons.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(baseFont - 1);
      doc.text(`  + ${item.addons.map((a) => a.name).join(', ')}`, margin, y);
      y += (baseFont - 1) * 0.42 + 0.8;
    }
  }

  divider();
  rowText('Subtotal', formatCOP(order.subtotal));
  if (order.discount > 0) {
    rowText('Descuento', `-${formatCOP(order.discount)}`);
  }
  const hasExplicitBreakdown =
    typeof order.ivaTax === 'number' || typeof order.incTax === 'number';
  const ivaVal = hasExplicitBreakdown ? order.ivaTax || 0 : 0;
  const incVal = hasExplicitBreakdown ? order.incTax || 0 : 0;
  if (hasExplicitBreakdown && (ivaVal > 0 || incVal > 0)) {
    if (ivaVal > 0) rowText(`IVA (${restaurant.taxRate || 0}%)`, formatCOP(ivaVal));
    if (incVal > 0) rowText(`INC (${restaurant.incRate || 0}%)`, formatCOP(incVal));
  } else if (order.tax > 0) {
    rowText(`Impuestos (${(restaurant.taxRate || 0) + (restaurant.incRate || 0)}%)`, formatCOP(order.tax));
  }
  if (order.tip > 0) {
    rowText('Propina voluntaria', formatCOP(order.tip));
  }
  rowText('TOTAL', formatCOP(order.total), true, baseFont + 1.5);

  if (order.payments.length > 0) {
    divider();
    rowText('Pagos registrados', '', true);
    for (const p of order.payments) {
      rowText(p.methodName, formatCOP(p.amount));
      if (p.changeAmount > 0) {
        rowText(`  Recibido: ${formatCOP(p.receivedAmount)}`, `Cambio: ${formatCOP(p.changeAmount)}`, false, baseFont - 0.8);
      }
    }
  }

  const remaining = Math.max(0, order.total - order.paidAmount);
  if (remaining > 0) {
    rowText('Saldo pendiente', formatCOP(remaining), true);
  }

  y += 2;
  divider();
  centerText(
    'DOCUMENTO DE USO INTERNO. NO ES FACTURA ELECTRÓNICA, DOCUMENTO EQUIVALENTE NI SOPORTE FISCAL. NO SE EMITE NI VALIDA ANTE LA DIAN.',
    baseFont - 1.2
  );
  centerText('¡Gracias por su visita!', baseFont, true);

  const safePrefix = isPreBill ? 'cuenta' : 'comprobante';
  doc.save(`${safePrefix}_pedido_${order.orderNumber}_${format}.pdf`);
}

export function printReceiptBrowser(
  order: OrderRecord,
  restaurant: RestaurantConfig,
  format: PrintFormat = restaurant.printFormat,
  isPreBill = false,
  options?: { pendingSync?: boolean }
): void {
  const safeFmt: PrintFormat =
    format === '58mm' || format === '80mm' || format === 'letter' ? format : '80mm';
  const widthCss = safeFmt === '58mm' ? '58mm' : safeFmt === '80mm' ? '80mm' : '210mm';
  const activeItems = order.items.filter((i) => i.kitchenStatus !== 'cancelled');

  const printFrame = document.createElement('iframe');
  printFrame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  printFrame.style.position = 'fixed';
  printFrame.style.right = '0';
  printFrame.style.bottom = '0';
  printFrame.style.width = '0';
  printFrame.style.height = '0';
  printFrame.style.border = '0';
  document.body.appendChild(printFrame);

  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const itemsHtml = activeItems
    .map(
      (item) => `
      <div class="row">
        <span>${item.quantity}x ${esc(item.productName)}${item.variantName ? ` (${esc(item.variantName)})` : ''}</span>
        <span class="num">${esc(formatCOP(calcItemLineTotal(item)))}</span>
      </div>
      ${
        item.addons?.length
          ? `<div class="sub">+ ${esc(item.addons.map((a) => a.name).join(', '))}</div>`
          : ''
      }`
    )
    .join('');

  const paymentsHtml = order.payments
    .map(
      (p) => `
      <div class="row">
        <span>${esc(p.methodName)}</span>
        <span class="num">${esc(formatCOP(p.amount))}</span>
      </div>
      ${p.changeAmount > 0 ? `<div class="sub">Recibido: ${esc(formatCOP(p.receivedAmount))} · Cambio: ${esc(formatCOP(p.changeAmount))}</div>` : ''}`
    )
    .join('');

  const html = `<!doctype html>
  <html lang="es">
    <head>
      <meta charset="utf-8" />
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
      <style>
        @page { margin: 4mm; size: ${widthCss} auto; }
        body { font-family: 'Inter', monospace, sans-serif; width: ${widthCss}; margin: 0 auto; font-size: ${safeFmt === '58mm' ? '11px' : '12px'}; color: #111; }
        .center { text-align: center; }
        .bold { font-weight: 700; }
        .hr { border-top: 1px dashed #666; margin: 6px 0; }
        .row { display: flex; justify-content: space-between; gap: 8px; margin: 2px 0; }
        .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
        .sub { font-size: 10px; color: #555; padding-left: 8px; }
        .disclaimer { font-size: 9px; color: #555; text-align: center; margin-top: 8px; }
      </style>
    </head>
    <body>
      <div class="center bold">${esc(restaurant.name)}</div>
      ${restaurant.nit ? `<div class="center">NIT: ${esc(restaurant.nit)}</div>` : ''}
      ${restaurant.address ? `<div class="center">${esc(restaurant.address)}</div>` : ''}
      ${restaurant.phone ? `<div class="center">Tel: ${esc(restaurant.phone)}</div>` : ''}
      <div class="hr"></div>
      <div class="center bold">${isPreBill ? 'CUENTA DE COBRO (INTERNO)' : 'COMPROBANTE DE CONTROL INTERNO'}</div>
      <div class="center bold">USO INTERNO — SIN VALIDEZ FISCAL</div>
      ${options?.pendingSync ? `<div class="center bold" style="font-size:10px;margin:2px 0;">PENDIENTE DE SINCRONIZACIÓN</div>` : ''}
      <div class="row"><span>Pedido #${order.orderNumber}</span><span>${esc(formatDateTimeCO(order.closedAtMs || order.openedAtMs))}</span></div>
      <div class="row"><span>${esc(order.tableName || (order.orderType === 'takeaway' ? 'Para llevar' : 'Directo'))}</span><span>${esc(order.waiterName)}</span></div>
      <div class="hr"></div>
      ${itemsHtml}
      <div class="hr"></div>
      <div class="row"><span>Subtotal</span><span class="num">${esc(formatCOP(order.subtotal))}</span></div>
      ${order.discount > 0 ? `<div class="row"><span>Descuento</span><span class="num">-${esc(formatCOP(order.discount))}</span></div>` : ''}
      ${
        typeof order.ivaTax === 'number' || typeof order.incTax === 'number'
          ? `${(order.ivaTax || 0) > 0 ? `<div class="row"><span>IVA (${restaurant.taxRate || 0}%)</span><span class="num">${esc(formatCOP(order.ivaTax || 0))}</span></div>` : ''}${(order.incTax || 0) > 0 ? `<div class="row"><span>INC (${restaurant.incRate || 0}%)</span><span class="num">${esc(formatCOP(order.incTax || 0))}</span></div>` : ''}`
          : order.tax > 0
          ? `<div class="row"><span>Impuestos</span><span class="num">${esc(formatCOP(order.tax))}</span></div>`
          : ''
      }
      ${order.tip > 0 ? `<div class="row"><span>Propina voluntaria</span><span class="num">${esc(formatCOP(order.tip))}</span></div>` : ''}
      <div class="row bold"><span>TOTAL</span><span class="num">${esc(formatCOP(order.total))}</span></div>
      ${order.payments.length > 0 ? `<div class="hr"></div>${paymentsHtml}` : ''}
      <div class="hr"></div>
      <div class="disclaimer">DOCUMENTO DE USO INTERNO. NO ES FACTURA ELECTRÓNICA, DOCUMENTO EQUIVALENTE NI SOPORTE FISCAL. NO SE EMITE NI VALIDA ANTE LA DIAN.</div>
    </body>
  </html>`;

  const doc = printFrame.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
    setTimeout(() => {
      printFrame.contentWindow?.focus();
      printFrame.contentWindow?.print();
      setTimeout(() => {
        if (printFrame.parentNode) printFrame.parentNode.removeChild(printFrame);
      }, 1500);
    }, 150);
  }
}
