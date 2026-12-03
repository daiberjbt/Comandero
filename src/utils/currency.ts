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
  const safeTaxRate = Math.max(0, Number.isFinite(params.taxRate) ? params.taxRate : 0);
  const safeIncRate = Math.max(0, Number.isFinite(params.incRate) ? params.incRate : 0);
  const ivaTax = roundCOP((taxableBase * safeTaxRate) / 100);
  const incTax = roundCOP((taxableBase * safeIncRate) / 100);
  const tax = ivaTax + incTax;
  const safeTip = Math.max(0, roundCOP(params.tipAmount));
  const total = taxableBase + tax + safeTip;

  return {
    subtotal,
    discount: safeDiscount,
    ivaTax,
    incTax,
    tax,
    tip: safeTip,
    total,
  };
}

export function hasSimultaneousIvaAndInc(taxRate: number, incRate: number): boolean {
  return (Number(taxRate) || 0) > 0 && (Number(incRate) || 0) > 0;
}

export function deriveDeviceSlot(deviceId: string): number {
  const clean = String(deviceId || 'local');
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 10 + (Math.abs(hash) % 90); // 10..99
}

export function allocateUniqueOrderNumber(nextSeq: number, deviceSlot: number): number {
  const cleanSeq = Math.max(1, Math.min(9_999_999, Math.round(Number.isFinite(nextSeq) ? nextSeq : 1)));
  const cleanSlot = Math.max(10, Math.min(99, Math.round(Number.isFinite(deviceSlot) ? deviceSlot : 10)));
  const candidate = cleanSeq * 100 + cleanSlot;
  return Math.max(1, Math.min(999_999_999, candidate));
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
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '') || 'id';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${safePrefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${safePrefix}_${hex}`;
  }
  throw new Error('Generador criptográfico seguro no disponible en este entorno.');
}

const SECURE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateSecureCode(prefix: string, length = 12): string {
  if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') {
    throw new Error('Generador criptográfico seguro no disponible en este entorno.');
  }
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase() || 'INV';
  const limit = Math.floor(256 / SECURE_CODE_ALPHABET.length) * SECURE_CODE_ALPHABET.length;
  const chars: string[] = [];
  const buf = new Uint8Array(Math.max(16, length * 2));

  while (chars.length < length) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && chars.length < length; i++) {
      if (buf[i] < limit) {
        chars.push(SECURE_CODE_ALPHABET[buf[i] % SECURE_CODE_ALPHABET.length]);
      }
    }
  }
  return `${safePrefix}_${chars.join('')}`;
}

export function sanitizeText(value: string, maxLen = 200): string {
  return value.replace(/[<>]/g, '').trim().slice(0, maxLen);
}

export function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 400) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export function isSafeLocalImageDataUrl(url?: string): boolean {
  if (!url || typeof url !== 'string') return false;
  if (url.length > 350_000) return false;
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url);
}

/**
 * Prevents spreadsheet formula injection (CSV Injection) when exporting to Excel.
 */
export function sanitizeCsvCell(raw: string | number | undefined | null): string {
  const str = String(raw ?? '');
  const normalized = str.replace(/\r?\n/g, ' ');
  const safe = /^\s*[=+\-@\t\r]/.test(normalized) ? `'${normalized}` : normalized;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: (string | number | undefined | null)[][]
): void {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_') || 'export.csv';
  const lines = [
    headers.map(sanitizeCsvCell).join(';'),
    ...rows.map((r) => r.map(sanitizeCsvCell).join(';')),
  ];
  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
