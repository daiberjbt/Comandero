import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, ChevronLeft, ChevronRight, Clock, Coins, FileDown, Plus, Printer, ReceiptText, X } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { OrderAdjustment, OrderAdjustmentType, OrderRecord, PrintFormat } from '../types/models';
import { calcItemLineTotal, formatCOP, formatDateTimeCO, roundCOP } from '../utils/currency';
import { KpiHeaderRow } from './KpiHeaderRow';
import type { NavTab } from './Layout';
import { paginateReceipts } from '../utils/receiptPagination';

const ADJUSTMENT_LABELS: Record<OrderAdjustmentType, string> = {
  refund: 'Devolución / reembolso',
  void_reversal: 'Reversión total',
  tip_correction: 'Corrección de propina',
  discount_correction: 'Corrección de descuento',
  payment_method_correction: 'Cambio medio de pago',
};

export const InvoicesView: React.FC<{
  onNavigate: (tab: NavTab) => void;
  onOpenConflicts: () => void;
  onOpenCheckout: (orderId: string) => void;
}> = ({ onNavigate, onOpenConflicts, onOpenCheckout }) => {
  const {
    orders,
    restaurant,
    role,
    isCloudLinked,
    isOnline,
    pendingEntityIds,
    createOrderAdjustmentAction,
    fetchOrderAdjustmentsAction,
  } = useComandero();
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [printFmt, setPrintFmt] = useState<PrintFormat>(restaurant.printFormat);
  const [adjustments, setAdjustments] = useState<OrderAdjustment[]>([]);
  const [showAdjForm, setShowAdjForm] = useState(false);
  const [adjType, setAdjType] = useState<OrderAdjustmentType>('refund');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjError, setAdjError] = useState('');
  const [pageSelection, setPageSelection] = useState({ restaurantId: restaurant.id, page: 1 });
  const listStartRef = useRef<HTMLParagraphElement>(null);

  const paidOrders = useMemo(() => {
    return orders
      .filter((o) => o.status === 'paid')
      .sort((a, b) => (b.closedAtMs || b.openedAtMs) - (a.closedAtMs || a.openedAtMs));
  }, [orders]);

  const requestedPage = pageSelection.restaurantId === restaurant.id ? pageSelection.page : 1;
  const receiptPage = paginateReceipts(paidOrders, requestedPage);
  // Clamp after a history change and reset when the active restaurant changes.
  useEffect(() => {
    if (pageSelection.restaurantId !== restaurant.id || pageSelection.page !== receiptPage.page) {
      setPageSelection({ restaurantId: restaurant.id, page: receiptPage.page });
    }
  }, [restaurant.id, receiptPage.page, pageSelection]);

  const changeReceiptPage = (page: number) => {
    setPageSelection({ restaurantId: restaurant.id, page });
    listStartRef.current?.focus({ preventScroll: true });
    listStartRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' });
  };

  useEffect(() => {
    let cancelled = false;
    if (!selectedOrder || !isCloudLinked || !isOnline) {
      setAdjustments([]);
      return;
    }
    fetchOrderAdjustmentsAction(selectedOrder.id)
      .then((list) => {
        if (!cancelled) setAdjustments(list);
      })
      .catch(() => {
        if (!cancelled) setAdjustments([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedOrder, isCloudLinked, isOnline]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedOrder) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedOrder(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedOrder]);

  const handleAddAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder) return;
    setAdjError('');
    try {
      const created = await createOrderAdjustmentAction(
        selectedOrder.id,
        adjType,
        roundCOP(Number(adjAmount || 0)),
        adjReason
      );
      setAdjustments((prev) => [created, ...prev]);
      setAdjAmount('');
      setAdjReason('');
      setShowAdjForm(false);
    } catch (err) {
      setAdjError(err instanceof Error ? err.message : 'No se pudo registrar el ajuste.');
    }
  };

  return (
    <div className="space-y-5">
      <KpiHeaderRow
        title="Historial de comprobantes internos"
        subtitle="Consulta las cuentas cerradas de tu restaurante."
        onNavigate={onNavigate}
        onOpenConflicts={onOpenConflicts}
      />

      <div className="rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-[#1C1917] dark:text-[#F4EFE6]">
              Comprobantes y cuentas internas
            </h2>
            <p className="text-sm text-[#78716C] dark:text-[#A8A095] mt-0.5">
              Comprobantes para control interno. No constituyen facturación electrónica ni documentos fiscales ante la DIAN.
            </p>
          </div>

          {(role === 'admin' || role === 'cajero') && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => onNavigate('cash')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F6F3EC] dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold text-[#1C1917] dark:text-[#F4EFE6] whitespace-nowrap shrink-0"
              >
                <Coins className="w-3.5 h-3.5 text-[#D99B16]" />
                <span>Caja</span>
              </button>
              <button
                onClick={() => onNavigate('reports')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F6F3EC] dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold text-[#1C1917] dark:text-[#F4EFE6] whitespace-nowrap shrink-0"
              >
                <BarChart3 className="w-3.5 h-3.5 text-[#D99B16]" />
                <span>Reportes</span>
              </button>
            </div>
          )}
        </div>

        {paidOrders.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#78716C] dark:text-[#A8A095]">
            Aún no hay cuentas cerradas en este dispositivo. Cuando cobres un pedido aparecerá aquí.
          </div>
        ) : (
          <div>
            <p ref={listStartRef} tabIndex={-1} aria-live="polite" aria-atomic="true" className="scroll-mt-4 text-xs text-[#78716C] dark:text-[#A8A095] px-1.5 pb-2 tabular-nums">
              Mostrando {receiptPage.first}–{receiptPage.last} de {receiptPage.total} comprobantes
            </p>
            <div id="receipt-page-list" className="divide-y divide-[#F2EDE4] dark:divide-[#2F2A25]">
            {receiptPage.items.map((ord) => {
              const isPendingSync = isCloudLinked && pendingEntityIds.has(ord.id);
              return (
                <button
                  key={ord.id}
                  onClick={() => {
                    setPrintFmt(restaurant.printFormat);
                    setShowAdjForm(false);
                    setAdjError('');
                    setSelectedOrder(ord);
                  }}
                  className="w-full py-3.5 px-1.5 flex items-center justify-between gap-2 sm:gap-3 text-left hover:bg-[#FAF7F2] dark:hover:bg-[#26221E] rounded-xl transition-colors"
                >
                  <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                    <ReceiptText className="w-5 h-5 text-[#1C1917] dark:text-[#F4EFE6] shrink-0" />
                    <div className="min-w-0">
                      <span className="font-semibold text-sm sm:text-[15px] text-[#1C1917] dark:text-[#F4EFE6] truncate block">
                        Cuenta #{ord.orderNumber}
                      </span>
                      {isPendingSync && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#92400E] dark:text-amber-300">
                          <Clock className="w-3 h-3 shrink-0" />
                          <span>Por subir a la nube</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <span className="text-xs sm:text-sm text-[#575049] dark:text-[#BFB7AC] truncate max-w-[100px] sm:max-w-[180px] px-1 sm:px-2">
                    {ord.tableName || (ord.orderType === 'takeaway' ? 'Para llevar' : 'Directo')}
                  </span>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-bold text-[15px] tabular-nums text-[#1C1917] dark:text-[#F4EFE6]">
                      {formatCOP(ord.total)}
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#78716C]" />
                  </div>
                </button>
              );
            })}
            </div>
            {receiptPage.pageCount > 1 && (
              <nav aria-label="Paginación de comprobantes" className="mt-3 pt-3 border-t border-[#EFE9DF] dark:border-[#35302A] grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                <button type="button" aria-controls="receipt-page-list" disabled={!receiptPage.hasPrevious} onClick={() => changeReceiptPage(receiptPage.page - 1)} className="inline-flex justify-center items-center gap-1 min-h-11 px-2 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-[#F6F3EC] dark:bg-[#292521] text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D99B16]">
                  <ChevronLeft aria-hidden="true" className="w-4 h-4 shrink-0" /> Anterior
                </button>
                <span className="text-xs font-medium text-center tabular-nums text-[#575049] dark:text-[#BFB7AC]">{receiptPage.page} de {receiptPage.pageCount}</span>
                <button type="button" aria-controls="receipt-page-list" disabled={!receiptPage.hasNext} onClick={() => changeReceiptPage(receiptPage.page + 1)} className="inline-flex justify-center items-center gap-1 min-h-11 px-2 py-2 rounded-xl bg-[#FFD768] text-[#1C1917] text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D99B16]">
                  Siguiente <ChevronRight aria-hidden="true" className="w-4 h-4 shrink-0" />
                </button>
              </nav>
            )}
          </div>
        )}
      </div>

      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Cuenta número ${selectedOrder.orderNumber}`}
        >
          <div className="w-full max-w-md rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-[#EFE9DF] dark:border-[#35302A] flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base">Cuenta #{selectedOrder.orderNumber}</h3>
                <p className="text-xs text-[#78716C] dark:text-[#A8A095]">
                  {selectedOrder.tableName || 'Atención directa'} ·{' '}
                  {formatDateTimeCO(selectedOrder.closedAtMs || selectedOrder.openedAtMs)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                aria-label="Cerrar detalle de cuenta"
                className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-[#F3EDE2] dark:hover:bg-[#292521]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {role === 'admin' && selectedOrder.appliedMenuOffer && pendingEntityIds.has(selectedOrder.id) && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 p-3 space-y-2">
                  <p className="font-semibold text-amber-900 dark:text-amber-200">Conciliación de cobro pendiente</p>
                  <p className="text-amber-900/90 dark:text-amber-100/90">Este comprobante ya figura como pagado en este dispositivo. Consulta el estado del intento original en el servidor; no registres otro pago.</p>
                  <button type="button" onClick={() => { const id = selectedOrder.id; setSelectedOrder(null); onOpenCheckout(id); }} className="w-full rounded-lg bg-[#FFD768] text-[#1C1917] px-3 py-2 font-semibold">Revisar cobro pendiente</button>
                </div>
              )}
              {isCloudLinked && pendingEntityIds.has(selectedOrder.id) && (
                <div className="rounded-xl bg-[#FEF3C7] dark:bg-amber-950/40 border border-[#F2D388] dark:border-amber-800 px-3 py-2 text-[#92400E] dark:text-amber-200 flex items-center gap-2 font-medium">
                  <Clock className="w-4 h-4 shrink-0" />
                  <span>Comprobante guardado en este dispositivo. Pendiente por subir a la nube.</span>
                </div>
              )}
              <div className="rounded-2xl bg-[#F6F3EC] dark:bg-[#26221E] p-4 space-y-2">
                {selectedOrder.items
                  .filter((i) => i.kitchenStatus !== 'cancelled')
                  .map((item) => (
                    <div key={item.itemId} className="flex justify-between gap-2">
                      <span>
                        {item.quantity}x {item.productName}
                        {item.variantName ? ` (${item.variantName})` : ''}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {formatCOP(calcItemLineTotal(item))}
                      </span>
                    </div>
                  ))}
                <div className="pt-2 border-t border-[#E4DEC9] dark:border-[#35302A] space-y-1">
                  <div className="flex justify-between text-[#6E675F]">
                    <span>Subtotal</span>
                    <span className="tabular-nums">{formatCOP(selectedOrder.subtotal)}</span>
                  </div>
                  {selectedOrder.discount > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Descuento</span>
                      <span className="tabular-nums">-{formatCOP(selectedOrder.discount)}</span>
                    </div>
                  )}
                  {typeof selectedOrder.ivaTax === 'number' || typeof selectedOrder.incTax === 'number' ? (
                    <>
                      {(selectedOrder.ivaTax || 0) > 0 && (
                        <div className="flex justify-between text-[#6E675F]">
                          <span>IVA</span>
                          <span className="tabular-nums">{formatCOP(selectedOrder.ivaTax || 0)}</span>
                        </div>
                      )}
                      {(selectedOrder.incTax || 0) > 0 && (
                        <div className="flex justify-between text-[#6E675F]">
                          <span>INC</span>
                          <span className="tabular-nums">{formatCOP(selectedOrder.incTax || 0)}</span>
                        </div>
                      )}
                    </>
                  ) : (
                    selectedOrder.tax > 0 && (
                      <div className="flex justify-between text-[#6E675F]">
                        <span>Impuestos</span>
                        <span className="tabular-nums">{formatCOP(selectedOrder.tax)}</span>
                      </div>
                    )
                  )}
                  {selectedOrder.tip > 0 && (
                    <div className="flex justify-between text-[#6E675F]">
                      <span>Propina</span>
                      <span className="tabular-nums">{formatCOP(selectedOrder.tip)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-sm pt-1">
                    <span>Total pagado</span>
                    <span className="tabular-nums">{formatCOP(selectedOrder.total)}</span>
                  </div>
                </div>
              </div>

              {selectedOrder.payments.length > 0 && (
                <div className="space-y-1">
                  <div className="font-semibold text-[#6E675F]">Medios de pago</div>
                  {selectedOrder.payments.map((p, idx) => (
                    <div key={idx} className="flex justify-between">
                      <span>{p.methodName}</span>
                      <span className="tabular-nums font-medium">{formatCOP(p.amount)}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Auditable Adjustments (append-only for Admin) */}
              {isCloudLinked && (
                <div className="rounded-xl border border-[#E6E0D4] dark:border-[#35302A] p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#575049] dark:text-[#BFB7AC]">
                      Ajustes / reversiones auditables ({adjustments.length})
                    </span>
                    {role === 'admin' && (
                      <button
                        type="button"
                        onClick={() => setShowAdjForm(!showAdjForm)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FAF7F2] dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A] font-semibold"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Registrar ajuste</span>
                      </button>
                    )}
                  </div>

                  {showAdjForm && role === 'admin' && (
                    <form onSubmit={handleAddAdjustment} className="space-y-2 pt-1">
                      <select
                        value={adjType}
                        onChange={(e) => setAdjType(e.target.value as OrderAdjustmentType)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                      >
                        {Object.entries(ADJUSTMENT_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        required
                        value={adjAmount}
                        onChange={(e) => setAdjAmount(e.target.value)}
                        placeholder="Variación en COP (ej: -15000 o 5000)"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] tabular-nums"
                      />
                      <input
                        type="text"
                        required
                        minLength={3}
                        maxLength={300}
                        value={adjReason}
                        onChange={(e) => setAdjReason(e.target.value)}
                        placeholder="Motivo obligatorio (auditoría)"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                      />
                      {adjError && <p className="text-[11px] text-[#991B1B]">{adjError}</p>}
                      <button
                        type="submit"
                        className="w-full py-1.5 rounded-lg bg-[#1E1B18] text-white font-semibold"
                      >
                        Guardar ajuste auditable
                      </button>
                    </form>
                  )}

                  {adjustments.length > 0 && (
                    <div className="divide-y divide-[#EFE9DF] dark:divide-[#2F2A25]">
                      {adjustments.map((adj) => (
                        <div key={adj.id} className="py-1.5 space-y-0.5">
                          <div className="flex justify-between font-semibold">
                            <span>{ADJUSTMENT_LABELS[adj.type]}</span>
                            <span className="tabular-nums">{formatCOP(adj.amountDelta)}</span>
                          </div>
                          <div className="text-[11px] text-[#6E675F] dark:text-[#A8A095]">
                            {adj.reason} · {adj.createdByName} · {formatDateTimeCO(adj.createdAtMs)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="font-semibold block mb-1.5">Formato de tirilla</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['58mm', '80mm', 'letter'] as PrintFormat[]).map((fmt) => (
                    <button
                      key={fmt}
                      onClick={() => setPrintFmt(fmt)}
                      className={`py-1.5 rounded-xl border font-semibold ${
                        printFmt === fmt
                          ? 'bg-[#FFD768] border-[#FFD768] text-[#1C1917]'
                          : 'border-[#E6E0D4] dark:border-[#35302A]'
                      }`}
                    >
                      {fmt === 'letter' ? 'Carta' : fmt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] text-[11px] text-[#78716C] text-center">
                Uso interno exclusivamente. No constituye factura electrónica, documento equivalente ni soporte fiscal ante la DIAN.
              </div>
            </div>

            <div className="p-4 border-t border-[#EFE9DF] dark:border-[#35302A] grid grid-cols-2 gap-2.5">
              <button
                onClick={async () => {
                  const { generateReceiptPDF } = await import('../utils/receiptPdf');
                  generateReceiptPDF(selectedOrder, restaurant, printFmt, false, {
                    pendingSync: isCloudLinked && pendingEntityIds.has(selectedOrder.id),
                  });
                }}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#F6F3EC] dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold"
              >
                <FileDown className="w-4 h-4" />
                <span>Descargar PDF</span>
              </button>
              <button
                onClick={async () => {
                  const { printReceiptBrowser } = await import('../utils/receiptPdf');
                  printReceiptBrowser(selectedOrder, restaurant, printFmt, false, {
                    pendingSync: isCloudLinked && pendingEntityIds.has(selectedOrder.id),
                  });
                }}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-xs font-semibold"
              >
                <Printer className="w-4 h-4" />
                <span>Imprimir ticket</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
