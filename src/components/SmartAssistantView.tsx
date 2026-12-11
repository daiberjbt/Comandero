import React, { useDeferredValue, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CloudDownload,
  Compass,
  Info,
  Lightbulb,
  MessageSquareText,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import {
  canAccessProAnalytics,
  computeAdvancedRestaurantAnalytics,
  resolveBogotaPeriodRange,
  type AdvancedPeriodPreset,
} from '../utils/advancedAnalytics';
import {
  answerQuickQuery,
  generateSmartAssistantReport,
  QUICK_QUERY_OPTIONS,
  type QuickQueryId,
} from '../utils/smartAssistantEngine';
import type { SharedProReportPeriodProps } from './AdvancedReportsView';

const PRESET_OPTIONS: readonly { id: AdvancedPeriodPreset; label: string }[] = [
  { id: 'today', label: 'Hoy' },
  { id: 'yesterday', label: 'Ayer' },
  { id: 'last_7_days', label: 'Últimos 7 días' },
  { id: 'last_30_days', label: 'Últimos 30 días' },
  { id: 'current_month', label: 'Mes actual' },
  { id: 'previous_month', label: 'Mes anterior' },
  { id: 'custom', label: 'Rango personalizado' },
];

export const SmartAssistantView: React.FC<SharedProReportPeriodProps> = (props) => {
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

  // All hooks MUST run before any conditional return
  const [selectedQuery, setSelectedQuery] = useState<QuickQueryId>('how_is_restaurant');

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

  const activeAnswer = useMemo(() => {
    if (!analytics || !assistantReport) return null;
    return answerQuickQuery(selectedQuery, analytics, assistantReport);
  }, [selectedQuery, analytics, assistantReport]);

  if (!access.allowed || !analytics || !assistantReport || !activeAnswer) {
    return (
      <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-6 space-y-3">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-[#FDF6E7] dark:bg-[#2B2518] text-[#92400E] dark:text-amber-300">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold">Asistente inteligente · Pro</h2>
            <p className="text-sm text-[#57534E] dark:text-[#D6D3D1]">{access.reason}</p>
            <p className="text-xs text-[#78716C] dark:text-[#A8A29E]">
              Motor local estadístico de solo lectura: no requiere APIs externas y funciona offline cuando tu Plan Pro está validado en este dispositivo.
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

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#D99B16]" />
              <h2 className="text-lg font-bold">Asistente inteligente · Pro</h2>
              <span className="text-[11px] font-bold bg-[#FFD768] text-[#1C1917] px-2 py-0.5 rounded-md">
                PRO
              </span>
            </div>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A29E] mt-1">
              Motor local de análisis estadístico y reglas de negocio (solo lectura: nunca modifica precios, carta, promociones ni pedidos).
            </p>
          </div>

          {isCloudLinked && isOnline && (
            <div className="flex flex-wrap items-center gap-2 no-print">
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
            </div>
          )}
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
              <label className="sr-only" htmlFor="ast-custom-start">Fecha inicial</label>
              <input
                id="ast-custom-start"
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#161412] border border-[#E7DFD1] dark:border-[#35302A]"
              />
              <span>a</span>
              <label className="sr-only" htmlFor="ast-custom-end">Fecha final</label>
              <input
                id="ast-custom-end"
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#161412] border border-[#E7DFD1] dark:border-[#35302A]"
              />
            </div>
          )}
        </div>

        {feedbackMsg && (
          <div role="status" className="rounded-xl bg-[#E8F4FD] dark:bg-sky-950/40 text-[#1E40AF] dark:text-sky-200 px-4 py-2.5 text-xs font-medium">
            {feedbackMsg}
          </div>
        )}
      </section>

      {/* Partial History & Sample Caveats */}
      {analytics.dataCompleteness.warnings.length > 0 && (
        <div className="rounded-2xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-[#7C5B10] dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Alcance de los datos analizados</span>
          </div>
          <ul className="list-disc pl-5 text-xs text-[#57534E] dark:text-[#E7DFD1] space-y-1">
            {analytics.dataCompleteness.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* 1. Automatic Business Summary */}
      <section className="rounded-2xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Compass className="w-4 h-4 text-[#92400E] dark:text-amber-300" />
          <h3 className="text-sm font-bold text-[#1C1917] dark:text-[#F4EFE6]">
            Resumen automático del negocio ({assistantReport.rangeLabel})
          </h3>
        </div>
        <div className="space-y-2 text-sm text-[#3F3A34] dark:text-[#E7DFD1]">
          {assistantReport.executiveSummaryParagraphs.map((p, idx) => (
            <p key={idx}>{p}</p>
          ))}
        </div>
      </section>

      {/* 2. Quick Queries */}
      <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <MessageSquareText className="w-4 h-4 text-[#D99B16]" />
          <h3 className="text-sm font-bold">Consultas rápidas sobre tus datos</h3>
        </div>

        <div className="flex flex-wrap gap-2 no-print">
          {QUICK_QUERY_OPTIONS.map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => setSelectedQuery(q.id)}
              aria-pressed={selectedQuery === q.id}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                selectedQuery === q.id
                  ? 'bg-[#FFD768] text-[#1C1917]'
                  : 'bg-[#FAF7F2] dark:bg-[#292521] border border-[#E7DFD1] dark:border-[#35302A] text-[#3F3A34] dark:text-[#E7DFD1]'
              }`}
            >
              {q.question}
            </button>
          ))}
        </div>

        <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#EAE2D6] dark:border-[#3A332C] p-4 space-y-3">
          <div className="text-sm font-bold">{activeAnswer.headline}</div>
          <div className="space-y-2 text-xs leading-relaxed text-[#3F3A34] dark:text-[#E7DFD1]">
            {activeAnswer.paragraphs.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
          {activeAnswer.metrics.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
              {activeAnswer.metrics.map((m) => (
                <div
                  key={m.label}
                  className="rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-2.5"
                >
                  <div className="text-[11px] text-[#6E675F] dark:text-[#A8A29E]">{m.label}</div>
                  <div className="text-xs font-bold tabular-nums mt-0.5">{m.value}</div>
                </div>
              ))}
            </div>
          )}
          {activeAnswer.limitations.length > 0 && (
            <div className="pt-2 border-t border-[#E7DFD1] dark:border-[#35302A] text-[11px] text-[#6E675F] dark:text-[#A8A29E] space-y-1">
              <div className="font-semibold">Limitaciones de lectura:</div>
              {activeAnswer.limitations.map((lim, i) => (
                <div key={i}>• {lim}</div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 3. Smart Alerts */}
      <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#D99B16]" />
            <h3 className="text-sm font-bold">Alertas inteligentes basadas en umbrales</h3>
          </div>
          <span className="text-xs text-[#6E675F] dark:text-[#A8A29E]">
            {assistantReport.alerts.length} activa(s)
          </span>
        </div>

        {assistantReport.alerts.length === 0 ? (
          <p className="text-xs text-[#6E675F] dark:text-[#A8A29E] rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4">
            No se activaron alertas de riesgo con los datos actuales y umbrales mínimos de muestra.
          </p>
        ) : (
          <div className="space-y-3">
            {assistantReport.alerts.map((al) => {
              const borderCls =
                al.severity === 'attention'
                  ? 'border-rose-300 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/25'
                  : al.severity === 'warning'
                  ? 'border-amber-300 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25'
                  : 'border-sky-300 dark:border-sky-800/60 bg-sky-50/70 dark:bg-sky-950/25';
              return (
                <article key={al.id} className={`rounded-xl border p-4 space-y-2 text-xs ${borderCls}`}>
                  <div className="font-bold text-sm">{al.title}</div>
                  <p>
                    <strong>Hallazgo observado:</strong> {al.observedFinding}
                  </p>
                  <p>
                    <strong>Datos que lo respaldan:</strong> {al.supportingData}
                  </p>
                  <p>
                    <strong>Acción sugerida:</strong> {al.suggestedAction}
                  </p>
                  <p className="text-[11px] opacity-80">
                    <strong>Regla de activación:</strong> {al.thresholdRule} · <strong>Limitaciones:</strong>{' '}
                    {al.limitations}
                  </p>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Actionable Recommendations */}
      <section className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Lightbulb className="w-4 h-4 text-[#D99B16]" />
          <h3 className="text-sm font-bold">Recomendaciones accionables (solo lectura)</h3>
        </div>

        {assistantReport.recommendations.length === 0 ? (
          <p className="text-xs text-[#6E675F] dark:text-[#A8A29E] rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-4">
            Acumula más pedidos pagados en el período seleccionado para generar recomendaciones específicas por horario, productos y promociones.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {assistantReport.recommendations.map((rec) => (
              <article
                key={rec.id}
                className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-2 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="font-bold text-sm">{rec.title}</h4>
                  <span className="text-[10px] uppercase tracking-wide font-semibold text-[#7C5B10] dark:text-amber-300 shrink-0">
                    {rec.category}
                  </span>
                </div>
                <p>
                  <strong>Hallazgo observado:</strong> {rec.finding}
                </p>
                <p>
                  <strong>Datos que respaldan:</strong> {rec.supportingData}
                </p>
                <p>
                  <strong>Acción sugerida:</strong> {rec.suggestedAction}
                </p>
                <p className="text-[11px] text-[#6E675F] dark:text-[#A8A29E] flex items-start gap-1">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    <strong>Limitaciones:</strong> {rec.limitations}
                  </span>
                </p>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
