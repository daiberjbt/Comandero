import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Cloud,
  CloudOff,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import { formatCOP } from '../utils/currency';
import type { NavTab } from './Layout';
import { BrandIcon } from './BrandIcon';

interface KpiHeaderRowProps {
  title: string;
  subtitle: string;
  onNavigate?: (tab: NavTab) => void;
  onOpenConflicts?: () => void;
  showKpis?: boolean;
}

export const KpiHeaderRow: React.FC<KpiHeaderRowProps> = React.memo(({
  title,
  subtitle,
  onNavigate,
  onOpenConflicts,
  showKpis = true,
}) => {
  const { tables, orders, syncStatus, outbox, conflicts, syncNow, role } = useComandero();

  const dateLabel = useMemo(() => {
    const formatted = new Date().toLocaleDateString('es-CO', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
    return formatted.replace(',', '').toUpperCase().replace(/\s+DE\s+/g, ' ');
  }, []);

  const kpis = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const startMs = startOfDay.getTime();

    const physicalTables = tables.filter((t) => t.kind === 'table');
    const occupied = physicalTables.filter((t) =>
      ['occupied', 'preparing', 'ready', 'pending_payment'].includes(t.status)
    ).length;
    const available = Math.max(0, physicalTables.length - occupied);

    const activeOrders = orders.filter((o) =>
      ['open', 'pending', 'preparing', 'ready', 'delivered'].includes(o.status)
    );
    const toChargeCount = physicalTables.filter((t) => t.status === 'pending_payment').length;

    const todayPaid = orders.filter(
      (o) => o.status === 'paid' && (o.closedAtMs || o.openedAtMs) >= startMs
    );
    const todaySales = todayPaid.reduce((sum, o) => sum + o.total, 0);

    return {
      todaySales,
      occupied,
      totalTables: physicalTables.length,
      available,
      activeCount: activeOrders.length,
      toChargeCount,
    };
  }, [tables, orders]);

  const renderStatusPill = () => {
    if (syncStatus === 'conflict') {
      return (
        <button
          type="button"
          onClick={onOpenConflicts}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FDECEC] dark:bg-red-950/50 text-[#991B1B] dark:text-red-300 text-xs font-medium whitespace-nowrap"
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>Revisar diferencia ({conflicts.length})</span>
        </button>
      );
    }
    if (syncStatus === 'offline') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#EAE5DA] dark:bg-[#292521] text-[#575049] dark:text-[#BFB7AC] text-xs font-medium whitespace-nowrap">
          <WifiOff className="w-3.5 h-3.5" />
          <span>Sin internet</span>
        </span>
      );
    }
    if (syncStatus === 'syncing') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#E8F4FD] dark:bg-sky-950/40 text-[#1E40AF] dark:text-sky-300 text-xs font-medium whitespace-nowrap">
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          <span>Guardando en nube...</span>
        </span>
      );
    }
    if (syncStatus === 'pending') {
      return (
        <button
          type="button"
          onClick={syncNow}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FEF3C7] dark:bg-amber-950/40 text-[#92400E] dark:text-amber-300 text-xs font-medium whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{outbox.length} por subir</span>
        </button>
      );
    }
    if (syncStatus === 'synced') {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#DCEAD8] dark:bg-emerald-950/40 text-[#2E5938] dark:text-emerald-300 text-xs font-medium whitespace-nowrap">
          <Cloud className="w-3.5 h-3.5" />
          <span>Respaldado en nube</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#EAE5DA] dark:bg-[#292521] text-[#575049] dark:text-[#BFB7AC] text-xs font-medium whitespace-nowrap">
        <CloudOff className="w-3.5 h-3.5" />
        <span>En este dispositivo</span>
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Top Date + Title + Mode Pill */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold tracking-wider text-[#625B53] dark:text-[#9D958B] uppercase">
            {dateLabel}
          </div>
          <h1 className="text-2xl sm:text-[28px] leading-tight font-bold tracking-tight text-[#1C1917] dark:text-[#F4EFE6] mt-0.5 break-words">
            {title}
          </h1>
          <p className="text-sm text-[#625B53] dark:text-[#A8A095] mt-0.5">{subtitle}</p>
        </div>

        <div className="flex flex-col items-end gap-2 shrink-0 pt-1">
          {renderStatusPill()}
          {onNavigate && (
            <div className="flex md:hidden items-center gap-1.5">
              {(role === 'admin' || role === 'mesero') && (
                <button
                  type="button"
                  onClick={() => onNavigate('kitchen')}
                  aria-label="Ir a cocina"
                  title="Cocina"
                  className="comandero-nav-button min-w-[36px] min-h-[36px] p-1 rounded-xl bg-white/85 dark:bg-[#24201C] border border-[#E6E0D4] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC] flex items-center justify-center"
                >
                  <BrandIcon kind="kitchen" className="comandero-quick-icon"/>
                </button>
              )}
              {(role === 'admin' || role === 'cajero') && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigate('cash')}
                    aria-label="Ir a caja"
                    title="Caja"
                    className="comandero-nav-button min-w-[36px] min-h-[36px] p-1 rounded-xl bg-white/85 dark:bg-[#24201C] border border-[#E6E0D4] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC] flex items-center justify-center"
                  >
                    <BrandIcon kind="cash" className="comandero-quick-icon"/>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('reports')}
                    aria-label="Ir a reportes"
                    title="Reportes"
                    className="comandero-nav-button min-w-[36px] min-h-[36px] p-1 rounded-xl bg-white/85 dark:bg-[#24201C] border border-[#E6E0D4] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC] flex items-center justify-center"
                  >
                    <BrandIcon kind="reports" className="comandero-quick-icon"/>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                aria-label="Ir a ajustes"
                title="Ajustes"
                className="comandero-nav-button min-w-[36px] min-h-[36px] p-1 rounded-xl bg-white/85 dark:bg-[#24201C] border border-[#E6E0D4] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC] flex items-center justify-center"
              >
                <BrandIcon kind="settings" className="comandero-quick-icon"/>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Exact 3 Pastel KPI Cards from MagicPath Screenshots */}
      {showKpis && (
        <div className="grid grid-cols-3 gap-2 sm:gap-4">
          <div className="rounded-[20px] bg-[#FFD768] dark:bg-[#493A15] p-3 sm:p-5 flex flex-col justify-between min-h-[100px] sm:min-h-[104px] min-w-0">
            <span className="text-[11px] sm:text-xs font-medium text-[#3D310D] dark:text-amber-200 leading-tight">
              Ventas de hoy
            </span>
            <div className="text-base sm:text-2xl font-bold tabular-nums text-[#1C1917] dark:text-[#FFF8E7] tracking-tight my-1 truncate">
              {formatCOP(kpis.todaySales)}
            </div>
            <span className="text-[11px] text-[#6B5718] dark:text-amber-200/75 truncate">
              Resumen del día
            </span>
          </div>

          <div className="rounded-[20px] bg-[#DCEAD8] dark:bg-[#1E3325] p-3.5 sm:p-5 flex flex-col justify-between min-h-[104px]">
            <span className="text-[11px] sm:text-xs font-medium text-[#2A3D29] dark:text-emerald-200 leading-tight">
              Mesas ocupadas
            </span>
            <div className="text-lg sm:text-2xl font-bold tabular-nums text-[#1C1917] dark:text-emerald-50 my-1">
              {kpis.occupied}
              <span className="text-sm sm:text-base font-normal text-[#566854] dark:text-emerald-300/80">
                /{kpis.totalTables}
              </span>
            </div>
            <span className="text-[11px] text-[#566854] dark:text-emerald-300/80 truncate">
              {kpis.available} disponibles
            </span>
          </div>

          <div className="rounded-[20px] bg-[#E7DEFA] dark:bg-[#2B233D] p-3.5 sm:p-5 flex flex-col justify-between min-h-[104px]">
            <span className="text-[11px] sm:text-xs font-medium text-[#312847] dark:text-purple-200 leading-tight">
              Pedidos activos
            </span>
            <div className="text-lg sm:text-2xl font-bold tabular-nums text-[#1C1917] dark:text-purple-50 my-1">
              {kpis.activeCount}
            </div>
            <span className="text-[11px] text-[#675D7F] dark:text-purple-300/80 truncate">
              {kpis.toChargeCount} por cobrar
            </span>
          </div>
        </div>
      )}
    </div>
  );
});
