import React, { useDeferredValue, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Clock,
  CloudDownload,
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

type FocusSection = 'all' | 'executive' | 'time' | 'products' | 'service' | 'promotions';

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

const SECTION_FILTERS: readonly { id: FocusSection; label: string }[] = [
  { id: 'all', label: 'Vista completa' },
  { id: 'executive', label: 'Resumen' },
  { id: 'time', label: 'Horarios y mapa' },
  { id: 'products', label: 'Productos y ABC' },
  { id: 'service', label: 'Mesas y meseros' },
  { id: 'promotions', label: 'Promociones' },
];

function DeltaCaption({
  delta,
  hasPreviousData,
  isCurrency = true,
  previousLabel,
}: {
  delta: MetricDelta;
  hasPreviousData: boolean;
  isCurrency?: boolean;
  previousLabel: string;
}) {
  if (!hasPreviousData) {
    return (
      <span className="text-[11px] text-[#78716C] dark:text-[#A8A29E]">
        Sin base comparativa en {previousLabel}
      </span>
    );
  }
  const positive = delta.deltaCop >= 0;
  const formattedDiff = isCurrency
    ? `${positive ? '+' : ''}${formatCOP(delta.deltaCop)}`
    : `${positive ? '+' : ''}${delta.deltaCop}`;
  const pct =
    delta.deltaPct === null ? 'N/D %' : `${delta.deltaPct >= 0 ? '+' : ''}${delta.deltaPct.toFixed(1)}%`;

  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums ${
        positive
          ? 'text-emerald-700 dark:text-emerald-300'
          : 'text-rose-700 dark:text-rose-300'
      }`}
    >
      {positive ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
      <span>
        {pct} ({formattedDiff}) vs. anterior
      </span>
    </span>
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
    firebaseUser, accountSession,
  } = useComandero();

  // All hooks MUST precede any conditional return
  const [focusSection, setFocusSection] = useState<FocusSection>('all');
  const [abcFilter, setAbcFilter] = useState<'ALL' | 'A' | 'B' | 'C'>('ALL');
  const [exportMessage, setExportMessage] = useState('');

  const {preset,customStart,customEnd,nowMs,historyLoadedForRange}=props;
  const setPreset=props.onPresetChange,setCustomStart=props.onCustomStartChange,setCustomEnd=props.onCustomEndChange;
  const range = useMemo(
    () => resolveBogotaPeriodRange(preset, customStart, customEnd, nowMs),
    [preset, customStart, customEnd, nowMs]
  );

  const deferredOrders = useDeferredValue(orders);
  const deferredProducts = useDeferredValue(products);
  const deferredTables = useDeferredValue(tables);
  const deferredCashSessions = useDeferredValue(cashSessions);

  const access = firebaseUser?.emailVerified && accountSession.mode==='active'
    ? canAccessProAnalytics(role, entitlement)
    : {allowed:false,reason:'Se requiere una sesión autorizada y vigente en este dispositivo.'};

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

  const cloudBusy=props.cloudLoading,feedbackMsg=props.cloudFeedback,showLoadMore=props.historyHasMore;
  const handlePullCloud = async (loadMore=false) => {
    await props.onPullHistoryForRange(range.startMs,range.endMs,loadMore);
  };

  const handleExportCsv = () => {
    downloadAdvancedAnalyticsCsv(analytics, assistantReport || undefined, restaurant);
    setExportMessage('Archivo CSV exportado correctamente.');
  };

  const handleExportPdf = () => {
    generateAdvancedAnalyticsPdf(analytics, assistantReport || undefined, restaurant);
    setExportMessage('Reporte PDF generado correctamente.');
  };

  const ex = analytics.executive;
  const maxHourSales = Math.max(1, ...analytics.hourly.map((h) => h.netSalesCop));
  const maxWeekdaySales = Math.max(1, ...analytics.weekdays.map((w) => w.netSalesCop));
  const maxDailySales = Math.max(1, ...analytics.dailySeries.map((d) => d.netSalesCop));

  const showSection = (id: Exclude<FocusSection, 'all'>) =>
    focusSection === 'all' || focusSection === id;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[#D99B16]" />
              <h2 className="text-lg font-bold">Análisis avanzado · Pro</h2>
              <span className="text-[11px] font-bold bg-[#FFD768] text-[#1C1917] px-2 py-0.5 rounded-md">
                PRO
              </span>
            </div>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A29E] mt-1">
              Métricas en zona horaria Colombia (America/Bogota) · Período: {analytics.range.label} ({analytics.range.startDate} a {analytics.range.endDate}) vs. {analytics.previousRange.label}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            {isCloudLinked && isOnline && (
              <>
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() => void handlePullCloud(false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold disabled:opacity-50"
                >
                  <CloudDownload className="w-4 h-4 text-[#D99B16]" />
                  <span>{cloudBusy ? 'Consultando...' : 'Traer historial guardado'}</span>
                </button>
                {showLoadMore && (
                  <button
                    type="button"
                    disabled={cloudBusy}
                    onClick={() => void handlePullCloud(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FDF6E7] text-[#92400E] border border-[#F2E2BA] text-xs font-semibold disabled:opacity-50"
                  >
                    <span>{cloudBusy ? 'Cargando...' : 'Cargar más'}</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold"
            >
              <Download className="w-4 h-4" />
              <span>CSV / Excel</span>
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FFD768] text-[#1C1917] text-xs font-semibold"
            >
              <FileText className="w-4 h-4" />
              <span>Exportar PDF</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir</span>
            </button>
          </div>
        </div>

        {/* Period Selector */}
        <div className="flex flex-wrap items-center gap-3 no-print">
          <div className="inline-flex flex-wrap max-w-full p-1 rounded-xl bg-[#F3EDE2] dark:bg-[#24201C] gap-1">
            {PRESET_OPTIONS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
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
              <label className="sr-only" htmlFor="adv-custom-start">Fecha inicial</label>
              <input
                id="adv-custom-start"
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#161412] border border-[#E7DFD1] dark:border-[#35302A]"
              />
              <span>a</span>
              <label className="sr-only" htmlFor="adv-custom-end">Fecha final</label>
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

        {/* Sub-section Focus Switcher */}
        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#F1EAE0] dark:border-[#2E2924] no-print">
          {SECTION_FILTERS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setFocusSection(s.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                focusSection === s.id
                  ? 'bg-[#1C1917] text-white dark:bg-[#FFD768] dark:text-[#1C1917]'
                  : 'bg-[#FAF7F2] dark:bg-[#292521] text-[#57534E] dark:text-[#D6D3D1]'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {feedbackMsg && (
          <div role="status" className="rounded-xl bg-[#E8F4FD] dark:bg-sky-950/40 text-[#1E40AF] dark:text-sky-200 px-4 py-2.5 text-xs font-medium">
            {feedbackMsg}
          </div>
        )}
        {exportMessage && (
          <div role="status" className="rounded-xl bg-[#EBF7EE] dark:bg-emerald-950/40 text-[#166534] dark:text-emerald-200 px-4 py-2 text-xs font-medium">
            {exportMessage}
          </div>
        )}
      </section>

      {/* Data completeness warnings */}
      {analytics.dataCompleteness.warnings.length > 0 && (
        <div className="rounded-2xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-[#7C5B10] dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Contexto y cobertura de los datos analizados</span>
          </div>
          <ul className="list-disc pl-5 text-xs text-[#57534E] dark:text-[#E7DFD1] space-y-1">
            {analytics.dataCompleteness.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* 1. Executive Summary */}
      {showSection('executive') && (
        <section className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] p-4 space-y-1">
              <div className="text-xs font-semibold text-[#7C5B10] dark:text-amber-300">
                Ventas netas (sin imp./propina)
              </div>
              <div className="text-2xl font-bold tabular-nums">{formatCOP(ex.netSalesCop)}</div>
              <DeltaCaption
                delta={ex.comparison.netSales}
                hasPreviousData={ex.comparison.hasPreviousData}
                previousLabel={analytics.previousRange.label}
              />
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-1">
              <div className="text-xs font-semibold text-[#6E675F] dark:text-[#A8A29E]">
                Total facturado (con imp. y propinas)
              </div>
              <div className="text-2xl font-bold tabular-nums">{formatCOP(ex.totalBilledCop)}</div>
              <DeltaCaption
                delta={ex.comparison.totalBilled}
                hasPreviousData={ex.comparison.hasPreviousData}
                previousLabel={analytics.previousRange.label}
              />
            </div>

            <div className="rounded-2xl bg-[#EBF7EE] dark:bg-emerald-950/35 border border-[#CDE9D4] dark:border-emerald-900/50 p-4 space-y-1">
              <div className="text-xs font-semibold text-[#166534] dark:text-emerald-300">
                Ticket promedio neto
              </div>
              <div className="text-2xl font-bold tabular-nums">{formatCOP(ex.avgTicketNetCop)}</div>
              <DeltaCaption
                delta={ex.comparison.avgTicketNet}
                hasPreviousData={ex.comparison.hasPreviousData}
                previousLabel={analytics.previousRange.label}
              />
            </div>

            <div className="rounded-2xl bg-[#E8F4FD] dark:bg-sky-950/35 border border-[#C8E3F8] dark:border-sky-900/50 p-4 space-y-1">
              <div className="text-xs font-semibold text-[#1E40AF] dark:text-sky-300">
                Pedidos pagados / Unidades
              </div>
              <div className="text-2xl font-bold tabular-nums">
                {ex.paidOrdersCount} <span className="text-sm font-medium opacity-75">/ {ex.unitsSold} uds</span>
              </div>
              <DeltaCaption
                delta={ex.comparison.paidOrders}
                hasPreviousData={ex.comparison.hasPreviousData}
                isCurrency={false}
                previousLabel={analytics.previousRange.label}
              />
            </div>
          </div>

          {/* Secondary Financial Breakdown & Accounting Separation */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-3">
              <h3 className="text-sm font-bold">Desglose financiero de ventas pagadas</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Subtotal bruto ítems</div>
                  <div className="text-base font-bold tabular-nums mt-0.5">{formatCOP(ex.grossSalesCop)}</div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Descuentos</div>
                  <div className="text-base font-bold tabular-nums mt-0.5 text-rose-700 dark:text-rose-300">
                    -{formatCOP(ex.discountsCop)}
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Impuestos (IVA + INC)</div>
                  <div className="text-base font-bold tabular-nums mt-0.5">{formatCOP(ex.taxesCop)}</div>
                  {(ex.ivaTaxCop > 0 || ex.incTaxCop > 0) && (
                    <div className="text-[10px] opacity-75 tabular-nums">
                      IVA {formatCOP(ex.ivaTaxCop)} · INC {formatCOP(ex.incTaxCop)}
                    </div>
                  )}
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Propinas</div>
                  <div className="text-base font-bold tabular-nums mt-0.5">{formatCOP(ex.tipsCop)}</div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Cancelaciones</div>
                  <div className="text-base font-bold tabular-nums mt-0.5">
                    {ex.cancelledOrdersCount} ped. · {ex.cancelledItemsCount} ítems
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Abonos parciales abiertos</div>
                  <div className="text-base font-bold tabular-nums mt-0.5">
                    {ex.partialOrdersCount} ({formatCOP(ex.partialPaidAmountCop)})
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold">Separación: Ventas vs. Caja vs. Gastos</h3>
                <span className="text-[11px] text-[#78716C] dark:text-[#A8A29E]">No se mezclan</span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Ventas registradas en turnos de caja</div>
                  <div className="text-base font-bold tabular-nums mt-0.5">
                    {formatCOP(ex.cashSeparation.cashSessionSalesReportedCop)}
                  </div>
                  <div className="text-[10px] opacity-75">{ex.cashSeparation.sessionsCount} turno(s)</div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Movimientos de caja (Ingresos / Salidas)</div>
                  <div className="text-sm font-bold tabular-nums mt-0.5">
                    +{formatCOP(ex.cashSeparation.cashIncomesCop)} / -{formatCOP(ex.cashSeparation.cashOutflowsCop)}
                  </div>
                  <div className="text-[10px] opacity-75">No equivalen a gastos contables ni utilidad</div>
                </div>
              </div>
              {ex.cashSeparation.paymentMethods.length > 0 && (
                <div className="pt-1 space-y-1.5 text-xs">
                  <div className="font-semibold text-[#6E675F] dark:text-[#A8A29E]">
                    Medios de pago (pedidos pagados)
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {ex.cashSeparation.paymentMethods.map((m) => (
                      <span key={m.methodName} className="tabular-nums">
                        <strong>{m.methodName}:</strong> {formatCOP(m.amountCop)} ({m.sharePct.toFixed(1)}%)
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <p className="text-[11px] text-[#6E675F] dark:text-[#A8A29E] flex items-start gap-1.5">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{ex.expensesContext.note}</span>
              </p>
            </div>
          </div>
        </section>
      )}

      {/* 2. Time Analysis */}
      {showSection('time') && (
        <section className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Hourly Sales Chart */}
            <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#D99B16]" />
                  <h3 className="text-sm font-bold">Ventas por hora (America/Bogota)</h3>
                </div>
                {analytics.peakHours[0] && (
                  <span className="text-xs font-semibold text-[#7C5B10] dark:text-amber-300">
                    Pico: {analytics.peakHours[0].label}
                  </span>
                )}
              </div>

              {ex.paidOrdersCount === 0 ? (
                <p className="text-xs text-[#78716C] py-8 text-center">Sin ventas registradas en este rango.</p>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-end gap-1 h-36 pt-2">
                    {analytics.hourly.map((h) => {
                      const heightPct = h.netSalesCop > 0 ? Math.max(6, Math.round((h.netSalesCop / maxHourSales) * 100)) : 2;
                      return (
                        <div
                          key={h.hour}
                          title={`${h.label}: ${formatCOP(h.netSalesCop)} · ${h.ordersCount} pedidos · Ticket ${formatCOP(h.avgTicketNetCop)}`}
                          className="flex-1 flex flex-col items-center justify-end h-full group"
                        >
                          <div
                            className={`w-full rounded-t transition-all ${
                              h.ordersCount > 0
                                ? 'bg-[#F5B82E] group-hover:bg-[#D99B16]'
                                : 'bg-[#EFE9DE] dark:bg-[#2B2621]'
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

                  {/* Low demand & Peak summary */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#F1EAE0] dark:border-[#2E2924] text-xs">
                    <div>
                      <div className="font-semibold text-[#6E675F] dark:text-[#A8A29E] mb-1">
                        Franjas pico
                      </div>
                      {analytics.peakHours.map((p) => (
                        <div key={p.hour} className="flex justify-between tabular-nums py-0.5">
                          <span>{p.label} ({p.ordersCount} ped.)</span>
                          <span className="font-semibold">{formatCOP(p.netSalesCop)}</span>
                        </div>
                      ))}
                    </div>
                    <div>
                      <div className="font-semibold text-[#6E675F] dark:text-[#A8A29E] mb-1">
                        Franjas de menor demanda
                      </div>
                      {analytics.lowDemandWindows.length === 0 ? (
                        <p className="text-[#78716C] text-[11px]">
                          Se requieren más franjas activas para identificar ventanas bajas dentro del horario operativo.
                        </p>
                      ) : (
                        analytics.lowDemandWindows.slice(0, 3).map((w) => (
                          <div key={w.label} className="flex justify-between tabular-nums py-0.5">
                            <span>{w.label} ({w.ordersCount} ped.)</span>
                            <span className="font-semibold">{formatCOP(w.netSalesCop)}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Weekday + Daily Trend */}
            <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
              <h3 className="text-sm font-bold">Desempeño por día de la semana</h3>
              <div className="space-y-2">
                {analytics.weekdays.map((w) => (
                  <div key={w.weekdayIndex} className="space-y-1 text-xs">
                    <div className="flex justify-between tabular-nums">
                      <span className="font-medium">
                        {w.fullLabel} ({w.ordersCount} ped.)
                      </span>
                      <span className="font-semibold">
                        {formatCOP(w.netSalesCop)}
                        {w.ordersCount > 0 ? ` · Ticket ${formatCOP(w.avgTicketNetCop)}` : ''}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#F4EFE6] dark:bg-[#292521] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#F5B82E]"
                        style={{
                          width: `${w.netSalesCop > 0 ? Math.max(4, Math.round((w.netSalesCop / maxWeekdaySales) * 100)) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {analytics.dailySeries.length > 1 && (
                <div className="pt-3 border-t border-[#F1EAE0] dark:border-[#2E2924] space-y-2">
                  <div className="text-xs font-semibold text-[#6E675F] dark:text-[#A8A29E]">
                    Evolución diaria ({analytics.dailySeries.length} días con ventas)
                  </div>
                  <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                    {analytics.dailySeries.map((d) => (
                      <div key={d.dateStr} className="flex items-center gap-2 text-[11px] tabular-nums">
                        <span className="w-20 shrink-0">{d.dateStr}</span>
                        <div className="flex-1 h-2 rounded-full bg-[#F4EFE6] dark:bg-[#292521] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-500/80"
                            style={{
                              width: `${Math.max(4, Math.round((d.netSalesCop / maxDailySales) * 100))}%`,
                            }}
                          />
                        </div>
                        <span className="w-24 text-right font-semibold">{formatCOP(d.netSalesCop)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 7x24 Activity Heatmap */}
          <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold">Mapa de calor por día y hora</h3>
              <span className="text-[11px] text-[#78716C] dark:text-[#A8A29E]">
                Intensidad según ventas netas en cada franja (00h–23h)
              </span>
            </div>
            <div className="overflow-x-auto">
              <div className="min-w-[640px] space-y-1">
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
                          title={`${analytics.weekdays[wIdx].fullLabel} ${String(cell.hour).padStart(2, '0')}:00 — ${cell.ordersCount} pedidos · ${formatCOP(cell.netSalesCop)}`}
                          className={`h-5 rounded ${cls}`}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 3. Product Analysis & ABC */}
      {showSection('products') && (
        <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Package className="w-4 h-4 text-[#D99B16]" />
                <h3 className="text-sm font-bold">Análisis de productos, categorías y clasificación ABC</h3>
              </div>
              <p className="text-[11px] text-[#6E675F] dark:text-[#A8A29E] mt-1">
                {analytics.products.lineRevenueNote}
              </p>
            </div>
            <div className="inline-flex p-1 rounded-xl bg-[#F3EDE2] dark:bg-[#24201C] gap-1 text-xs no-print">
              {(['ALL', 'A', 'B', 'C'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setAbcFilter(tier)}
                  className={`px-2.5 py-1 rounded-lg font-semibold ${
                    abcFilter === tier ? 'bg-white dark:bg-[#201D1A] shadow-xs' : 'text-[#6E675F]'
                  }`}
                >
                  {tier === 'ALL' ? 'Todos' : `Clase ${tier}`}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4 space-y-2">
              <div className="font-bold">Top por unidades vendidas</div>
              {analytics.products.topByQty.length === 0 ? (
                <p className="text-[#78716C]">Sin ventas en el período.</p>
              ) : (
                analytics.products.topByQty.slice(0, 5).map((p) => (
                  <div key={p.productId} className="flex justify-between gap-2 tabular-nums">
                    <span className="truncate">{p.name}</span>
                    <span className="font-semibold shrink-0">{p.qty} uds</span>
                  </div>
                ))
              )}
            </div>

            <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4 space-y-2">
              <div className="font-bold">Participación por categorías</div>
              {analytics.products.categories.length === 0 ? (
                <p className="text-[#78716C]">Sin categorías vendidas.</p>
              ) : (
                analytics.products.categories.slice(0, 5).map((c) => (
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
              <div className="font-bold">
                Disponibles sin ventas registradas ({analytics.products.zeroRotationAvailable.length})
              </div>
              {analytics.products.zeroRotationAvailable.length === 0 ? (
                <p className="text-[#78716C]">No se detectaron productos activos sin ventas en los registros consultados.</p>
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

          {/* Full ABC Table */}
          {filteredProducts.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E7DFD1] dark:border-[#35302A] text-[#6E675F] dark:text-[#A8A29E]">
                    <th className="py-2 pr-3 font-semibold">Producto</th>
                    <th className="py-2 pr-3 font-semibold">Categoría</th>
                    <th className="py-2 pr-3 font-semibold text-center">ABC</th>
                    <th className="py-2 pr-3 font-semibold text-right">Uds.</th>
                    <th className="py-2 pr-3 font-semibold text-right">Venta bruta línea</th>
                    <th className="py-2 pr-3 font-semibold text-right">% Part.</th>
                    <th className="py-2 font-semibold text-right">Var. anterior</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3EDE2] dark:divide-[#2C2722] tabular-nums">
                  {filteredProducts.slice(0, 25).map((p) => (
                    <tr key={p.productId}>
                      <td className="py-2 pr-3 font-medium">{p.name}</td>
                      <td className="py-2 pr-3 text-[#6E675F] dark:text-[#A8A29E]">{p.categoryName}</td>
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
        </section>
      )}

      {/* 4. Table & Waiter Service Analysis */}
      {showSection('service') && (
        <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#D99B16]" />
            <h3 className="text-sm font-bold">Mesas, tiempos y desempeño por mesero</h3>
          </div>

          {!analytics.service.sufficientData ? (
            <p className="text-xs text-[#6E675F] dark:text-[#A8A29E] rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4">
              {analytics.service.insufficientReason}
            </p>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Canales pagados</div>
                  <div className="font-bold mt-0.5 tabular-nums">
                    Mesa: {analytics.service.dineInPaidOrdersCount} · Llevar: {analytics.service.takeawayPaidOrdersCount} · Directo: {analytics.service.directPaidOrdersCount}
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Apertura a cierre de pedido</div>
                  <div className="font-bold mt-0.5 tabular-nums">
                    {analytics.service.avgOpenToCloseMinutes === null
                      ? 'Sin datos válidos'
                      : `${analytics.service.avgOpenToCloseMinutes} min (${analytics.service.validDurationOrdersCount} ped.)`}
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Rotación estimada por mesa</div>
                  <div className="font-bold mt-0.5 tabular-nums">
                    {analytics.service.estimatedTurnoverPerTable === null
                      ? 'Muestra insuficiente (<5 ped. en mesa)'
                      : `${analytics.service.estimatedTurnoverPerTable} ped./mesa/día (${analytics.service.activeTablesCount} mesas)`}
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-[#6E675F] dark:text-[#A8A29E]">
                {analytics.service.durationLabel}
              </p>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <div className="space-y-2">
                  <div className="font-bold">Mesas con mayor ingreso</div>
                  {analytics.service.topTablesByRevenue.length === 0 ? (
                    <p className="text-[#78716C]">Sin pedidos en mesa en este período.</p>
                  ) : (
                    analytics.service.topTablesByRevenue.map((t) => (
                      <div
                        key={t.tableId}
                        className="flex justify-between items-center py-1.5 border-b border-[#F3EDE2] dark:border-[#2C2722] tabular-nums"
                      >
                        <span>
                          <strong>{t.tableName}</strong> ({t.ordersCount} ped. · Ticket {formatCOP(t.avgTicketNetCop)})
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
                        <strong>{w.waiterName}</strong> ({w.ordersCount} ped. · {w.sharePct.toFixed(1)}%)
                      </span>
                      <span className="font-semibold">
                        {formatCOP(w.netSalesCop)} · Ticket {formatCOP(w.avgTicketNetCop)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 5. Promotions Analysis */}
      {showSection('promotions') && (
        <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Tag className="w-4 h-4 text-[#D99B16]" />
            <h3 className="text-sm font-bold">Análisis descriptivo de promociones aplicadas</h3>
          </div>

          {analytics.promotions.promoOrdersCount === 0 ? (
            <p className="text-xs text-[#6E675F] dark:text-[#A8A29E] rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4">
              No se registran pedidos pagados con promociones de carta aplicadas en {analytics.range.label}.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Pedidos con promoción</div>
                  <div className="text-lg font-bold tabular-nums mt-0.5">
                    {analytics.promotions.promoOrdersCount} ({analytics.promotions.promoShareOrdersPct.toFixed(1)}%)
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Descuentos otorgados por ofertas</div>
                  <div className="text-lg font-bold tabular-nums mt-0.5">
                    {formatCOP(analytics.promotions.totalPromoDiscountCop)}
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Ticket neto CON promoción</div>
                  <div className="text-lg font-bold tabular-nums mt-0.5">
                    {analytics.promotions.avgTicketWithPromoNetCop === null
                      ? 'N/D'
                      : formatCOP(analytics.promotions.avgTicketWithPromoNetCop)}
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3">
                  <div className="text-[#6E675F] dark:text-[#A8A29E]">Ticket neto SIN promoción</div>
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
                      {o.ordersCount} pedidos · Descuento {formatCOP(o.totalDiscountCop)} · Ventas netas{' '}
                      <strong>{formatCOP(o.netSalesCop)}</strong> (Ticket {formatCOP(o.avgTicketNetCop)})
                    </span>
                  </div>
                ))}
              </div>

              <p className="text-[11px] text-[#6E675F] dark:text-[#A8A29E]">
                {analytics.promotions.disclaimer}
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
