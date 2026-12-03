import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  Maximize2,
  Minimize2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { OrderStatus } from '../types/models';
import { formatDuration } from '../utils/currency';
import { KpiHeaderRow } from './KpiHeaderRow';
import type { NavTab } from './Layout';

export const KitchenView: React.FC<{
  onNavigate?: (tab: NavTab) => void;
  onOpenConflicts?: () => void;
}> = ({ onNavigate, onOpenConflicts }) => {
  const {
    orders,
    kitchenSoundEnabled,
    setKitchenSoundEnabled,
    advanceKitchenOrder,
    playKitchenBell,
  } = useComandero();
  const [sortBy, setSortBy] = useState<'age' | 'status'>('age');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'preparing' | 'ready'>('all');
  const [fullscreen, setFullscreen] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [kitchenError, setKitchenError] = useState('');
  const [nowTick, setNowTick] = useState(Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement && fullscreen) {
        // Keep overlay if user entered software-fullscreen, or sync when exited via browser Esc
        setFullscreen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && fullscreen) {
        setFullscreen(false);
        if (document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => {});
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [fullscreen]);

  const toggleFullscreen = async () => {
    const next = !fullscreen;
    setFullscreen(next);
    try {
      if (next && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      } else if (!next && document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback overlay fullscreen works even if browser denies requestFullscreen
    }
  };

  const activeKitchenOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          ['pending', 'preparing', 'ready'].includes(o.status) &&
          o.items.some((i) => i.kitchenStatus !== 'draft')
      ),
    [orders]
  );

  const statusCounts = useMemo(
    () => ({
      all: activeKitchenOrders.length,
      pending: activeKitchenOrders.filter((o) => o.status === 'pending').length,
      preparing: activeKitchenOrders.filter((o) => o.status === 'preparing').length,
      ready: activeKitchenOrders.filter((o) => o.status === 'ready').length,
    }),
    [activeKitchenOrders]
  );

  const kitchenOrders = useMemo(() => {
    const filtered =
      statusFilter === 'all'
        ? activeKitchenOrders
        : activeKitchenOrders.filter((o) => o.status === statusFilter);

    return [...filtered].sort((a, b) => {
      if (sortBy === 'status') {
        const weight: Record<string, number> = { pending: 1, preparing: 2, ready: 3 };
        const diff = (weight[a.status] || 9) - (weight[b.status] || 9);
        if (diff !== 0) return diff;
      }
      return a.openedAtMs - b.openedAtMs; // Oldest first
    });
  }, [activeKitchenOrders, statusFilter, sortBy]);

  const handleAdvance = async (orderId: string, nextStatus: OrderStatus) => {
    if (busyOrderId) return;
    setKitchenError('');
    setBusyOrderId(orderId);
    try {
      await advanceKitchenOrder(orderId, nextStatus);
    } catch (err) {
      setKitchenError(err instanceof Error ? err.message : 'No se pudo actualizar la comanda.');
    } finally {
      setBusyOrderId(null);
    }
  };

  const nextStepButton = (status: OrderStatus, orderId: string) => {
    const isBusy = busyOrderId === orderId;
    if (status === 'pending') {
      return (
        <button
          type="button"
          disabled={Boolean(busyOrderId)}
          onClick={() => handleAdvance(orderId, 'preparing')}
          className="w-full py-3 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] disabled:opacity-50 text-[#1C1917] font-semibold text-sm flex items-center justify-center gap-2"
        >
          <Flame className="w-4 h-4" />
          <span>{isBusy ? 'Actualizando...' : 'Iniciar preparación'}</span>
        </button>
      );
    }
    if (status === 'preparing') {
      return (
        <button
          type="button"
          disabled={Boolean(busyOrderId)}
          onClick={() => handleAdvance(orderId, 'ready')}
          className="w-full py-3 rounded-xl bg-[#166534] hover:bg-[#14532D] disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>{isBusy ? 'Actualizando...' : 'Marcar como Listo'}</span>
        </button>
      );
    }
    if (status === 'ready') {
      return (
        <button
          type="button"
          disabled={Boolean(busyOrderId)}
          onClick={() => handleAdvance(orderId, 'delivered')}
          className="w-full py-3 rounded-xl bg-[#1E40AF] hover:bg-[#1E3A8A] disabled:opacity-50 text-white font-semibold text-sm"
        >
          {isBusy ? 'Actualizando...' : 'Entregado a mesero'}
        </button>
      );
    }
    return null;
  };

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-50 bg-[#F6F2EA] dark:bg-[#161412] overflow-y-auto p-4 sm:p-6 space-y-4'
          : 'space-y-5'
      }
    >
      {!fullscreen ? (
        <KpiHeaderRow
          title="Panel de cocina"
          subtitle="Comandas activas en tiempo real · Vista limpia para preparación."
          onNavigate={onNavigate}
          onOpenConflicts={onOpenConflicts}
          showKpis={false}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#1C1917] dark:text-[#F4EFE6]">
              Cocina en servicio
            </h1>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
              {activeKitchenOrders.length} comandas activas · Presiona Esc para salir de pantalla completa
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'Todas' },
              { id: 'pending', label: 'Pendientes' },
              { id: 'preparing', label: 'Preparando' },
              { id: 'ready', label: 'Listas' },
            ] as const
          ).map((f) => {
            const active = statusFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#1C1917] text-white dark:bg-[#FFD768] dark:text-[#1C1917]'
                    : 'bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC]'
                }`}
              >
                {f.label} ({statusCounts[f.id]})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-[#F3EDE2] dark:bg-[#24201C]">
            <button
              type="button"
              onClick={() => setSortBy('age')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                sortBy === 'age' ? 'bg-white dark:bg-[#201D1A] shadow-xs' : 'text-[#6E675F]'
              }`}
            >
              Por antigüedad
            </button>
            <button
              type="button"
              onClick={() => setSortBy('status')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                sortBy === 'status' ? 'bg-white dark:bg-[#201D1A] shadow-xs' : 'text-[#6E675F]'
              }`}
            >
              Por estado
            </button>
          </div>

          <button
            type="button"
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

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa para cocina'}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold ${
              fullscreen
                ? 'bg-[#1C1917] text-white border-[#1C1917] dark:bg-[#FFD768] dark:text-[#1C1917]'
                : 'bg-white dark:bg-[#201D1A] border-[#E7DFD1] dark:border-[#35302A] text-[#1C1917] dark:text-[#F4EFE6]'
            }`}
          >
            {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            <span className="hidden sm:inline">
              {fullscreen ? 'Salir' : 'Pantalla completa'}
            </span>
          </button>
        </div>
      </div>

      {kitchenError && (
        <div className="rounded-xl bg-[#FDECEC] border border-[#FCA5A5] text-[#991B1B] px-4 py-2.5 text-xs font-medium flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{kitchenError}</span>
        </div>
      )}

      {kitchenOrders.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-14 text-center space-y-2">
          <p className="text-base font-medium text-[#1E1B18] dark:text-[#F4EFE6]">
            {statusFilter === 'all'
              ? 'Todo al día en cocina'
              : 'No hay comandas en este estado'}
          </p>
          <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
            {statusFilter === 'all'
              ? 'Las nuevas comandas enviadas por los meseros aparecerán automáticamente aquí.'
              : 'Puedes volver a "Todas" para ver el resto de comandas activas.'}
          </p>
          {statusFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className="mt-2 px-4 py-2 rounded-xl bg-[#FFD768] text-[#1C1917] text-xs font-semibold"
            >
              Ver todas
            </button>
          )}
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
                      <div className="text-[11px] opacity-90">
                        Recepción: {sentTime} · {ord.waiterName}
                      </div>
                    </div>
                    <div
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-bold tabular-nums ${
                        isDelayed ? 'bg-[#991B1B] text-white' : 'bg-white/75 dark:bg-black/25'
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
                              <div className="mt-1.5 rounded-lg bg-[#FEF3C7] dark:bg-amber-950/60 border border-[#F5B82E]/50 px-2.5 py-1 text-xs font-bold text-[#92400E] dark:text-amber-200">
                                Nota cocina: {item.notes}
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

