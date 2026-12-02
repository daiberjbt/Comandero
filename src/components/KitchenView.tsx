import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, Flame, Volume2, VolumeX } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { OrderStatus } from '../types/models';
import { formatDuration } from '../utils/currency';
import { KpiHeaderRow } from './KpiHeaderRow';
import type { NavTab } from './Layout';

export const KitchenView: React.FC<{
  onNavigate?: (tab: NavTab) => void;
  onOpenConflicts?: () => void;
}> = ({ onNavigate, onOpenConflicts }) => {
  const { orders, kitchenSoundEnabled, setKitchenSoundEnabled, advanceKitchenOrder, playKitchenBell } =
    useComandero();
  const [sortBy, setSortBy] = useState<'age' | 'status'>('age');
  const [nowTick, setNowTick] = useState(Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, []);

  const kitchenOrders = useMemo(() => {
    const relevant = orders.filter(
      (o) =>
        ['pending', 'preparing', 'ready'].includes(o.status) &&
        o.items.some((i) => i.kitchenStatus !== 'draft')
    );

    return relevant.sort((a, b) => {
      if (sortBy === 'status') {
        const weight: Record<string, number> = { pending: 1, preparing: 2, ready: 3 };
        const diff = (weight[a.status] || 9) - (weight[b.status] || 9);
        if (diff !== 0) return diff;
      }
      return a.openedAtMs - b.openedAtMs; // Oldest first
    });
  }, [orders, sortBy]);

  const nextStepButton = (status: OrderStatus, orderId: string) => {
    if (status === 'pending') {
      return (
        <button
          onClick={() => advanceKitchenOrder(orderId, 'preparing')}
          className="w-full py-2.5 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] font-semibold text-sm flex items-center justify-center gap-2"
        >
          <Flame className="w-4 h-4" />
          <span>Iniciar preparación</span>
        </button>
      );
    }
    if (status === 'preparing') {
      return (
        <button
          onClick={() => advanceKitchenOrder(orderId, 'ready')}
          className="w-full py-2.5 rounded-xl bg-[#166534] hover:bg-[#14532D] text-white font-semibold text-sm flex items-center justify-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>Marcar como Listo</span>
        </button>
      );
    }
    if (status === 'ready') {
      return (
        <button
          onClick={() => advanceKitchenOrder(orderId, 'delivered')}
          className="w-full py-2.5 rounded-xl bg-[#1E40AF] hover:bg-[#1E3A8A] text-white font-semibold text-sm"
        >
          Entregado a mesero
        </button>
      );
    }
    return null;
  };

  return (
    <div className="space-y-5">
      <KpiHeaderRow
        title="Panel de cocina"
        subtitle="Comandas activas en tiempo real · Sin anuncios."
        onNavigate={onNavigate}
        onOpenConflicts={onOpenConflicts}
        showKpis={false}
      />

      <div className="flex flex-wrap items-center justify-end gap-2">
          <div className="inline-flex p-1 rounded-xl bg-[#F3EDE2] dark:bg-[#24201C]">
            <button
              onClick={() => setSortBy('age')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                sortBy === 'age' ? 'bg-white dark:bg-[#201D1A] shadow-xs' : 'text-[#6E675F]'
              }`}
            >
              Por antigüedad
            </button>
            <button
              onClick={() => setSortBy('status')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                sortBy === 'status' ? 'bg-white dark:bg-[#201D1A] shadow-xs' : 'text-[#6E675F]'
              }`}
            >
              Por estado
            </button>
          </div>

          <button
            onClick={async () => {
              const next = !kitchenSoundEnabled;
              await setKitchenSoundEnabled(next);
              if (next) playKitchenBell();
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium ${
              kitchenSoundEnabled
                ? 'bg-[#FEF3C7] border-[#F5B82E] text-[#92400E]'
                : 'bg-white dark:bg-[#201D1A] border-[#E7DFD1] dark:border-[#35302A]'
            }`}
          >
            {kitchenSoundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            <span>{kitchenSoundEnabled ? 'Sonido activo' : 'Silenciado'}</span>
          </button>
      </div>

      {kitchenOrders.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-14 text-center">
          <p className="text-base font-medium text-[#1E1B18] dark:text-[#F4EFE6]">
            Todo al día en cocina
          </p>
          <p className="text-xs text-[#6E675F] dark:text-[#A8A095] mt-1">
            Las nuevas comandas enviadas por los meseros aparecerán automáticamente aquí.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {kitchenOrders.map((ord) => {
            const elapsedMs = nowTick - ord.openedAtMs;
            const isDelayed = elapsedMs > 20 * 60 * 1000;
            const sentTime = new Date(ord.openedAtMs).toLocaleTimeString('es-CO', {
              hour: '2-digit',
              minute: '2-digit',
            });

            const headerTone =
              ord.status === 'pending'
                ? 'bg-[#FEF3C7] dark:bg-amber-950/50 text-[#92400E] dark:text-amber-300'
                : ord.status === 'preparing'
                ? 'bg-[#FFF3E6] dark:bg-orange-950/50 text-[#C2410C] dark:text-orange-300'
                : 'bg-[#E8F4FD] dark:bg-sky-950/50 text-[#1E40AF] dark:text-sky-300';

            return (
              <div
                key={ord.id}
                className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] overflow-hidden flex flex-col justify-between shadow-xs"
              >
                <div>
                  <div className={`px-4 py-3 flex items-center justify-between ${headerTone}`}>
                    <div>
                      <div className="font-bold text-base">
                        #{ord.orderNumber} · {ord.tableName || 'Directo'}
                      </div>
                      <div className="text-[11px] opacity-85">
                        Recepción: {sentTime} · {ord.waiterName}
                      </div>
                    </div>
                    <div
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-bold tabular-nums ${
                        isDelayed ? 'bg-[#991B1B] text-white' : 'bg-white/70 dark:bg-black/25'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>{formatDuration(elapsedMs)}</span>
                    </div>
                  </div>

                  <div className="p-4 space-y-2.5">
                    {ord.items
                      .filter((i) => i.kitchenStatus !== 'draft')
                      .map((item) => {
                        const cancelled = item.kitchenStatus === 'cancelled';
                        return (
                          <div
                            key={item.itemId}
                            className={`rounded-xl p-2.5 border ${
                              cancelled
                                ? 'bg-[#FDECEC] dark:bg-rose-950/30 border-[#FCA5A5] text-[#991B1B] dark:text-rose-300'
                                : 'bg-[#FAF7F2] dark:bg-[#26221E] border-[#E7DFD1] dark:border-[#35302A]'
                            }`}
                          >
                            <div className={`font-semibold text-sm ${cancelled ? 'line-through' : ''}`}>
                              {item.quantity}x {item.productName}
                              {item.variantName ? ` (${item.variantName})` : ''}
                            </div>
                            {item.addons.length > 0 && (
                              <div className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                                + {item.addons.map((a) => a.name).join(', ')}
                              </div>
                            )}
                            {item.notes && (
                              <div className="mt-1 text-xs font-semibold text-[#9A6B06] dark:text-amber-300">
                                Obs: {item.notes}
                              </div>
                            )}
                            {cancelled && (
                              <div className="mt-1 text-xs font-bold">
                                CANCELADO: {item.cancelReason}
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>

                <div className="p-4 pt-0">{nextStepButton(ord.status, ord.id)}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
