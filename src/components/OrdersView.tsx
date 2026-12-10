import { QRRequestsPanel } from './QRRequestsPanel';
import React, { useMemo } from 'react';
import { ChevronRight, ClipboardList, Clock, Plus, ShoppingBag } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { OrderRecord, TableStatus } from '../types/models';
import { formatCOP } from '../utils/currency';
import { KpiHeaderRow } from './KpiHeaderRow';
import type { NavTab } from './Layout';

function getOrderDisplayStatus(order: OrderRecord, tableStatus?: TableStatus): string {
  if (tableStatus === 'pending_payment') return 'Por cobrar';
  if (order.status === 'pending') return 'En cocina';
  if (order.status === 'preparing') return 'Preparando';
  if (order.status === 'ready') return 'Listo';
  return 'En servicio';
}

export const OrdersView: React.FC<{
  qrSignal?:string;
  onOpenOrder: (orderId: string) => void;
  onQuickDirectOrder: (type: 'takeaway' | 'direct') => void;
  onNavigate: (tab: NavTab) => void;
  onOpenConflicts: () => void;
}> = ({ qrSignal,onOpenOrder, onQuickDirectOrder, onNavigate, onOpenConflicts }) => {
  const { orders, tables, isCloudLinked, pendingEntityIds } = useComandero();

  const activeOrders = useMemo(() => {
    return orders
      .filter((o) => o.status !== 'paid' && o.status !== 'cancelled')
      .sort((a, b) => b.openedAtMs - a.openedAtMs);
  }, [orders]);

  const tableMap = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables]);

  return (
    <div className="space-y-5">
      <KpiHeaderRow
        title="Pedidos activos"
        subtitle="Controla las comandas de cada mesa."
        onNavigate={onNavigate}
        onOpenConflicts={onOpenConflicts}
      />

      <QRRequestsPanel signal={qrSignal}/>

      {/* Main White Card matching MagicPath Screenshot 4 */}
      <div className="rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold tracking-tight text-[#1C1917] dark:text-[#F4EFE6]">
            Comandas abiertas
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => onQuickDirectOrder('takeaway')}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Para llevar</span>
            </button>
            <button
              onClick={() => onQuickDirectOrder('direct')}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#F6F3EC] dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold text-[#1C1917] dark:text-[#F4EFE6] whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>Directo</span>
            </button>
          </div>
        </div>

        {activeOrders.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#78716C] dark:text-[#A8A095]">
            No hay comandas abiertas en este momento. Selecciona una mesa o crea un pedido para llevar.
          </div>
        ) : (
          <div className="divide-y divide-[#F2EDE4] dark:divide-[#2F2A25]">
            {activeOrders.map((ord) => {
              const linkedTable = ord.tableId ? tableMap.get(ord.tableId) : undefined;
              const statusText = getOrderDisplayStatus(ord, linkedTable?.status);
              const isPendingSync = isCloudLinked && pendingEntityIds.has(ord.id);
              const label =
                ord.tableName ||
                (ord.orderType === 'takeaway'
                  ? `Para llevar #${ord.orderNumber}`
                  : `Directo #${ord.orderNumber}`);

              return (
                <button
                  key={ord.id}
                  onClick={() => onOpenOrder(ord.id)}
                  className="w-full py-3.5 px-1.5 flex items-center justify-between gap-2 sm:gap-3 text-left hover:bg-[#FAF7F2] dark:hover:bg-[#26221E] rounded-xl transition-colors"
                >
                  <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                    <ClipboardList className="w-5 h-5 text-[#1C1917] dark:text-[#F4EFE6] shrink-0" />
                    <div className="min-w-0">
                      <span className="font-semibold text-sm sm:text-[15px] text-[#1C1917] dark:text-[#F4EFE6] truncate block">
                        {label}
                      </span>
                      {isPendingSync && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#92400E] dark:text-amber-300">
                          <Clock className="w-3 h-3 shrink-0" />
                          <span>Por subir a la nube</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <span
                    className={`text-xs sm:text-sm px-1.5 sm:px-2 shrink-0 whitespace-nowrap ${
                      statusText === 'Por cobrar'
                        ? 'font-semibold text-[#9A6B06] dark:text-amber-300'
                        : 'text-[#575049] dark:text-[#BFB7AC]'
                    }`}
                  >
                    {statusText}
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
        )}
      </div>

    </div>
  );
};
