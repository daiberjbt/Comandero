import React, { useEffect } from 'react';
import { ArrowRightLeft, BellRing, CreditCard, Merge, ShoppingBag, X } from 'lucide-react';
import type {
  OrderRecord,
  TableNode,
  TableStatus,
  UserRole,
  ZoneDefinition,
} from '../../types/models';
import { formatCOP, formatDuration } from '../../utils/currency';
import { STATUS_META } from './floorPlanConstants';

interface TableInspectorModalProps {
  inspectedTable: TableNode | null;
  inspectedOrder: OrderRecord | null;
  tables: TableNode[];
  zones: ZoneDefinition[];
  role: UserRole;
  nowTick: number;
  guestPromptCount: number;
  transferMode: 'transfer' | 'merge' | null;
  tableActionBusy: boolean;
  tableActionError: string;
  onClose: () => void;
  onChangeGuestCount: (delta: number) => void;
  onSetTransferMode: (mode: 'transfer' | 'merge' | null) => void;
  onTransferOrMerge: (targetTableId: string) => void;
  onOpenOrderAction: () => void;
  onRequestBillAction: () => void;
  onOpenCheckoutAction: (orderId: string) => void;
  onUpdateStatusAction: (nextStatus: TableStatus) => void;
}

export const TableInspectorModal: React.FC<TableInspectorModalProps> = ({
  inspectedTable,
  inspectedOrder,
  tables,
  zones,
  role,
  nowTick,
  guestPromptCount,
  transferMode,
  tableActionBusy,
  tableActionError,
  onClose,
  onChangeGuestCount,
  onSetTransferMode,
  onTransferOrMerge,
  onOpenOrderAction,
  onRequestBillAction,
  onOpenCheckoutAction,
  onUpdateStatusAction,
}) => {
  useEffect(() => {
    if (!inspectedTable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !tableActionBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectedTable, tableActionBusy, onClose]);

  if (!inspectedTable) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/50 sm:p-4"
      onClick={() => {
        if (!tableActionBusy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="table-inspector-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[88vh] overflow-y-auto rounded-t-[28px] sm:rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] shadow-2xl p-5 space-y-4"
      >
        <div className="sm:hidden flex justify-center -mt-2 mb-1">
          <div className="w-10 h-1 rounded-full bg-[#DFD8CB] dark:bg-[#3A342D]" />
        </div>

        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 id="table-inspector-title" className="text-lg font-bold">
                {inspectedTable.name}
              </h3>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${STATUS_META[inspectedTable.status].innerBg} ${STATUS_META[inspectedTable.status].text}`}
              >
                {STATUS_META[inspectedTable.status].label}
              </span>
            </div>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095] mt-0.5">
              Capacidad: {inspectedTable.capacity} puestos
              {inspectedTable.occupiedAt && inspectedTable.status !== 'available'
                ? ` · Ocupada hace ${formatDuration(nowTick - inspectedTable.occupiedAt)}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar detalle de mesa"
            className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {inspectedOrder ? (
          <div className="rounded-2xl bg-[#F6F3EC] dark:bg-[#26221E] p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold">
              <span>Cuenta #{inspectedOrder.orderNumber}</span>
              <span className="tabular-nums text-sm">{formatCOP(inspectedOrder.total)}</span>
            </div>
            <div className="text-xs text-[#6E675F] dark:text-[#A8A095]">
              {inspectedOrder.items.filter((i) => i.kitchenStatus !== 'cancelled').length} productos ·{' '}
              Mesero: {inspectedOrder.waiterName}
            </div>
            {inspectedOrder.items.filter((i) => i.kitchenStatus !== 'cancelled').length > 0 && (
              <div className="pt-2 border-t border-[#E6E0D4] dark:border-[#35302A] space-y-1 max-h-28 overflow-y-auto text-[11px]">
                {inspectedOrder.items
                  .filter((i) => i.kitchenStatus !== 'cancelled')
                  .slice(0, 5)
                  .map((it) => (
                    <div key={it.itemId} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        <strong>{it.quantity}×</strong> {it.productName}
                      </span>
                      <span className="tabular-nums text-[#6E675F] shrink-0">
                        {formatCOP(
                          (it.unitPrice +
                            (it.variantPrice || 0) +
                            (it.addons?.reduce((sum, a) => sum + a.extraPrice, 0) ?? 0)) *
                            it.quantity
                        )}
                      </span>
                    </div>
                  ))}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-2xl bg-[#F6F3EC] dark:bg-[#26221E] p-3.5 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold">Comensales al abrir mesa:</span>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Disminuir comensales"
                onClick={() => onChangeGuestCount(-1)}
                className="w-9 h-9 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] font-bold"
              >
                -
              </button>
              <span className="w-8 text-center text-sm font-bold tabular-nums">
                {guestPromptCount}
              </span>
              <button
                type="button"
                aria-label="Aumentar comensales"
                onClick={() => onChangeGuestCount(1)}
                className="w-9 h-9 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] font-bold"
              >
                +
              </button>
            </div>
          </div>
        )}

        {tableActionError && (
          <div className="rounded-xl bg-[#FDECEC] border border-[#FCA5A5] text-[#991B1B] px-3 py-2 text-xs font-medium">
            {tableActionError}
          </div>
        )}

        {transferMode && (
          <div className="rounded-2xl border border-[#FFD768] bg-[#FFFBEB] dark:bg-[#2A2418] p-3 space-y-2">
            <div className="text-xs font-semibold">
              {transferMode === 'transfer'
                ? 'Selecciona mesa destino libre:'
                : 'Selecciona mesa ocupada para unir cuenta:'}
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
              {tables
                .filter(
                  (t) =>
                    t.kind === 'table' &&
                    t.id !== inspectedTable.id &&
                    (transferMode === 'transfer' ? !t.currentOrderId : Boolean(t.currentOrderId))
                )
                .map((target) => {
                  const zName = zones.find((z) => z.id === target.zoneId)?.name;
                  return (
                    <button
                      key={target.id}
                      type="button"
                      disabled={tableActionBusy}
                      onClick={() => onTransferOrMerge(target.id)}
                      className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold hover:border-[#FFD768] disabled:opacity-40"
                    >
                      {target.name}
                      {zName && target.zoneId !== inspectedTable.zoneId ? ` · ${zName}` : ''}
                    </button>
                  );
                })}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          {inspectedTable.status !== 'out_of_service' && (
            <button
              type="button"
              disabled={tableActionBusy}
              onClick={onOpenOrderAction}
              className="col-span-2 inline-flex items-center justify-center gap-2 py-3 rounded-2xl bg-[#FFD768] hover:bg-[#F5C64A] disabled:opacity-40 text-[#1C1917] font-semibold text-sm"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>
                {tableActionBusy
                  ? 'Abriendo...'
                  : inspectedOrder
                  ? 'Continuar pedido'
                  : 'Abrir mesa y tomar pedido'}
              </span>
            </button>
          )}

          {inspectedOrder && (
            <>
              <button
                type="button"
                disabled={tableActionBusy}
                onClick={onRequestBillAction}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-2xl bg-[#FFF4D6] text-[#8C5B00] text-xs font-semibold disabled:opacity-40"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>Pedir cuenta</span>
              </button>

              {(role === 'admin' || role === 'cajero') && (
                <button
                  type="button"
                  disabled={tableActionBusy}
                  onClick={() => onOpenCheckoutAction(inspectedOrder.id)}
                  className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-2xl bg-[#1C1917] text-white text-xs font-semibold disabled:opacity-40"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>Cobrar ahora</span>
                </button>
              )}

              <button
                type="button"
                disabled={tableActionBusy}
                onClick={() => onSetTransferMode(transferMode === 'transfer' ? null : 'transfer')}
                className="inline-flex items-center justify-center gap-1.5 py-2 rounded-2xl border border-[#E6E0D4] dark:border-[#35302A] text-xs font-medium disabled:opacity-40"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>Trasladar mesa</span>
              </button>

              <button
                type="button"
                disabled={tableActionBusy}
                onClick={() => onSetTransferMode(transferMode === 'merge' ? null : 'merge')}
                className="inline-flex items-center justify-center gap-1.5 py-2 rounded-2xl border border-[#E6E0D4] dark:border-[#35302A] text-xs font-medium disabled:opacity-40"
              >
                <Merge className="w-3.5 h-3.5" />
                <span>Unir mesas</span>
              </button>
            </>
          )}

          {!inspectedOrder && (
            <>
              <button
                type="button"
                disabled={tableActionBusy}
                onClick={() =>
                  onUpdateStatusAction(
                    inspectedTable.status === 'reserved' ? 'available' : 'reserved'
                  )
                }
                className="py-2 rounded-2xl bg-[#E7DEFA] text-[#312847] text-xs font-semibold disabled:opacity-40"
              >
                {inspectedTable.status === 'reserved' ? 'Quitar reserva' : 'Marcar reservada'}
              </button>
              <button
                type="button"
                disabled={tableActionBusy}
                onClick={() =>
                  onUpdateStatusAction(
                    inspectedTable.status === 'out_of_service' ? 'available' : 'out_of_service'
                  )
                }
                className="py-2 rounded-2xl bg-[#EAE5DC] text-[#575049] text-xs font-semibold disabled:opacity-40"
              >
                {inspectedTable.status === 'out_of_service' ? 'Habilitar mesa' : 'Fuera de servicio'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
