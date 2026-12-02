import React, { useMemo, useState } from 'react';
import { CheckCircle2, FileDown, Plus, Printer, Trash2, Users, X } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { OrderPayment, PrintFormat } from '../types/models';
import { calculateOrderTotals, formatCOP, generateLocalId, roundCOP } from '../utils/currency';
import { generateReceiptPDF, printReceiptBrowser } from '../utils/receiptPdf';

interface PaymentDraftRow {
  id: string;
  methodId: string;
  methodName: string;
  isCash: boolean;
  amount: number;
  receivedAmount: number;
}

export const CheckoutModal: React.FC<{
  orderId: string | null;
  onClose: () => void;
}> = ({ orderId, onClose }) => {
  const { restaurant, orders, activeCashSession, recordOrderPayment } = useComandero();
  const order = orders.find((o) => o.id === orderId);

  const enabledMethods = useMemo(
    () => restaurant.paymentMethods.filter((m) => m.enabled),
    [restaurant.paymentMethods]
  );

  const [discount, setDiscount] = useState<number>(order?.discount || 0);
  const [includeTip, setIncludeTip] = useState<boolean>(true);
  const [customTip, setCustomTip] = useState<number | null>(null);
  const [splitPeople, setSplitPeople] = useState<number>(1);
  const [printFmt, setPrintFmt] = useState<PrintFormat>(restaurant.printFormat);
  const [paidSuccessOrder, setPaidSuccessOrder] = useState<typeof order | null>(null);

  const baseTotals = useMemo(() => {
    if (!order) return { subtotal: 0, discount: 0, tax: 0, tip: 0, total: 0 };
    const pre = calculateOrderTotals({
      items: order.items,
      discount,
      taxRate: restaurant.taxRate,
      incRate: restaurant.incRate,
      tipAmount: 0,
    });
    const suggestedTip = roundCOP(((pre.subtotal - pre.discount) * (restaurant.suggestedTipRate || 0)) / 100);
    const tipAmount = includeTip ? (customTip !== null ? customTip : suggestedTip) : 0;
    return calculateOrderTotals({
      items: order.items,
      discount,
      taxRate: restaurant.taxRate,
      incRate: restaurant.incRate,
      tipAmount,
    });
  }, [order, discount, includeTip, customTip, restaurant.taxRate, restaurant.incRate, restaurant.suggestedTipRate]);

  const remainingToPay = Math.max(0, baseTotals.total - (order?.paidAmount || 0));

  const [rows, setRows] = useState<PaymentDraftRow[]>(() => {
    const first = enabledMethods[0] || { id: 'efectivo', name: 'Efectivo', isCash: true };
    return [
      {
        id: generateLocalId('row'),
        methodId: first.id,
        methodName: first.name,
        isCash: first.isCash,
        amount: remainingToPay,
        receivedAmount: remainingToPay,
      },
    ];
  });

  if (!orderId || !order) return null;

  const currentOrder = paidSuccessOrder || order;

  const totalDraftPayment = rows.reduce((s, r) => s + Math.max(0, roundCOP(r.amount)), 0);
  const perPersonAmount = splitPeople > 1 ? Math.ceil(remainingToPay / splitPeople) : remainingToPay;

  const addPaymentRow = () => {
    const method = enabledMethods[0] || { id: 'efectivo', name: 'Efectivo', isCash: true };
    const left = Math.max(0, remainingToPay - totalDraftPayment);
    setRows((prev) => [
      ...prev,
      {
        id: generateLocalId('row'),
        methodId: method.id,
        methodName: method.name,
        isCash: method.isCash,
        amount: left,
        receivedAmount: left,
      },
    ]);
  };

  const handleConfirmPayment = async () => {
    if (rows.length === 0 || totalDraftPayment <= 0) return;

    const payments: Omit<OrderPayment, 'paidAtMs' | 'cashierId' | 'cashierName'>[] = rows
      .filter((r) => roundCOP(r.amount) > 0)
      .map((r) => {
        const amt = roundCOP(r.amount);
        const rec = r.isCash ? Math.max(amt, roundCOP(r.receivedAmount)) : amt;
        return {
          paymentId: generateLocalId('pay'),
          methodId: r.methodId,
          methodName: r.methodName,
          amount: amt,
          receivedAmount: rec,
          changeAmount: r.isCash ? Math.max(0, rec - amt) : 0,
          tipAmount: baseTotals.tip,
        };
      });

    const updated = await recordOrderPayment(order.id, payments, baseTotals.tip, baseTotals.discount);
    setPaidSuccessOrder(updated);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-[#EFE9DF] dark:border-[#35302A] flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold">
              {paidSuccessOrder ? 'Pago registrado' : `Cobrar Pedido #${order.orderNumber}`}
            </h3>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
              {order.tableName || 'Atención directa'}
              {!activeCashSession && ' · Aviso: Caja cerrada (el pago igual se registrará)'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {paidSuccessOrder ? (
            <div className="space-y-4 text-center py-2">
              <div className="w-12 h-12 rounded-2xl bg-[#EBF7EE] text-[#166534] mx-auto flex items-center justify-center">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <div>
                <div className="text-lg font-bold tabular-nums">{formatCOP(currentOrder.total)}</div>
                <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                  {currentOrder.status === 'paid'
                    ? 'Cuenta pagada en su totalidad y mesa liberada.'
                    : `Abono parcial registrado. Saldo restante: ${formatCOP(
                        Math.max(0, currentOrder.total - currentOrder.paidAmount)
                      )}`}
                </p>
              </div>

              <div className="flex items-center justify-center gap-2">
                {(['58mm', '80mm', 'letter'] as PrintFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    onClick={() => setPrintFmt(fmt)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                      printFmt === fmt
                        ? 'bg-[#F5B82E] border-[#F5B82E] text-[#1E1B18]'
                        : 'border-[#E7DFD1] dark:border-[#35302A]'
                    }`}
                  >
                    {fmt === 'letter' ? 'Carta' : fmt}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  onClick={() => generateReceiptPDF(currentOrder, restaurant, printFmt, false)}
                  className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E7DFD1] dark:border-[#35302A] text-sm font-medium"
                >
                  <FileDown className="w-4 h-4" />
                  <span>Descargar PDF</span>
                </button>
                <button
                  onClick={() => printReceiptBrowser(currentOrder, restaurant, printFmt, false)}
                  className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] text-sm font-semibold"
                >
                  <Printer className="w-4 h-4" />
                  <span>Imprimir</span>
                </button>
              </div>
              <p className="text-[11px] text-[#8C847B]">
                Documento interno de control. No constituye factura electrónica ante la DIAN.
              </p>
            </div>
          ) : (
            <>
              {/* Bill Summary */}
              <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-[#6E675F] dark:text-[#A8A095]">Subtotal</span>
                  <span className="tabular-nums font-medium">{formatCOP(baseTotals.subtotal)}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[#6E675F] dark:text-[#A8A095]">Descuento (COP)</span>
                  <input
                    type="number"
                    min={0}
                    value={discount}
                    onChange={(e) => setDiscount(Math.max(0, roundCOP(Number(e.target.value))))}
                    className="w-28 text-right px-2 py-1 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-xs tabular-nums"
                  />
                </div>
                {baseTotals.tax > 0 && (
                  <div className="flex justify-between">
                    <span className="text-[#6E675F] dark:text-[#A8A095]">
                      Impuestos ({restaurant.taxRate + restaurant.incRate}%)
                    </span>
                    <span className="tabular-nums">{formatCOP(baseTotals.tax)}</span>
                  </div>
                )}

                {/* Voluntary Tip */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <label className="flex items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={includeTip}
                      onChange={(e) => {
                        setIncludeTip(e.target.checked);
                        if (!e.target.checked) setCustomTip(0);
                        else setCustomTip(null);
                      }}
                      className="accent-[#F5B82E]"
                    />
                    <span>Propina voluntaria ({restaurant.suggestedTipRate}%)</span>
                  </label>
                  {includeTip && (
                    <input
                      type="number"
                      min={0}
                      value={customTip !== null ? customTip : baseTotals.tip}
                      onChange={(e) => setCustomTip(Math.max(0, roundCOP(Number(e.target.value))))}
                      className="w-28 text-right px-2 py-1 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-xs tabular-nums"
                    />
                  )}
                </div>

                <div className="flex justify-between text-base font-bold pt-2 border-t border-[#E7DFD1] dark:border-[#35302A]">
                  <span>Total cuenta</span>
                  <span className="tabular-nums">{formatCOP(baseTotals.total)}</span>
                </div>
                {order.paidAmount > 0 && (
                  <div className="flex justify-between text-xs text-emerald-700 dark:text-emerald-400">
                    <span>Ya abonado</span>
                    <span className="tabular-nums">-{formatCOP(order.paidAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold text-[#9A6B06] dark:text-[#F5B82E]">
                  <span>Saldo por cobrar</span>
                  <span className="tabular-nums">{formatCOP(remainingToPay)}</span>
                </div>
              </div>

              {/* Split by People Calculator */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] px-3.5 py-2.5 text-xs">
                <span className="flex items-center gap-2 font-medium">
                  <Users className="w-4 h-4 text-[#D99B16] shrink-0" />
                  <span>Dividir en partes iguales</span>
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={splitPeople}
                    onChange={(e) => setSplitPeople(Math.max(1, Math.round(Number(e.target.value))))}
                    className="w-14 text-center py-1 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] tabular-nums"
                  />
                  {splitPeople > 1 && (
                    <button
                      onClick={() =>
                        setRows((prev) =>
                          prev.map((r, i) =>
                            i === 0 ? { ...r, amount: perPersonAmount, receivedAmount: perPersonAmount } : r
                          )
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#FEF3C7] text-[#92400E] font-semibold tabular-nums whitespace-nowrap"
                    >
                      Cobrar 1 cuota ({formatCOP(perPersonAmount)})
                    </button>
                  )}
                </div>
              </div>

              {/* Payment Methods */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">Medios de pago</span>
                  <button
                    onClick={addPaymentRow}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#9A6B06] dark:text-[#F5B82E] shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Agregar otro medio</span>
                  </button>
                </div>

                {rows.map((row) => {
                  const change = row.isCash ? Math.max(0, roundCOP(row.receivedAmount) - roundCOP(row.amount)) : 0;
                  return (
                    <div
                      key={row.id}
                      className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-3 space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <select
                          value={row.methodId}
                          onChange={(e) => {
                            const m = enabledMethods.find((x) => x.id === e.target.value);
                            if (!m) return;
                            setRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id
                                  ? { ...r, methodId: m.id, methodName: m.name, isCash: m.isCash }
                                  : r
                              )
                            );
                          }}
                          className="min-w-0 flex-1 px-2.5 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] text-sm"
                        >
                          {enabledMethods.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={0}
                          value={row.amount}
                          onChange={(e) => {
                            const val = Math.max(0, roundCOP(Number(e.target.value)));
                            setRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, amount: val } : r))
                            );
                          }}
                          className="w-24 sm:w-32 shrink-0 text-right px-2.5 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] text-sm font-semibold tabular-nums"
                        />
                        {rows.length > 1 && (
                          <button
                            onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                            className="p-2 rounded-lg text-[#991B1B] hover:bg-[#FDECEC] shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {row.isCash && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
                          <span className="text-[#6E675F] dark:text-[#A8A095]">Dinero recibido:</span>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="number"
                              min={0}
                              value={row.receivedAmount}
                              onChange={(e) => {
                                const val = Math.max(0, roundCOP(Number(e.target.value)));
                                setRows((prev) =>
                                  prev.map((r) => (r.id === row.id ? { ...r, receivedAmount: val } : r))
                                );
                              }}
                              className="w-24 sm:w-28 text-right px-2 py-1 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-white dark:bg-[#161412] tabular-nums"
                            />
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                              Cambio: {formatCOP(change)}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                <button
                  onClick={() =>
                    generateReceiptPDF(
                      { ...order, ...baseTotals },
                      restaurant,
                      restaurant.printFormat,
                      true
                    )
                  }
                  className="inline-flex items-center justify-center gap-2 py-3 px-3 sm:px-4 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#26221E] text-xs font-medium"
                >
                  <FileDown className="w-4 h-4 shrink-0" />
                  <span>Pre-cuenta PDF</span>
                </button>
                <button
                  disabled={totalDraftPayment <= 0}
                  onClick={handleConfirmPayment}
                  className="inline-flex items-center justify-center gap-2 py-3 px-3 sm:px-4 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] text-xs sm:text-sm font-semibold disabled:opacity-40"
                >
                  <span className="truncate">Registrar pago ({formatCOP(totalDraftPayment)})</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
