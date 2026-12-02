import type { OrderItem } from '../types/models';

/**
 * Formats an integer COP amount with thousands dots (e.g. $25.000).
 * Always rounds to integer COP to prevent floating point drift.
 */
export function formatCOP(value: number): string {
  const intVal = Math.round(Number.isFinite(value) ? value : 0);
  const absFormatted = Math.abs(intVal).toLocaleString('es-CO', {
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  });
  return intVal < 0 ? `-$${absFormatted}` : `$${absFormatted}`;
}

export function roundCOP(value: number): number {
  return Math.round(Number.isFinite(value) ? value : 0);
}

export function calcItemUnitTotal(item: OrderItem): number {
  const addonsSum = (item.addons || []).reduce((sum, a) => sum + roundCOP(a.extraPrice), 0);
  return roundCOP(item.unitPrice) + roundCOP(item.variantPrice || 0) + addonsSum;
}

export function calcItemLineTotal(item: OrderItem): number {
  if (item.kitchenStatus === 'cancelled') return 0;
  return roundCOP(calcItemUnitTotal(item) * item.quantity);
}

export function calculateOrderTotals(params: {
  items: OrderItem[];
  discount: number;
  taxRate: number;
  incRate: number;
  tipAmount: number;
}) {
  const subtotal = params.items.reduce((sum, item) => sum + calcItemLineTotal(item), 0);
  const safeDiscount = Math.min(Math.max(0, roundCOP(params.discount)), subtotal);
  const taxableBase = Math.max(0, subtotal - safeDiscount);
  const combinedTaxPct = Math.max(0, (params.taxRate || 0) + (params.incRate || 0));
  const tax = roundCOP((taxableBase * combinedTaxPct) / 100);
  const safeTip = Math.max(0, roundCOP(params.tipAmount));
  const total = taxableBase + tax + safeTip;

  return {
    subtotal,
    discount: safeDiscount,
    tax,
    tip: safeTip,
    total,
  };
}

export function formatDuration(ms: number): string {
  const safeMs = Math.max(0, ms);
  const totalSec = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours > 0) {
    return `${hours}h ${String(remMins).padStart(2, '0')}m`;
  }
  return `${mins} min`;
}

export function formatDateTimeCO(ms: number): string {
  return new Date(ms).toLocaleString('es-CO', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

export function generateLocalId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export function sanitizeText(value: string, maxLen = 200): string {
  return value.replace(/[<>]/g, '').trim().slice(0, maxLen);
}

export function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Prevents spreadsheet formula injection (CSV Injection) when exporting to Excel.
 */
export function sanitizeCsvCell(raw: string | number | undefined | null): string {
  const str = String(raw ?? '');
  const trimmed = str.replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number | undefined | null)[][]): void {
  const lines = [
    headers.map(sanitizeCsvCell).join(';'),
    ...rows.map((r) => r.map(sanitizeCsvCell).join(';')),
  ];
  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
