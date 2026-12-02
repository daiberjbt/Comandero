import React, { useMemo, useState } from 'react';
import { BarChart3, ChevronRight, Coins, FileDown, Printer, ReceiptText, X } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { OrderRecord, PrintFormat } from '../types/models';
import { calcItemLineTotal, formatCOP, formatDateTimeCO } from '../utils/currency';
import { generateReceiptPDF, printReceiptBrowser } from '../utils/receiptPdf';
import { AdBanner } from './AdBanner';
import { KpiHeaderRow } from './KpiHeaderRow';
import type { NavTab } from './Layout';

export const InvoicesView: React.FC<{
  onNavigate: (tab: NavTab) => void;
  onOpenConflicts: () => void;
}> = ({ onNavigate, onOpenConflicts }) => {
  const { orders, restaurant, role } = useComandero();
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [printFmt, setPrintFmt] = useState<PrintFormat>(restaurant.printFormat);

  const paidOrders = useMemo(() => {
    return orders
      .filter((o) => o.status === 'paid')
      .sort((a, b) => (b.closedAtMs || b.openedAtMs) - (a.closedAtMs || a.openedAtMs));
  }, [orders]);

  return (
    <div className="space-y-5">
      <KpiHeaderRow
        title="Historial de facturas"
        subtitle="Consulta las cuentas cerradas de tu restaurante."
        onNavigate={onNavigate}
        onOpenConflicts={onOpenConflicts}
      />

      {/* Main White Card matching MagicPath Screenshot 3 */}
      <div className="rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-[#1C1917] dark:text-[#F4EFE6]">
              Facturas y cuentas
            </h2>
            <p className="text-sm text-[#78716C] dark:text-[#A8A095] mt-0.5">
              Comprobantes internos de control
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
          <div className="divide-y divide-[#F2EDE4] dark:divide-[#2F2A25]">
            {paidOrders.map((ord) => (
              <button
                key={ord.id}
                onClick={() => {
                  setPrintFmt(restaurant.printFormat);
                  setSelectedOrder(ord);
                }}
                className="w-full py-3.5 px-1.5 flex items-center justify-between gap-2 sm:gap-3 text-left hover:bg-[#FAF7F2] dark:hover:bg-[#26221E] rounded-xl transition-colors"
              >
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                  <ReceiptText className="w-5 h-5 text-[#1C1917] dark:text-[#F4EFE6] shrink-0" />
                  <span className="font-semibold text-sm sm:text-[15px] text-[#1C1917] dark:text-[#F4EFE6] truncate">
                    Cuenta #{ord.orderNumber}
                  </span>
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
            ))}
          </div>
        )}
      </div>

      <AdBanner slotIndex={1} onUpgradeClick={() => onNavigate('settings')} />

      {/* Receipt Preview & Export Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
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
                onClick={() => setSelectedOrder(null)}
                className="p-1.5 rounded-lg hover:bg-[#F3EDE2] dark:hover:bg-[#292521]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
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
                  {selectedOrder.tax > 0 && (
                    <div className="flex justify-between text-[#6E675F]">
                      <span>Impuestos</span>
                      <span className="tabular-nums">{formatCOP(selectedOrder.tax)}</span>
                    </div>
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
                Comprobante interno de control — No constituye factura electrónica DIAN.
              </div>
            </div>

            <div className="p-4 border-t border-[#EFE9DF] dark:border-[#35302A] grid grid-cols-2 gap-2.5">
              <button
                onClick={() => generateReceiptPDF(selectedOrder, restaurant, printFmt, false)}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#F6F3EC] dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold"
              >
                <FileDown className="w-4 h-4" />
                <span>Descargar PDF</span>
              </button>
              <button
                onClick={() => printReceiptBrowser(selectedOrder, restaurant, printFmt)}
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
