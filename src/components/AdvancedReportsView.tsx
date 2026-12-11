import React, { useDeferredValue, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudDownload,
  Compass,
  Download,
  FileText,
  Info,
  Package,
  Printer,
  ShieldAlert,
  Tag,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import {
  canAccessProAnalytics,
  computeAdvancedRestaurantAnalytics,
  resolveBogotaPeriodRange,
  type AdvancedPeriodPreset,
  type MetricDelta,
} from '../utils/advancedAnalytics';
import { generateSmartAssistantReport } from '../utils/smartAssistantEngine';
import {
  downloadAdvancedAnalyticsCsv,
  generateAdvancedAnalyticsPdf,
} from '../utils/advancedReportExport';
import { formatCOP } from '../utils/currency';

type DetailAccordionKey = 'financial' | 'products' | 'schedule' | 'service' | 'promotions';

export interface SharedProReportPeriodProps {
  preset: AdvancedPeriodPreset;
  onPresetChange: (next: AdvancedPeriodPreset) => void;
  customStart: string;
  onCustomStartChange: (next: string) => void;
  customEnd: string;
  onCustomEndChange: (next: string) => void;
  nowMs: number;
  historyLoadedForRange: boolean;
  onPullHistoryForRange: (startMs: number, endMs: number, loadMore?: boolean) => Promise<void>;
  historyHasMore: boolean;
  cloudLoading: boolean;
  cloudFeedback: string;
}

const PRESET_OPTIONS: readonly { id: AdvancedPeriodPreset; label: string }[] = [
  { id: 'today', label: 'Hoy' },
  { id: 'yesterday', label: 'Ayer' },
  { id: 'last_7_days', label: 'Últimos 7 días' },
  { id: 'last_30_days', label: 'Últimos 30 días' },
  { id: 'current_month', label: 'Mes actual' },
  { id: 'previous_month', label: 'Mes anterior' },
  { id: 'custom', label: 'Rango personalizado' },
];

const INITIAL_OPEN_DETAILS: Record<DetailAccordionKey, boolean> = {
  financial: false,
  products: false,
  schedule: false,
  service: false,
  promotions: false,
};

function DeltaCaption({
  delta,
  hasPreviousData,
  isCurrency = true,
  previousLabel,
  invertSentiment = false,
}: {
  delta: MetricDelta;
  hasPreviousData: boolean;
  isCurrency?: boolean;
  previousLabel: string;
  invertSentiment?: boolean;
}) {
  if (!hasPreviousData) {
    return (
      <span className="text-[11px] text-[#78716C] dark:text-[#A8A29E]">
        Comparación no confirmada con {previousLabel}
      </span>
    );
  }
  const positive = delta.deltaCop >= 0;
  const goodColor = invertSentiment ? !positive : positive;
  const formattedDiff = isCurrency
    ? `${positive ? '+' : ''}${formatCOP(delta.deltaCop)}`
    : `${positive ? '+' : ''}${delta.deltaCop}`;
  const pct =
    delta.deltaPct === null
      ? 'N/D %'
      : `${delta.deltaPct >= 0 ? '+' : ''}${delta.deltaPct.toFixed(1)}%`;

  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums ${
        goodColor
          ? 'text-emerald-700 dark:text-emerald-300'
          : 'text-rose-700 dark:text-rose-300'
      }`}
    >
      {positive ? (
        <TrendingUp className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <TrendingDown className="w-3.5 h-3.5 shrink-0" />
      )}
      <span>
        {pct} ({formattedDiff}) frente al período anterior
      </span>
    </span>
  );
}

function CollapsibleDetailCard({
  id,
  title,
  subtitle,
  icon,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] overflow-hidden">
      <button
        type="button"
        id={`${id}-trigger`}
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={onToggle}
        className="w-full min-h-[52px] px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#FAF7F2]/80 dark:hover:bg-[#27231F] transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="p-2 rounded-xl bg-[#FDF6E7] dark:bg-[#2B2518] text-[#92400E] dark:text-amber-300 shrink-0">
            {icon}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-[#1C1917] dark:text-[#F4EFE6]">
              {title}
            </div>
            <div className="text-xs text-[#6E675F] dark:text-[#A8A29E] truncate">
              {subtitle}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#7C5B10] dark:text-amber-300 shrink-0">
          <span className="hidden sm:inline">{open ? 'Ocultar' : 'Ver detalle'}</span>
          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </div>
      </button>
      {open && (
        <div
          id={`${id}-panel`}
          aria-labelledby={`${id}-trigger`}
          className="px-5 pb-5 pt-2 border-t border-[#F1EAE0] dark:border-[#2E2924] space-y-4"
        >
          {children}
        </div>
      )}
    </section>
  );
}

export const AdvancedReportsView: React.FC<SharedProReportPeriodProps> = (props) => {
  const {
    role,
    entitlement,
    restaurant,
    orders,
    products,
    tables,
    cashSessions,
    isCloudLinked,
    isOnline,
    firebaseUser,
    accountSession,
  } = useComandero();

  // All hooks MUST precede any conditional return
  const [openDetails, setOpenDetails] =
    useState<Record<DetailAccordionKey, boolean>>(INITIAL_OPEN_DETAILS);
  const [abcFilter, setAbcFilter] = useState<'ALL' | 'A' | 'B' | 'C'>('ALL');
  const [exportMessage, setExportMessage] = useState('');
  const [selectedEvolutionIndex, setSelectedEvolutionIndex] = useState<number | null>(null);

  const { preset, customStart, customEnd, nowMs, historyLoadedForRange } = props;
  const setPreset = props.onPresetChange;
  const setCustomStart = props.onCustomStartChange;
  const setCustomEnd = props.onCustomEndChange;

  const range = useMemo(
    () => resolveBogotaPeriodRange(preset, customStart, customEnd, nowMs),
    [preset, customStart, customEnd, nowMs]
  );

  const deferredOrders = useDeferredValue(orders);
  const deferredProducts = useDeferredValue(products);
  const deferredTables = useDeferredValue(tables);
  const deferredCashSessions = useDeferredValue(cashSessions);

  const access =
    firebaseUser?.emailVerified && accountSession.mode === 'active'
      ? canAccessProAnalytics(role, entitlement)
      : {
          allowed: false,
          reason: 'Se requiere una sesión autorizada y vigente en este dispositivo.',
        };

  const analytics = useMemo(() => {
    if (!access.allowed) return null;
    return computeAdvancedRestaurantAnalytics({
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      orders: deferredOrders,
      products: deferredProducts,
      categories: restaurant.categories,
      tables: deferredTables,
      cashSessions: deferredCashSessions,
      range,
      nowMs,
      isCloudLinked,
      historyLoadedForRange,
    });
  }, [
    access.allowed,
    restaurant.id,
    restaurant.name,
    restaurant.categories,
    deferredOrders,
    deferredProducts,
    deferredTables,
    deferredCashSessions,
    range,
    nowMs,
    isCloudLinked,
    historyLoadedForRange,
  ]);

  const assistantReport = useMemo(() => {
    if (!analytics) return null;
    return generateSmartAssistantReport(analytics);
  }, [analytics]);

  const filteredProducts = useMemo(() => {
    if (!analytics) return [];
    if (abcFilter === 'ALL') return analytics.products.allSold;
    return analytics.products.allSold.filter((p) => p.abcClass === abcFilter);
  }, [analytics, abcFilter]);

  if (!access.allowed || !analytics) {
    return (
      <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-6 space-y-3">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-[#FDF6E7] dark:bg-[#2B2518] text-[#92400E] dark:text-amber-300">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold">Análisis avanzado · Pro</h2>
            <p className="text-sm text-[#57534E] dark:text-[#D6D3D1]">{access.reason}</p>
            <p className="text-xs text-[#78716C] dark:text-[#A8A29E]">
              Tus ventas, historial y operación local permanecen seguros. Si ya cuentas con Plan Pro validado en este dispositivo, este módulo funciona incluso sin conexión.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const cloudBusy = props.cloudLoading;
  const feedbackMsg = props.cloudFeedback;
  const showLoadMore = props.historyHasMore;

  const handlePullCloud = async (loadMore = false) => {
    await props.onPullHistoryForRange(range.startMs, range.endMs, loadMore);
  };

  const handleExportCsv = () => {
    downloadAdvancedAnalyticsCsv(analytics, assistantReport || undefined, restaurant);
    setExportMessage('Archivo CSV exportado correctamente.');
  };

  const handleExportPdf = () => {
    generateAdvancedAnalyticsPdf(analytics, assistantReport || undefined, restaurant);
    setExportMessage('Reporte PDF generado correctamente.');
  };

  const toggleDetail = (key: DetailAccordionKey) => {
    setOpenDetails((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const ex = analytics.executive;
  const maxHourSales = Math.max(1, ...analytics.hourly.map((h) => h.netSalesCop));
  const maxWeekdaySales = Math.max(1, ...analytics.weekdays.map((w) => w.netSalesCop));

  // Evolution chart points: hourly active window if single-day, or daily bars if multi-day
  const isSingleDay = analytics.range.days === 1;
  const activeHourlyBuckets = analytics.hourly.filter((h) => h.ordersCount > 0);
  const minChartHour =
    activeHourlyBuckets.length > 0 ? Math.max(0, activeHourlyBuckets[0].hour - 1) : 8;
  const maxChartHour =
    activeHourlyBuckets.length > 0
      ? Math.min(23, activeHourlyBuckets[activeHourlyBuckets.length - 1].hour + 1)
      : 22;

  const evolutionPoints = isSingleDay
    ? analytics.hourly
        .filter((h) => h.hour >= minChartHour && h.hour <= maxChartHour)
        .map((h) => ({
          key: String(h.hour),
          shortLabel: `${String(h.hour).padStart(2, '0')}h`,
          fullLabel: `${h.label} (${h.ordersCount} pedidos)`,
          valueCop: h.netSalesCop,
          ordersCount: h.ordersCount,
        }))
    : analytics.dailySeries.map((d) => ({
        key: d.dateStr,
        shortLabel: d.dateStr.slice(5),
        fullLabel: `${d.dateStr} (${d.ordersCount} pedidos)`,
        valueCop: d.netSalesCop,
        ordersCount: d.ordersCount,
      }));

  const maxEvolutionCop = Math.max(1, ...evolutionPoints.map((p) => p.valueCop));
  const activePoint =
    selectedEvolutionIndex !== null && evolutionPoints[selectedEvolutionIndex]
      ? evolutionPoints[selectedEvolutionIndex]
      : null;

  const top3Products = analytics.products.topByQty.slice(0, 3);
  const bestDay = [...analytics.weekdays].sort((a, b) => b.netSalesCop - a.netSalesCop)[0];
  const peakHour = analytics.peakHours[0];

  return (
    <div className="space-y-5">
      {/* Header, Period Selector & Actions */}
      <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[#D99B16]" />
              <h2 className="text-lg font-bold text-[#1C1917] dark:text-[#F4EFE6]">
                Resumen del negocio · Pro
              </h2>
            </div>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A29E] mt-1">
              {analytics.range.label} ({analytics.range.startDate} a {analytics.range.endDate}) · Horario Colombia
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            {isCloudLinked && isOnline && (
              <>
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() => void handlePullCloud(false)}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold disabled:opacity-50"
                >
                  <CloudDownload className="w-4 h-4 text-[#D99B16]" />
                  <span>{cloudBusy ? 'Consultando...' : 'Traer historial guardado'}</span>
                </button>
                {showLoadMore && (
                  <button
                    type="button"
                    disabled={cloudBusy}
                    onClick={() => void handlePullCloud(true)}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#FDF6E7] text-[#92400E] border border-[#F2E2BA] text-xs font-semibold disabled:opacity-50"
                  >
                    <span>{cloudBusy ? 'Cargando...' : 'Cargar más'}</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold"
            >
              <Download className="w-4 h-4" />
              <span>CSV / Excel</span>
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#FFD768] text-[#1C1917] text-xs font-semibold"
            >
              <FileText className="w-4 h-4" />
              <span>Exportar PDF</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir</span>
            </button>
          </div>
        </div>

        {/* Period Presets */}
        <div className="flex flex-wrap items-center gap-3 no-print">
          <div className="inline-flex flex-wrap max-w-full p-1 rounded-xl bg-[#F3EDE2] dark:bg-[#24201C] gap-1">
            {PRESET_OPTIONS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelectedEvolutionIndex(null);
                  setPreset(p.id);
                }}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  preset === p.id
                    ? 'bg-white dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F4EFE6] shadow-xs'
                    : 'text-[#6E675F] dark:text-[#A8A29E]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="sr-only" htmlFor="adv-custom-start">
                Fecha inicial
              </label>
              <input
                id="adv-custom-start"
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#161412] border border-[#E7DFD1] dark:border-[#35302A]"
              />
              <span>a</span>
              <label className="sr-only" htmlFor="adv-custom-end">
                Fecha final
              </label>
              <input
                id="adv-custom-end"
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#161412] border border-[#E7DFD1] dark:border-[#35302A]"
              />
            </div>
          )}
        </div>

        {feedbackMsg && (
          <div
            role="status"
            className="rounded-xl bg-[#E8F4FD] dark:bg-sky-950/40 text-[#1E40AF] dark:text-sky-200 px-4 py-2.5 text-xs font-medium"
          >
            {feedbackMsg}
          </div>
        )}
        {exportMessage && (
          <div
            role="status"
            className="rounded-xl bg-[#EBF7EE] dark:bg-emerald-950/40 text-[#166534] dark:text-emerald-200 px-4 py-2 text-xs font-medium"
          >
            {exportMessage}
          </div>
        )}
      </section>

      {/* Coverage / Partial History Caveats */}
      {analytics.dataCompleteness.warnings.length > 0 && (
        <div className="rounded-2xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-[#7C5B10] dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Sobre los registros consultados</span>
          </div>
          <ul className="list-disc pl-5 text-xs text-[#57534E] dark:text-[#E7DFD1] space-y-1">
            {analytics.dataCompleteness.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* EXECUTIVE DASHBOARD (Initially visible, clean & owner-friendly) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] p-4 space-y-1.5">
          <div className="text-xs font-semibold text-[#7C5B10] dark:text-amber-300">
            Ventas totales del período
          </div>
          <div className="text-2xl font-bold tabular-nums text-[#1C1917] dark:text-[#F4EFE6]">
            {formatCOP(ex.netSalesCop)}
          </div>
          <div className="text-[11px] text-[#6E675F] dark:text-[#D6D3D1] tabular-nums">
            Sin impuestos ni propinas · Cobrado con imp./prop.: {formatCOP(ex.totalBilledCop)}
          </div>
          <DeltaCaption
            delta={ex.comparison.netSales}
            hasPreviousData={ex.comparison.hasPreviousData && !analytics.dataCompleteness.isPotentiallyIncompleteHistory}
            previousLabel={analytics.previousRange.label}
          />
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-1.5">
          <div className="text-xs font-semibold text-[#6E675F] dark:text-[#A8A29E]">
            Pedidos pagados
          </div>
          <div className="text-2xl font-bold tabular-nums text-[#1C1917] dark:text-[#F4EFE6]">
            {ex.paidOrdersCount}
          </div>
          <div className="text-[11px] text-[#6E675F] dark:text-[#A8A29E] tabular-nums">
            {ex.unitsSold} plato(s) y bebida(s) vendido(s)
          </div>
          <DeltaCaption
            delta={ex.comparison.paidOrders}
            hasPreviousData={ex.comparison.hasPreviousData && !analytics.dataCompleteness.isPotentiallyIncompleteHistory}
            isCurrency={false}
            previousLabel={analytics.previousRange.label}
          />
        </div>

        <div className="rounded-2xl bg-[#EBF7EE] dark:bg-emerald-950/35 border border-[#CDE9D4] dark:border-emerald-900/50 p-4 space-y-1.5">
          <div className="text-xs font-semibold text-[#166534] dark:text-emerald-300">
            Consumo promedio por pedido
          </div>
          <div className="text-2xl font-bold tabular-nums text-[#1C1917] dark:text-[#F4EFE6]">
            {formatCOP(ex.avgTicketNetCop)}
          </div>
          <div className="text-[11px] text-[#166534]/80 dark:text-emerald-200/80">
            Promedio por cuenta antes de impuestos y propina
          </div>
          <DeltaCaption
            delta={ex.comparison.avgTicketNet}
            hasPreviousData={ex.comparison.hasPreviousData && !analytics.dataCompleteness.isPotentiallyIncompleteHistory}
            previousLabel={analytics.previousRange.label}
          />
        </div>

        <div className="rounded-2xl bg-[#E8F4FD] dark:bg-sky-950/35 border border-[#C8E3F8] dark:border-sky-900/50 p-4 space-y-1.5">
          <div className="text-xs font-semibold text-[#1E40AF] dark:text-sky-300">
            Descuentos concedidos
          </div>
          <div className="text-2xl font-bold tabular-nums text-[#1C1917] dark:text-[#F4EFE6]">
            {formatCOP(ex.discountsCop)}
          </div>
          <div className="text-[11px] text-[#1E40AF]/80 dark:text-sky-200/80 tabular-nums">
            {ex.grossSalesCop > 0
              ? `${((ex.discountsCop / ex.grossSalesCop) * 100).toFixed(1)}% sobre precios de carta`
              : 'Sin ventas brutas registradas'}
          </div>
          <DeltaCaption
            delta={ex.comparison.discounts}
            hasPreviousData={ex.comparison.hasPreviousData && !analytics.dataCompleteness.isPotentiallyIncompleteHistory}
            previousLabel={analytics.previousRange.label}
            invertSentiment
          />
        </div>
      </section>

      {/* Simple Sales Evolution Chart + Top 3 Products + Peak Day & Hour */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#1C1917] dark:text-[#F4EFE6]">
                {isSingleDay ? 'Cómo se movieron tus ventas por hora' : 'Evolución de ventas'}
              </h3>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A29E]">
                {activePoint
                  ? `${activePoint.fullLabel}: ${formatCOP(activePoint.valueCop)}`
                  : isSingleDay
                  ? 'Toca o pasa el cursor sobre una barra para ver el detalle por hora.'
                  : 'Toca o pasa el cursor sobre una fecha para ver cuánto vendiste.'}
              </p>
            </div>
          </div>

          {ex.paidOrdersCount === 0 || evolutionPoints.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#78716C] dark:text-[#A8A29E]">
              Aún no hay ventas pagadas registradas en este período.
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-end gap-1.5 h-44 pt-3 overflow-x-auto pb-1">
                {evolutionPoints.map((pt, idx) => {
                  const pct =
                    pt.valueCop > 0
                      ? Math.max(8, Math.round((pt.valueCop / maxEvolutionCop) * 100))
                      : 3;
                  const isSelected = selectedEvolutionIndex === idx;
                  return (
                    <button
                      key={pt.key}
                      type="button"
                      onClick={() =>
                        setSelectedEvolutionIndex((cur) => (cur === idx ? null : idx))
                      }
                      onMouseEnter={() => setSelectedEvolutionIndex(idx)}
                      title={`${pt.fullLabel} — ${formatCOP(pt.valueCop)}`}
                      className="flex-1 min-w-[22px] h-full flex flex-col items-center justify-end gap-1.5 group focus:outline-none"
                    >
                      <div className="w-full flex-1 flex items-end">
                        <div
                          className={`w-full rounded-t-md transition-all ${
                            pt.valueCop <= 0
                              ? 'bg-[#EFE9DE] dark:bg-[#2B2621]'
                              : isSelected
                              ? 'bg-[#D97706]'
                              : 'bg-[#F5B82E] group-hover:bg-[#D99B16]'
                          }`}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-[#78716C] dark:text-[#A8A29E] tabular-nums whitespace-nowrap">
                        {pt.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <div className="lg:col-span-5 space-y-5">
          {/* Top 3 Products */}
          <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-[#D99B16]" />
              <h3 className="text-sm font-bold text-[#1C1917] dark:text-[#F4EFE6]">
                Tres productos más vendidos
              </h3>
            </div>
            {top3Products.length === 0 ? (
              <p className="text-xs text-[#78716C] dark:text-[#A8A29E]">
                Sin productos vendidos en este período.
              </p>
            ) : (
              <div className="space-y-2.5">
                {top3Products.map((p, idx) => (
                  <div
                    key={p.productId}
                    className="flex items-center justify-between gap-3 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 h-6 rounded-lg bg-[#FFD768] text-[#1C1917] text-xs font-bold flex items-center justify-center shrink-0 tabular-nums">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#1C1917] dark:text-[#F4EFE6] truncate">
                          {p.name}
                        </div>
                        <div className="text-[11px] text-[#6E675F] dark:text-[#A8A29E] tabular-nums">
                          {p.qty} uds. vendidas
                        </div>
                      </div>
                    </div>
                    <div className="text-xs font-bold tabular-nums text-[#1C1917] dark:text-[#F4EFE6] shrink-0">
                      {formatCOP(p.grossLineSalesCop)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Peak Day & Hour */}
          <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#D99B16]" />
              <h3 className="text-sm font-bold text-[#1C1917] dark:text-[#F4EFE6]">
                Día y horario de mayor actividad
              </h3>
            </div>
            {ex.paidOrdersCount === 0 ? (
              <p className="text-xs text-[#78716C] dark:text-[#A8A29E]">
                Sin suficientes ventas para identificar tus horas fuertes.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3 space-y-0.5">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Día más fuerte</div>
                  <div className="text-sm font-bold text-[#1C1917] dark:text-[#F4EFE6]">
                    {bestDay && bestDay.ordersCount > 0 ? bestDay.fullLabel : 'Sin datos'}
                  </div>
                  {bestDay && bestDay.ordersCount > 0 && (
                    <div className="text-[11px] text-[#6E675F] dark:text-[#A8A29E] tabular-nums">
                      {formatCOP(bestDay.netSalesCop)} · {bestDay.ordersCount} pedidos
                    </div>
                  )}
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3 space-y-0.5">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Horario pico</div>
                  <div className="text-sm font-bold text-[#1C1917] dark:text-[#F4EFE6] tabular-nums">
                    {peakHour ? peakHour.label : 'Sin datos'}
                  </div>
                  {peakHour && (
                    <div className="text-[11px] text-[#6E675F] dark:text-[#A8A29E] tabular-nums">
                      {formatCOP(peakHour.netSalesCop)} · {peakHour.ordersCount} pedidos
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Brief Findings Summary */}
      {assistantReport && (
        <section className="rounded-2xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] p-5 space-y-2.5">
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-[#92400E] dark:text-amber-300" />
            <h3 className="text-sm font-bold text-[#1C1917] dark:text-[#F4EFE6]">
              Lo más importante de este período
            </h3>
          </div>
          <div className="space-y-1.5 text-xs leading-relaxed text-[#3F3A34] dark:text-[#E7DFD1]">
            {assistantReport.executiveSummaryParagraphs.slice(0, 3).map((p, idx) => (
              <p key={idx}>{p}</p>
            ))}
            {assistantReport.alerts.length > 0 && (
              <p className="font-semibold text-[#92400E] dark:text-amber-300 pt-1">
                Atención: {assistantReport.alerts[0].title} —{' '}
                {assistantReport.alerts[0].observedFinding}
              </p>
            )}
          </div>
        </section>
      )}

      {/* COLLAPSIBLE DETAILED SECTIONS (ALL CLOSED BY DEFAULT) */}
      <div className="space-y-3">
        <div className="text-xs font-semibold text-[#6E675F] dark:text-[#A8A29E] px-1">
          Si quieres profundizar más, abre cualquiera de estas secciones:
        </div>

        {/* 1. Detalles financieros */}
        <CollapsibleDetailCard
          id="detail-financial"
          title="Detalles financieros"
          subtitle="Impuestos, propinas, cancelaciones, abonos abiertos y medios de pago"
          icon={<Wallet className="w-4 h-4" />}
          open={openDetails.financial}
          onToggle={() => toggleDetail('financial')}
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                <div className="text-[#6E675F] dark:text-[#A8A29E]">Precio base de platos</div>
                <div className="text-base font-bold tabular-nums mt-0.5">
                  {formatCOP(ex.grossSalesCop)}
                </div>
              </div>
              <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                <div className="text-[#6E675F] dark:text-[#A8A29E]">Descuentos</div>
                <div className="text-base font-bold tabular-nums mt-0.5 text-rose-700 dark:text-rose-300">
                  -{formatCOP(ex.discountsCop)}
                </div>
              </div>
              <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                <div className="text-[#6E675F] dark:text-[#A8A29E]">Impuestos (IVA + INC)</div>
                <div className="text-base font-bold tabular-nums mt-0.5">
                  {formatCOP(ex.taxesCop)}
                </div>
                {(ex.ivaTaxCop > 0 || ex.incTaxCop > 0) && (
                  <div className="text-[10px] opacity-75 tabular-nums">
                    IVA {formatCOP(ex.ivaTaxCop)} · INC {formatCOP(ex.incTaxCop)}
                  </div>
                )}
              </div>
              <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                <div className="text-[#6E675F] dark:text-[#A8A29E]">Propinas</div>
                <div className="text-base font-bold tabular-nums mt-0.5">
                  {formatCOP(ex.tipsCop)}
                </div>
              </div>
              <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                <div className="text-[#6E675F] dark:text-[#A8A29E]">Cancelaciones</div>
                <div className="text-base font-bold tabular-nums mt-0.5">
                  {ex.cancelledOrdersCount} ped. · {ex.cancelledItemsCount} ítems
                </div>
              </div>
              <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                <div className="text-[#6E675F] dark:text-[#A8A29E]">Abonos en mesas abiertas</div>
                <div className="text-base font-bold tabular-nums mt-0.5">
                  {ex.partialOrdersCount} ({formatCOP(ex.partialPaidAmountCop)})
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4 space-y-3 text-xs">
              <div className="font-bold">Cómo pagaron y separación de caja</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Reportado en turnos de caja</div>
                  <div className="font-bold tabular-nums mt-0.5">
                    {formatCOP(ex.cashSeparation.cashSessionSalesReportedCop)} (
                    {ex.cashSeparation.sessionsCount} turno(s))
                  </div>
                </div>
                <div>
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Entradas / salidas de caja</div>
                  <div className="font-bold tabular-nums mt-0.5">
                    +{formatCOP(ex.cashSeparation.cashIncomesCop)} / -
                    {formatCOP(ex.cashSeparation.cashOutflowsCop)}
                  </div>
                </div>
              </div>
              {ex.cashSeparation.paymentMethods.length > 0 && (
                <div className="pt-1 border-t border-[#E7DFD1] dark:border-[#35302A] flex flex-wrap gap-x-4 gap-y-1">
                  {ex.cashSeparation.paymentMethods.map((m) => (
                    <span key={m.methodName} className="tabular-nums">
                      <strong>{m.methodName}:</strong> {formatCOP(m.amountCop)} (
                      {m.sharePct.toFixed(1)}%)
                    </span>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-[#6E675F] dark:text-[#A8A29E] flex items-start gap-1.5">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{ex.expensesContext.note}</span>
              </p>
            </div>
          </div>
        </CollapsibleDetailCard>

        {/* 2. Productos y categorías */}
        <CollapsibleDetailCard
          id="detail-products"
          title="Productos y categorías"
          subtitle="Desempeño por categoría, tabla completa de platos y referencias sin venta"
          icon={<Package className="w-4 h-4" />}
          open={openDetails.products}
          onToggle={() => toggleDetail('products')}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-[#6E675F] dark:text-[#A8A29E] max-w-2xl">
              {analytics.products.lineRevenueNote}
            </p>
            <div className="inline-flex p-1 rounded-xl bg-[#F3EDE2] dark:bg-[#24201C] gap-1 text-xs no-print">
              {(['ALL', 'A', 'B', 'C'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setAbcFilter(tier)}
                  className={`px-2.5 py-1 rounded-lg font-semibold ${
                    abcFilter === tier
                      ? 'bg-white dark:bg-[#201D1A] shadow-xs'
                      : 'text-[#6E675F]'
                  }`}
                >
                  {tier === 'ALL' ? 'Todos' : `Grupo ${tier}`}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4 space-y-2">
              <div className="font-bold">Categorías más vendidas</div>
              {analytics.products.categories.length === 0 ? (
                <p className="text-[#78716C]">Sin categorías vendidas.</p>
              ) : (
                analytics.products.categories.slice(0, 6).map((c) => (
                  <div key={c.categoryId} className="flex justify-between gap-2 tabular-nums">
                    <span className="truncate">{c.categoryName}</span>
                    <span className="font-semibold shrink-0">
                      {formatCOP(c.grossLineSalesCop)} ({c.sharePct.toFixed(1)}%)
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4 space-y-2">
              <div className="font-bold">Platos con menor salida</div>
              {analytics.products.lowestRotation.length === 0 ? (
                <p className="text-[#78716C]">Sin ventas registradas.</p>
              ) : (
                analytics.products.lowestRotation.slice(0, 5).map((p) => (
                  <div key={p.productId} className="flex justify-between gap-2 tabular-nums">
                    <span className="truncate">{p.name}</span>
                    <span className="font-semibold shrink-0">{p.qty} uds.</span>
                  </div>
                ))
              )}
            </div>

            <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4 space-y-2">
              <div className="font-bold">
                Disponibles sin ventas ({analytics.products.zeroRotationAvailable.length})
              </div>
              {analytics.products.zeroRotationAvailable.length === 0 ? (
                <p className="text-[#78716C]">
                  Todos los platos disponibles tuvieron movimiento en este período.
                </p>
              ) : (
                analytics.products.zeroRotationAvailable.slice(0, 5).map((z) => (
                  <div key={z.productId} className="flex justify-between gap-2 tabular-nums">
                    <span className="truncate">{z.name}</span>
                    <span className="text-[#6E675F] shrink-0">{formatCOP(z.priceCop)}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          {filteredProducts.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E7DFD1] dark:border-[#35302A] text-[#6E675F] dark:text-[#A8A29E]">
                    <th className="py-2 pr-3 font-semibold">Producto</th>
                    <th className="py-2 pr-3 font-semibold">Categoría</th>
                    <th className="py-2 pr-3 font-semibold text-center">Importancia</th>
                    <th className="py-2 pr-3 font-semibold text-right">Unidades</th>
                    <th className="py-2 pr-3 font-semibold text-right">Ventas</th>
                    <th className="py-2 pr-3 font-semibold text-right">% del menú</th>
                    <th className="py-2 font-semibold text-right">Vs. anterior</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3EDE2] dark:divide-[#2C2722] tabular-nums">
                  {filteredProducts.slice(0, 25).map((p) => (
                    <tr key={p.productId}>
                      <td className="py-2 pr-3 font-medium">{p.name}</td>
                      <td className="py-2 pr-3 text-[#6E675F] dark:text-[#A8A29E]">
                        {p.categoryName}
                      </td>
                      <td className="py-2 pr-3 text-center">
                        <span
                          className={`inline-block px-2 py-0.5 rounded font-bold ${
                            p.abcClass === 'A'
                              ? 'bg-[#FDF6E7] text-[#92400E] dark:bg-amber-950/50 dark:text-amber-300'
                              : p.abcClass === 'B'
                              ? 'bg-[#E8F4FD] text-[#1E40AF] dark:bg-sky-950/50 dark:text-sky-300'
                              : 'bg-[#F4EFE6] text-[#57534E] dark:bg-[#292521] dark:text-[#A8A29E]'
                          }`}
                        >
                          {p.abcClass}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-right">{p.qty}</td>
                      <td className="py-2 pr-3 text-right font-semibold">
                        {formatCOP(p.grossLineSalesCop)}
                      </td>
                      <td className="py-2 pr-3 text-right">{p.shareRevenuePct.toFixed(1)}%</td>
                      <td className="py-2 text-right">
                        {p.salesDeltaPct === null
                          ? 'N/D'
                          : `${p.salesDeltaPct >= 0 ? '+' : ''}${p.salesDeltaPct.toFixed(1)}%`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CollapsibleDetailCard>

        {/* 3. Horarios de mayor actividad */}
        <CollapsibleDetailCard
          id="detail-schedule"
          title="Horarios de mayor actividad"
          subtitle="Detalle por hora del día, días de la semana y mapa de calor"
          icon={<Clock className="w-4 h-4" />}
          open={openDetails.schedule}
          onToggle={() => toggleDetail('schedule')}
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4 space-y-3">
              <div className="text-xs font-bold">Ventas por hora del día (00h–23h)</div>
              {ex.paidOrdersCount === 0 ? (
                <p className="text-xs text-[#78716C] py-6 text-center">Sin ventas registradas.</p>
              ) : (
                <>
                  <div className="flex items-end gap-1 h-28 pt-2">
                    {analytics.hourly.map((h) => {
                      const heightPct =
                        h.netSalesCop > 0
                          ? Math.max(6, Math.round((h.netSalesCop / maxHourSales) * 100))
                          : 2;
                      return (
                        <div
                          key={h.hour}
                          title={`${h.label}: ${formatCOP(h.netSalesCop)} · ${h.ordersCount} pedidos`}
                          className="flex-1 flex flex-col items-center justify-end h-full"
                        >
                          <div
                            className={`w-full rounded-t ${
                              h.ordersCount > 0
                                ? 'bg-[#F5B82E]'
                                : 'bg-[#E8E0D2] dark:bg-[#3A332C]'
                            }`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex justify-between text-[10px] text-[#78716C] tabular-nums">
                    <span>00h</span>
                    <span>06h</span>
                    <span>12h</span>
                    <span>18h</span>
                    <span>23h</span>
                  </div>
                </>
              )}
              {analytics.lowDemandWindows.length > 0 && (
                <div className="pt-2 border-t border-[#E7DFD1] dark:border-[#35302A] text-xs space-y-1">
                  <div className="font-semibold text-[#6E675F] dark:text-[#A8A29E]">
                    Horarios más tranquilos dentro de tu operación
                  </div>
                  {analytics.lowDemandWindows.slice(0, 3).map((w) => (
                    <div key={w.label} className="flex justify-between tabular-nums">
                      <span>
                        {w.label} ({w.ordersCount} ped.)
                      </span>
                      <span className="font-semibold">{formatCOP(w.netSalesCop)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4 space-y-2.5">
              <div className="text-xs font-bold">Desempeño por día de la semana</div>
              {analytics.weekdays.map((w) => (
                <div key={w.weekdayIndex} className="space-y-1 text-xs">
                  <div className="flex justify-between tabular-nums">
                    <span className="font-medium">
                      {w.fullLabel} ({w.ordersCount} ped.)
                    </span>
                    <span className="font-semibold">
                      {formatCOP(w.netSalesCop)}
                      {w.ordersCount > 0 ? ` · Prom. ${formatCOP(w.avgTicketNetCop)}` : ''}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#E8E0D2] dark:bg-[#3A332C] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#F5B82E]"
                      style={{
                        width: `${
                          w.netSalesCop > 0
                            ? Math.max(4, Math.round((w.netSalesCop / maxWeekdaySales) * 100))
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto pt-1">
            <div className="min-w-[640px] space-y-1">
              <div className="text-xs font-bold mb-2">Mapa de actividad (día y hora)</div>
              <div className="grid grid-cols-[44px_repeat(24,minmax(0,1fr))] gap-1 text-[10px] text-[#78716C] tabular-nums">
                <span />
                {Array.from({ length: 24 }, (_, h) => (
                  <span key={h} className="text-center">
                    {h % 2 === 0 ? String(h).padStart(2, '0') : ''}
                  </span>
                ))}
              </div>
              {analytics.heatmap.map((row, wIdx) => (
                <div
                  key={wIdx}
                  className="grid grid-cols-[44px_repeat(24,minmax(0,1fr))] gap-1 items-center"
                >
                  <span className="text-[11px] font-semibold text-[#57534E] dark:text-[#D6D3D1]">
                    {analytics.weekdays[wIdx].shortLabel}
                  </span>
                  {row.map((cell) => {
                    const cls =
                      cell.ordersCount === 0
                        ? 'bg-[#F4EFE6] dark:bg-[#292521]'
                        : cell.intensity >= 0.75
                        ? 'bg-[#D97706]'
                        : cell.intensity >= 0.45
                        ? 'bg-[#F5B82E]'
                        : cell.intensity >= 0.2
                        ? 'bg-[#FDE68A] dark:bg-[#854D0E]'
                        : 'bg-[#FEF3C7] dark:bg-[#573B12]';
                    return (
                      <div
                        key={cell.hour}
                        title={`${analytics.weekdays[wIdx].fullLabel} ${String(cell.hour).padStart(
                          2,
                          '0'
                        )}:00 — ${cell.ordersCount} pedidos · ${formatCOP(cell.netSalesCop)}`}
                        className={`h-5 rounded ${cls}`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </CollapsibleDetailCard>

        {/* 4. Mesas y servicio */}
        <CollapsibleDetailCard
          id="detail-service"
          title="Mesas y servicio"
          subtitle="Canales de atención, rotación por mesa y ventas por mesero"
          icon={<Users className="w-4 h-4" />}
          open={openDetails.service}
          onToggle={() => toggleDetail('service')}
        >
          {!analytics.service.sufficientData ? (
            <p className="text-xs text-[#6E675F] dark:text-[#A8A29E] rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4">
              {analytics.service.insufficientReason}
            </p>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Canales de venta</div>
                  <div className="font-bold mt-0.5 tabular-nums">
                    Mesa: {analytics.service.dineInPaidOrdersCount} · Llevar:{' '}
                    {analytics.service.takeawayPaidOrdersCount} · Directo:{' '}
                    {analytics.service.directPaidOrdersCount}
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Tiempo apertura a cierre</div>
                  <div className="font-bold mt-0.5 tabular-nums">
                    {analytics.service.avgOpenToCloseMinutes === null
                      ? 'Sin datos válidos'
                      : `${analytics.service.avgOpenToCloseMinutes} min (${analytics.service.validDurationOrdersCount} ped.)`}
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Uso promedio por mesa</div>
                  <div className="font-bold mt-0.5 tabular-nums">
                    {analytics.service.estimatedTurnoverPerTable === null
                      ? 'Muestra insuficiente (<5 ped.)'
                      : `${analytics.service.estimatedTurnoverPerTable} ped./mesa/día`}
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-[#6E675F] dark:text-[#A8A29E]">
                {analytics.service.durationLabel}
              </p>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <div className="space-y-2">
                  <div className="font-bold">Mesas con mayor venta</div>
                  {analytics.service.topTablesByRevenue.length === 0 ? (
                    <p className="text-[#78716C]">Sin pedidos en mesa en este período.</p>
                  ) : (
                    analytics.service.topTablesByRevenue.map((t) => (
                      <div
                        key={t.tableId}
                        className="flex justify-between items-center py-1.5 border-b border-[#F3EDE2] dark:border-[#2C2722] tabular-nums"
                      >
                        <span>
                          <strong>{t.tableName}</strong> ({t.ordersCount} ped. · Prom.{' '}
                          {formatCOP(t.avgTicketNetCop)})
                        </span>
                        <span className="font-semibold">{formatCOP(t.netSalesCop)}</span>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2">
                  <div className="font-bold">Ventas por mesero</div>
                  {analytics.service.waiters.map((w) => (
                    <div
                      key={w.waiterId}
                      className="flex justify-between items-center py-1.5 border-b border-[#F3EDE2] dark:border-[#2C2722] tabular-nums"
                    >
                      <span>
                        <strong>{w.waiterName}</strong> ({w.ordersCount} ped. ·{' '}
                        {w.sharePct.toFixed(1)}%)
                      </span>
                      <span className="font-semibold">
                        {formatCOP(w.netSalesCop)} · Prom. {formatCOP(w.avgTicketNetCop)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </CollapsibleDetailCard>

        {/* 5. Promociones */}
        <CollapsibleDetailCard
          id="detail-promotions"
          title="Promociones"
          subtitle="Pedidos con oferta, descuentos aplicados y comparación de consumo"
          icon={<Tag className="w-4 h-4" />}
          open={openDetails.promotions}
          onToggle={() => toggleDetail('promotions')}
        >
          {analytics.promotions.promoOrdersCount === 0 ? (
            <p className="text-xs text-[#6E675F] dark:text-[#A8A29E] rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4">
              No se registran pedidos pagados con promociones de carta aplicadas en{' '}
              {analytics.range.label}.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Pedidos con promoción</div>
                  <div className="text-lg font-bold tabular-nums mt-0.5">
                    {analytics.promotions.promoOrdersCount} (
                    {analytics.promotions.promoShareOrdersPct.toFixed(1)}%)
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Descuentos por ofertas</div>
                  <div className="text-lg font-bold tabular-nums mt-0.5">
                    {formatCOP(analytics.promotions.totalPromoDiscountCop)}
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Consumo CON promoción</div>
                  <div className="text-lg font-bold tabular-nums mt-0.5">
                    {analytics.promotions.avgTicketWithPromoNetCop === null
                      ? 'N/D'
                      : formatCOP(analytics.promotions.avgTicketWithPromoNetCop)}
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Consumo SIN promoción</div>
                  <div className="text-lg font-bold tabular-nums mt-0.5">
                    {analytics.promotions.avgTicketWithoutPromoNetCop === null
                      ? 'N/D'
                      : formatCOP(analytics.promotions.avgTicketWithoutPromoNetCop)}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                {analytics.promotions.offers.map((o) => (
                  <div
                    key={o.offerId}
                    className="flex flex-wrap justify-between items-center gap-2 py-2 border-b border-[#F3EDE2] dark:border-[#2C2722] tabular-nums"
                  >
                    <span className="font-semibold">{o.name}</span>
                    <span>
                      {o.ordersCount} pedidos · Descuento {formatCOP(o.totalDiscountCop)} · Ventas{' '}
                      <strong>{formatCOP(o.netSalesCop)}</strong> (Prom.{' '}
                      {formatCOP(o.avgTicketNetCop)})
                    </span>
                  </div>
                ))}
              </div>

              <p className="text-[11px] text-[#6E675F] dark:text-[#A8A29E]">
                {analytics.promotions.disclaimer}
              </p>
            </div>
          )}
        </CollapsibleDetailCard>
      </div>
    </div>
  );
};
