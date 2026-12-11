import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { CloudDownload, Download, Printer } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import { calcItemLineTotal, downloadCsv, formatCOP, formatDateTimeCO } from '../utils/currency';
import { bogotaEndOfDayMs, canAccessProAnalytics, formatBogotaDateStr, resolveBogotaPeriodRange, resolvePreviousEquivalentPeriod, type AdvancedPeriodPreset } from '../utils/advancedAnalytics';
import { KpiHeaderRow } from './KpiHeaderRow';
import type { NavTab } from './Layout';

const AdvancedReportsView = lazy(() =>
  import('./AdvancedReportsView').then((m) => ({ default: m.AdvancedReportsView }))
);

const SmartAssistantView = lazy(() =>
  import('./SmartAssistantView').then((m) => ({ default: m.SmartAssistantView }))
);

const PurchaseLedgerView=lazy(()=>import('./PurchaseLedgerView').then(m=>({default:m.PurchaseLedgerView})));

const ExpenseLedgerView=lazy(()=>import('./ExpenseLedgerView').then(m=>({default:m.ExpenseLedgerView})));

type PeriodPreset = 'day' | 'week' | 'month' | 'custom';
type ReportSection = 'sales' | 'advanced' | 'assistant' | 'purchases' | 'expenses';

type ReportsProps = { onNavigate: (tab: NavTab) => void; onOpenConflicts?: () => void };
export const ReportsView: React.FC<ReportsProps> = (props) => {
  const { restaurant, firebaseUser } = useComandero();
  return <ScopedReportsView key={JSON.stringify([firebaseUser?.uid,restaurant.id])} {...props}/>;
};
const ScopedReportsView: React.FC<ReportsProps> = ({ onNavigate, onOpenConflicts }) => {
  const { orders, products, restaurant, firebaseUser, isCloudLinked, isOnline, pullHistoricalOrders, role, entitlement, accountSession } = useComandero();

  const [reportSection, setReportSection] = useState<ReportSection>('sales');
  const [preset, setPreset] = useState<PeriodPreset>('day');
  const [customStart, setCustomStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [proPreset, setProPreset] = useState<AdvancedPeriodPreset>('last_7_days');
  const [proCustomStart, setProCustomStart] = useState(() => formatBogotaDateStr(Date.now()));
  const [proCustomEnd, setProCustomEnd] = useState(() => formatBogotaDateStr(Date.now()));
  const [cloudLoading, setCloudLoading] = useState(false);
  const historyBusy = useRef(false);
  const [history, setHistory] = useState<{key:string;cursor:number|null;hasMore:boolean;exhausted:boolean;feedback:string}|null>(null);
  const [analysisNow,setAnalysisNow] = useState(()=>Date.now());
  const isAdvanced = reportSection === 'advanced' || reportSection === 'assistant';
  useEffect(()=>{
    if(!isAdvanced)return;
    setAnalysisNow(Date.now());
    const timer=window.setInterval(()=>setAnalysisNow(Date.now()),60000);
    return()=>window.clearInterval(timer);
  },[isAdvanced]);

  const { startMs, endMs } = useMemo(() => {
    const now = new Date();
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);

    if (preset === 'day') {
      const start = new Date(now);
      start.setHours(0, 0, 0, 0);
      return { startMs: start.getTime(), endMs: end.getTime() };
    }
    if (preset === 'week') {
      const start = new Date(now);
      start.setDate(now.getDate() - 6);
      start.setHours(0, 0, 0, 0);
      return { startMs: start.getTime(), endMs: end.getTime() };
    }
    if (preset === 'month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      return { startMs: start.getTime(), endMs: end.getTime() };
    }
    const s = new Date(`${customStart}T00:00:00`);
    const e = new Date(`${customEnd}T23:59:59.999`);
    return {
      startMs: Number.isNaN(s.getTime()) ? 0 : s.getTime(),
      endMs: Number.isNaN(e.getTime()) ? Date.now() : e.getTime(),
    };
  }, [preset, customStart, customEnd]);

  const analytics = useMemo(() => {
    const inRange = orders.filter((o) => {
      const ts = o.closedAtMs || o.openedAtMs;
      return ts >= startMs && ts <= endMs;
    });
    const paidOrders = inRange.filter((o) => o.status === 'paid');

    const totalRevenue = paidOrders.reduce((s, o) => s + o.total, 0);
    const totalDiscounts = paidOrders.reduce((s, o) => s + o.discount, 0);
    const avgTicket = paidOrders.length > 0 ? Math.round(totalRevenue / paidOrders.length) : 0;

    let cancelledItemsCount = 0;
    const productStats: Record<string, { name: string; qty: number; revenue: number }> = Object.create(null);
    const catStats: Record<string, number> = Object.create(null);
    const waiterStats: Record<string, { name:string;orders: number; total: number }> = Object.create(null);
    const paymentStats: Record<string, number> = Object.create(null);
    const dailyStats: Record<string, number> = Object.create(null);

    const prodCatMap = new Map(products.map((p) => [p.id, p.categoryId]));
    const catNameMap = new Map(restaurant.categories.map((c) => [c.id, c.name]));

    for (const ord of inRange) {
      for (const it of ord.items) {
        if (it.kitchenStatus === 'cancelled') cancelledItemsCount += it.quantity;
      }
    }

    for (const ord of paidOrders) {
      const date=new Date(ord.closedAtMs || ord.openedAtMs);
      const dayKey=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
      dailyStats[dayKey] = (dailyStats[dayKey] || 0) + ord.total;

      const w = waiterStats[ord.waiterId] || { name:ord.waiterName,orders: 0, total: 0 };
      w.orders += 1;
      w.total += ord.total;
      waiterStats[ord.waiterId] = w;

      for (const p of ord.payments) {
        paymentStats[p.methodName] = (paymentStats[p.methodName] || 0) + p.amount;
      }

      for (const it of ord.items) {
        if (it.kitchenStatus === 'cancelled') continue;
        const lineRev = calcItemLineTotal(it);
        const curr = productStats[it.productId] || { name: it.productName, qty: 0, revenue: 0 };
        curr.qty += it.quantity;
        curr.revenue += lineRev;
        productStats[it.productId] = curr;

        const catId = prodCatMap.get(it.productId);
        const catName = (catId && catNameMap.get(catId)) || 'Otros';
        catStats[catName] = (catStats[catName] || 0) + lineRev;
      }
    }

    const sortedProducts = Object.values(productStats).sort((a, b) => b.qty - a.qty);

    return {
      paidOrders,
      totalRevenue,
      totalDiscounts,
      avgTicket,
      cancelledItemsCount,
      topProducts: sortedProducts.slice(0, 6),
      bottomProducts: [...sortedProducts].reverse().slice(0, 5),
      catStats: Object.entries(catStats).sort((a, b) => b[1] - a[1]),
      waiterStats: Object.entries(waiterStats).sort((a, b) => b[1].total - a[1].total),
      paymentStats: Object.entries(paymentStats).sort((a, b) => b[1] - a[1]),
      dailyEntries: Object.entries(dailyStats).sort(([a],[b])=>a.localeCompare(b)),
    };
  }, [orders, products, restaurant.categories, startMs, endMs]);

  const maxDaily = Math.max(1, ...analytics.dailyEntries.map(([, v]) => v));

  const handleExportCsv = () => {
    downloadCsv(
      `reporte_ventas_${new Date().toISOString().slice(0, 10)}.csv`,
      ['Pedido', 'Fecha', 'Mesa', 'Mesero', 'Subtotal', 'Descuento', 'Impuestos', 'Propina', 'Total'],
      analytics.paidOrders.map((o) => [
        o.orderNumber,
        formatDateTimeCO(o.closedAtMs || o.openedAtMs),
        o.tableName || 'Directo',
        o.waiterName,
        o.subtotal,
        o.discount,
        o.tax,
        o.tip,
        o.total,
      ])
    );
  };

  const basicKey = `basic:${startMs}:${endMs}`;
  const proRange = useMemo(
    () => resolveBogotaPeriodRange(proPreset, proCustomStart, proCustomEnd, analysisNow),
    [proPreset, proCustomStart, proCustomEnd, analysisNow]
  );
  const previousRange = resolvePreviousEquivalentPeriod(proRange);
  // One existing manual query spans both periods. A cursor is never reused for
  // a different range or account. Full pages do not prove complete sales coverage.
  const proQueryEnd = bogotaEndOfDayMs(proRange.endDate);
  const proRangeKey = `pro:${previousRange.startMs}:${proQueryEnd}`;
  const handlePullCloudRange = async (reqStartMs: number, reqEndMs: number, loadMore: boolean, key: string) => {
    if (historyBusy.current || !isCloudLinked || !isOnline) return;
    if (key.startsWith('pro:') && (!canAccessProAnalytics(role,entitlement).allowed || !firebaseUser?.emailVerified || accountSession.mode!=='active')) return;
    if (loadMore && (!history || history.key !== key || !history.hasMore || history.cursor === null)) return;
    const cursor = loadMore ? history!.cursor : null;
    historyBusy.current = true;
    setCloudLoading(true);
    try {
      const page = await pullHistoricalOrders(reqStartMs, reqEndMs, cursor);
      const hasMore = page.hasMore && page.nextCursorMs !== null && page.nextCursorMs !== cursor;
      setHistory({key,cursor:page.nextCursorMs,hasMore,exhausted:!page.hasMore,
        feedback:page.orders.length>0?`Se sincronizaron ${page.orders.length} pedidos históricos${hasMore?' (hay más páginas disponibles)':''}.`:'No se encontraron pedidos históricos adicionales en esta consulta.'});
    } catch (err) {
      setHistory(old=>({key,cursor:old?.key===key?old.cursor:null,hasMore:old?.key===key?old.hasMore:false,exhausted:false,feedback:err instanceof Error?err.message:'Error descargando histórico'}));
    } finally {
      historyBusy.current=false;
      setCloudLoading(false);
    }
  };
  const handlePullCloud = async (loadMore = false) => {
    await handlePullCloudRange(startMs, endMs, loadMore, basicKey);
  };
  const historyHasMore=history?.key===basicKey&&history.hasMore;
  const historyCursorMs=history?.key===basicKey?history.cursor:null;
  const cloudFeedback=history?.key===basicKey?history.feedback:'';
  const proSharedProps = {
    preset: proPreset,
    onPresetChange: setProPreset,
    customStart: proCustomStart,
    onCustomStartChange: setProCustomStart,
    customEnd: proCustomEnd,
    onCustomEndChange: setProCustomEnd,
    nowMs: analysisNow,
    historyLoadedForRange: history?.key===proRangeKey&&history.exhausted,
    onPullHistoryForRange: (_sMs:number,_eMs:number,loadMore=false) => handlePullCloudRange(previousRange.startMs,proQueryEnd,loadMore,proRangeKey),
    historyHasMore: history?.key===proRangeKey&&history.hasMore,
    cloudLoading,
    cloudFeedback:history?.key===proRangeKey?history.feedback:'',
  };

  return (
    <div className="space-y-6">
      <KpiHeaderRow
        title="Reportes y estadísticas"
        subtitle="Resumen de ventas, platos y medios de pago."
        onNavigate={onNavigate}
        onOpenConflicts={onOpenConflicts}
        showKpis={false}
      />

      {role === 'admin' && (
        <div className="no-print flex flex-wrap gap-2">
          {([
            ['sales', 'Ventas'],
            ['advanced', 'Análisis avanzado · Pro'],
            ['assistant', 'Asistente inteligente · Pro'],
            ['purchases', 'Compras y proveedores · Pro'],
            ['expenses', 'Gastos y rentabilidad · Pro'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`rounded-xl px-4 py-2 text-sm font-semibold ${
                reportSection === id
                  ? 'bg-[#FFD768] text-[#1C1917]'
                  : 'border border-[#E7DFD1] dark:border-[#35302A]'
              }`}
              onClick={() => setReportSection(id)}
              aria-pressed={reportSection === id}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {role === 'admin' && reportSection === 'advanced' ? (
        <Suspense fallback={<p className="text-sm text-[#6E675F]">Cargando análisis avanzado…</p>}>
          <AdvancedReportsView key={`${firebaseUser?.uid || 'local'}::${restaurant.id}`} {...proSharedProps} />
        </Suspense>
      ) : role === 'admin' && reportSection === 'assistant' ? (
        <Suspense fallback={<p className="text-sm text-[#6E675F]">Cargando asistente inteligente…</p>}>
          <SmartAssistantView key={`${firebaseUser?.uid || 'local'}::${restaurant.id}`} {...proSharedProps} />
        </Suspense>
      ) : role === 'admin' && reportSection === 'purchases' ? (
        <Suspense fallback={<p>Cargando compras…</p>}>
          <PurchaseLedgerView />
        </Suspense>
      ) : role === 'admin' && reportSection === 'expenses' ? (
        <Suspense fallback={<p>Cargando gastos…</p>}>
          <ExpenseLedgerView />
        </Suspense>
      ) : (
        <>
      <div className="flex flex-wrap items-center justify-end gap-2 no-print">
        {isCloudLinked && isOnline && (
          <>
            <button
              disabled={cloudLoading}
              onClick={() => handlePullCloud(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold"
            >
              <CloudDownload className="w-4 h-4 text-[#D99B16]" />
              <span>{cloudLoading ? 'Consultando...' : 'Traer historial guardado'}</span>
            </button>
            {historyHasMore && historyCursorMs !== null && (
              <button
                disabled={cloudLoading}
                onClick={() => handlePullCloud(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-[#FEF3C7] text-[#92400E] border border-[#F5C64A]/50 text-xs font-semibold"
              >
                <span>{cloudLoading ? 'Cargando...' : 'Cargar más'}</span>
              </button>
            )}
          </>
        )}
        <button
          onClick={handleExportCsv}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold"
        >
          <Download className="w-4 h-4" />
          <span>Excel / CSV</span>
        </button>
        <button
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-[#FFD768] text-[#1C1917] text-xs font-semibold"
        >
          <Printer className="w-4 h-4" />
          <span>Imprimir / PDF</span>
        </button>
      </div>

      {cloudFeedback && (
        <div className="rounded-xl bg-[#E8F4FD] text-[#1E40AF] px-4 py-2.5 text-xs font-medium">
          {cloudFeedback}
        </div>
      )}

      {/* Period Selector */}
      <div className="flex flex-wrap items-center gap-3 no-print">
        <div className="inline-flex flex-wrap max-w-full p-1 rounded-xl bg-[#F3EDE2] dark:bg-[#24201C]">
          {[
            { id: 'day', label: 'Hoy' },
            { id: 'week', label: '7 días' },
            { id: 'month', label: 'Este mes' },
            { id: 'custom', label: 'Rango' },
          ].map((p) => (
            <button
              key={p.id}
              onClick={() => setPreset(p.id as PeriodPreset)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
                preset === p.id ? 'bg-white dark:bg-[#201D1A] shadow-xs' : 'text-[#6E675F]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A]"
            />
            <span>a</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A]"
            />
          </div>
        )}
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] p-4">
          <div className="text-xs text-[#7C5B10] dark:text-amber-300 font-medium">Ventas totales</div>
          <div className="text-2xl font-bold tabular-nums mt-1">{formatCOP(analytics.totalRevenue)}</div>
          <div className="text-[11px] opacity-80 mt-0.5">{analytics.paidOrders.length} pedidos pagados</div>
        </div>
        <div className="rounded-2xl bg-[#EBF7EE] dark:bg-emerald-950/35 border border-[#CDE9D4] dark:border-emerald-900/50 p-4">
          <div className="text-xs text-[#166534] dark:text-emerald-300 font-medium">Ticket promedio</div>
          <div className="text-2xl font-bold tabular-nums mt-1">{formatCOP(analytics.avgTicket)}</div>
        </div>
        <div className="rounded-2xl bg-[#E8F4FD] dark:bg-sky-950/35 border border-[#C8E3F8] dark:border-sky-900/50 p-4">
          <div className="text-xs text-[#1E40AF] dark:text-sky-300 font-medium">Descuentos</div>
          <div className="text-2xl font-bold tabular-nums mt-1">{formatCOP(analytics.totalDiscounts)}</div>
        </div>
        <div className="rounded-2xl bg-[#FDECEC] dark:bg-rose-950/35 border border-[#F9D0D0] dark:border-rose-900/50 p-4">
          <div className="text-xs text-[#991B1B] dark:text-rose-300 font-medium">Ítems cancelados</div>
          <div className="text-2xl font-bold tabular-nums mt-1">{analytics.cancelledItemsCount}</div>
        </div>
      </div>

      {/* Lightweight Responsive Bar Chart + Category Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5">
          <h3 className="text-sm font-bold mb-4">Ingresos por día</h3>
          {analytics.dailyEntries.length === 0 ? (
            <p className="text-xs text-[#6E675F] py-8 text-center">Sin ventas en el rango.</p>
          ) : (
            <div className="space-y-2.5">
              {analytics.dailyEntries.map(([day, val]) => (
                <div key={day} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium">{new Date(day+'T12:00:00').toLocaleDateString('es-CO',{day:'numeric',month:'short',year:'numeric'})}</span>
                    <span className="tabular-nums font-semibold">{formatCOP(val)}</span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-[#F4EFE6] dark:bg-[#292521] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#F5B82E]"
                      style={{ width: `${Math.max(4, Math.round((val / maxDaily) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
          <h3 className="text-sm font-bold">Ventas por categoría y método</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <div className="font-semibold text-[#6E675F]">Categorías</div>
              {analytics.catStats.length === 0 ? (
                <p className="text-[#8C847B]">Sin datos</p>
              ) : (
                analytics.catStats.map(([cat, amt]) => (
                  <div key={cat} className="flex justify-between">
                    <span className="truncate pr-2">{cat}</span>
                    <span className="tabular-nums font-semibold">{formatCOP(amt)}</span>
                  </div>
                ))
              )}
            </div>
            <div className="space-y-2">
              <div className="font-semibold text-[#6E675F]">Métodos de pago</div>
              {analytics.paymentStats.length === 0 ? (
                <p className="text-[#8C847B]">Sin datos</p>
              ) : (
                analytics.paymentStats.map(([m, amt]) => (
                  <div key={m} className="flex justify-between">
                    <span className="truncate pr-2">{m}</span>
                    <span className="tabular-nums font-semibold">{formatCOP(amt)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Top / Bottom Products & Waiters */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5">
          <h3 className="text-sm font-bold mb-3">Productos más vendidos</h3>
          {analytics.topProducts.length === 0 ? (
            <p className="text-xs text-[#8C847B]">Sin registros</p>
          ) : (
            <div className="space-y-2 text-xs">
              {analytics.topProducts.map((p) => (
                <div key={p.name} className="flex justify-between">
                  <span className="truncate pr-2">
                    {p.qty}x {p.name}
                  </span>
                  <span className="tabular-nums font-semibold">{formatCOP(p.revenue)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5">
          <h3 className="text-sm font-bold mb-3">Menor rotación</h3>
          {analytics.bottomProducts.length === 0 ? (
            <p className="text-xs text-[#8C847B]">Sin registros</p>
          ) : (
            <div className="space-y-2 text-xs">
              {analytics.bottomProducts.map((p) => (
                <div key={p.name} className="flex justify-between">
                  <span className="truncate pr-2">
                    {p.qty}x {p.name}
                  </span>
                  <span className="tabular-nums font-semibold">{formatCOP(p.revenue)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5">
          <h3 className="text-sm font-bold mb-3">Ventas por mesero</h3>
          {analytics.waiterStats.length === 0 ? (
            <p className="text-xs text-[#8C847B]">Sin registros</p>
          ) : (
            <div className="space-y-2 text-xs">
              {analytics.waiterStats.map(([w, st]) => (
                <div key={w} className="flex justify-between">
                  <span className="truncate pr-2">
                    {st.name} ({st.orders})
                  </span>
                  <span className="tabular-nums font-semibold">{formatCOP(st.total)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      </>
      )}
    </div>
  );
};
