import React, { useEffect, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  Coins,
  Download,
  Lock,
  Plus,
  X,
} from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { CashSession, CashSessionAdjustment, CashSessionAdjustmentType } from '../types/models';
import { downloadCsv, formatCOP, formatDateTimeCO, roundCOP } from '../utils/currency';
import { KpiHeaderRow } from './KpiHeaderRow';
import type { NavTab } from './Layout';

const CASH_ADJ_LABELS: Record<CashSessionAdjustmentType, string> = {
  cash_correction: 'Corrección de conteo',
  expense_adjustment: 'Ajuste de egreso',
  income_adjustment: 'Ajuste de ingreso',
  audit_note: 'Nota de auditoría',
};

export const CashRegisterView: React.FC<{
  onNavigate?: (tab: NavTab) => void;
  onOpenConflicts?: () => void;
}> = ({ onNavigate, onOpenConflicts }) => {
  const {
    role,
    isCloudLinked,
    isOnline,
    pendingEntityIds,
    activeCashSession,
    cashSessions,
    openCashSession,
    addCashMovement,
    closeCashSession,
    createCashSessionAdjustmentAction,
    fetchCashSessionAdjustmentsAction,
  } = useComandero();

  const [initialBaseInput, setInitialBaseInput] = useState('200000');
  const [movType, setMovType] = useState<'income' | 'expense'>('expense');
  const [movAmount, setMovAmount] = useState('');
  const [movReason, setMovReason] = useState('');
  const [countedCashInput, setCountedCashInput] = useState('');
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [selectedClosure, setSelectedClosure] = useState<CashSession | null>(null);
  const [closureAdjustments, setClosureAdjustments] = useState<CashSessionAdjustment[]>([]);
  const [adjType, setAdjType] = useState<CashSessionAdjustmentType>('cash_correction');
  const [adjDelta, setAdjDelta] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjError, setAdjError] = useState('');

  const closedHistory = cashSessions.filter((s) => s.status === 'closed');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || submitting) return;
      if (confirmCloseOpen) {
        setConfirmCloseOpen(false);
      } else if (selectedClosure) {
        setSelectedClosure(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmCloseOpen, selectedClosure, submitting]);

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg('');
    setSubmitting(true);
    try {
      await openCashSession(roundCOP(Number(initialBaseInput || 0)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo abrir la caja');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg('');
    const amt = roundCOP(Number(movAmount || 0));
    if (amt <= 0) return;
    setSubmitting(true);
    try {
      await addCashMovement(movType, amt, movReason);
      setMovAmount('');
      setMovReason('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error registrando movimiento');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmClose = async () => {
    if (submitting) return;
    setErrorMsg('');
    setSubmitting(true);
    try {
      const counted = roundCOP(Number(countedCashInput || 0));
      await closeCashSession(counted);
      setConfirmCloseOpen(false);
      setCountedCashInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo cerrar la caja');
      setConfirmCloseOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const openClosureAudit = async (session: CashSession) => {
    setSelectedClosure(session);
    setAdjError('');
    setAdjDelta('');
    setAdjReason('');
    if (isCloudLinked && isOnline) {
      try {
        const list = await fetchCashSessionAdjustmentsAction(session.id);
        setClosureAdjustments(list);
      } catch {
        setClosureAdjustments([]);
      }
    } else {
      setClosureAdjustments([]);
    }
  };

  const handleSaveCashAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClosure || submitting) return;
    setAdjError('');
    setSubmitting(true);
    try {
      const created = await createCashSessionAdjustmentAction(
        selectedClosure.id,
        adjType,
        roundCOP(Number(adjDelta || 0)),
        adjReason
      );
      setClosureAdjustments((prev) => [created, ...prev]);
      setAdjDelta('');
      setAdjReason('');
    } catch (err) {
      setAdjError(err instanceof Error ? err.message : 'No se pudo guardar el ajuste.');
    } finally {
      setSubmitting(false);
    }
  };

  const exportClosuresCsv = () => {
    downloadCsv(
      `cierres_caja_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'ID',
        'Apertura',
        'Cierre',
        'Abierto por',
        'Cerrado por',
        'Base Inicial (COP)',
        'Ventas Totales (COP)',
        'Efectivo Esperado (COP)',
        'Efectivo Contado (COP)',
        'Diferencia (COP)',
      ],
      closedHistory.map((s) => [
        s.id,
        formatDateTimeCO(s.openedAtMs),
        s.closedAtMs ? formatDateTimeCO(s.closedAtMs) : '',
        s.openedByName,
        s.closedByName || '',
        s.initialBase,
        s.totalSales,
        s.expectedCash,
        s.countedCash ?? 0,
        s.difference ?? 0,
      ])
    );
  };

  const countedNumeric = roundCOP(Number(countedCashInput || 0));
  const diffPreview = activeCashSession ? countedNumeric - activeCashSession.expectedCash : 0;

  return (
    <div className="space-y-6">
      <KpiHeaderRow
        title="Caja y cierres"
        subtitle="Control de base, movimientos y cuadre diario de efectivo."
        onNavigate={onNavigate}
        onOpenConflicts={onOpenConflicts}
        showKpis={false}
      />

      {closedHistory.length > 0 && (
        <div className="flex justify-end">
          <button
            onClick={exportClosuresCsv}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-xs font-semibold"
          >
            <Download className="w-4 h-4" />
            <span>Exportar cierres CSV</span>
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl bg-[#FDECEC] border border-[#FCA5A5] text-[#991B1B] px-4 py-3 text-sm">
          {errorMsg}
        </div>
      )}

      {!activeCashSession ? (
        <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-6 max-w-lg">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-xl bg-[#FDF6E7] dark:bg-[#2B2518] flex items-center justify-center text-[#B78103]">
              <Coins className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-base">Apertura de caja</h2>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                Ingresa la base inicial en efectivo para iniciar el turno actual.
              </p>
            </div>
          </div>

          <form onSubmit={handleOpenShift} className="space-y-4">
            <div>
              <label className="text-xs font-semibold block mb-1.5">Base inicial (COP)</label>
              <input
                type="number"
                min={0}
                required
                value={initialBaseInput}
                onChange={(e) => setInitialBaseInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] dark:bg-[#161412] border border-[#E7DFD1] dark:border-[#35302A] text-base font-semibold tabular-nums"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] disabled:opacity-40 text-[#1E1B18] font-semibold text-sm"
            >
              {submitting ? 'Abriendo turno...' : 'Abrir turno de caja'}
            </button>
          </form>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Active Shift Summary */}
          <div className="lg:col-span-2 space-y-6">
            {isCloudLinked && pendingEntityIds.has(activeCashSession.id) && (
              <div className="rounded-xl bg-[#FEF3C7] dark:bg-amber-950/40 border border-[#F2D388] dark:border-amber-800 px-3.5 py-2 text-xs font-medium text-[#92400E] dark:text-amber-200 flex items-center gap-2">
                <Clock className="w-4 h-4 shrink-0" />
                <span>Turno de caja con cambios pendientes por subir a la nube.</span>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-2xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] p-4">
                <div className="text-xs text-[#7C5B10] dark:text-amber-300 font-medium">
                  Base inicial
                </div>
                <div className="text-xl font-bold tabular-nums mt-1">
                  {formatCOP(activeCashSession.initialBase)}
                </div>
              </div>
              <div className="rounded-2xl bg-[#EBF7EE] dark:bg-emerald-950/35 border border-[#CDE9D4] dark:border-emerald-900/50 p-4">
                <div className="text-xs text-[#166534] dark:text-emerald-300 font-medium">
                  Ventas del turno
                </div>
                <div className="text-xl font-bold tabular-nums mt-1">
                  {formatCOP(activeCashSession.totalSales)}
                </div>
              </div>
              <div className="rounded-2xl bg-[#E8F4FD] dark:bg-sky-950/35 border border-[#C8E3F8] dark:border-sky-900/50 p-4">
                <div className="text-xs text-[#1E40AF] dark:text-sky-300 font-medium">
                  Efectivo esperado en caja
                </div>
                <div className="text-xl font-bold tabular-nums mt-1">
                  {formatCOP(activeCashSession.expectedCash)}
                </div>
              </div>
            </div>

            {/* Sales by Payment Method */}
            <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5">
              <h3 className="text-sm font-bold mb-3">Desglose por método de pago</h3>
              {!activeCashSession.salesByMethod ||
              Object.keys(activeCashSession.salesByMethod).length === 0 ? (
                <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                  Sin ventas registradas en este turno todavía.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {Object.entries(activeCashSession.salesByMethod).map(([name, amount]) => (
                    <div
                      key={name}
                      className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] p-3 border border-[#E7DFD1] dark:border-[#35302A]"
                    >
                      <div className="text-xs text-[#6E675F] dark:text-[#A8A095]">{name}</div>
                      <div className="text-sm font-bold tabular-nums mt-0.5">
                        {formatCOP(amount)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Income / Expense Movements */}
            <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
              <h3 className="text-sm font-bold">Registrar ingreso o egreso de efectivo</h3>
              <form onSubmit={handleAddMovement} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <select
                  value={movType}
                  onChange={(e) => setMovType(e.target.value as 'income' | 'expense')}
                  className="px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] text-xs font-medium"
                >
                  <option value="expense">Egreso (Salida)</option>
                  <option value="income">Ingreso (Entrada)</option>
                </select>
                <input
                  type="number"
                  min={1}
                  required
                  value={movAmount}
                  onChange={(e) => setMovAmount(e.target.value)}
                  placeholder="Valor COP"
                  className="px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] text-xs tabular-nums"
                />
                <input
                  type="text"
                  required
                  value={movReason}
                  onChange={(e) => setMovReason(e.target.value)}
                  placeholder="Concepto (ej: Compra hielo)"
                  className="px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] text-xs"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#1E1B18] disabled:opacity-40 text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{submitting ? 'Guardando...' : 'Registrar'}</span>
                </button>
              </form>

              {activeCashSession.movements.length > 0 && (
                <div className="divide-y divide-[#F1ECE2] dark:divide-[#2F2A25] pt-2">
                  {activeCashSession.movements.map((m) => (
                    <div key={m.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        {m.type === 'income' ? (
                          <ArrowUpCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : (
                          <ArrowDownCircle className="w-4 h-4 text-rose-600 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium truncate">{m.reason}</div>
                          <div className="text-[11px] text-[#8C847B] truncate">
                            {m.createdBy} · {formatDateTimeCO(m.createdAtMs)}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`font-bold tabular-nums shrink-0 ${
                          m.type === 'income' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {m.type === 'income' ? '+' : '-'}
                        {formatCOP(m.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Close Shift Box */}
          <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 h-fit space-y-4">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#D99B16]" />
              <h3 className="text-base font-bold">Cierre de caja</h3>
            </div>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
              Turno abierto por <strong>{activeCashSession.openedByName}</strong> el{' '}
              {formatDateTimeCO(activeCashSession.openedAtMs)}.
            </p>

            <div>
              <label className="text-xs font-semibold block mb-1.5">
                Efectivo contado físicamente (COP)
              </label>
              <input
                type="number"
                min={0}
                value={countedCashInput}
                onChange={(e) => setCountedCashInput(e.target.value)}
                placeholder={String(activeCashSession.expectedCash)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] dark:bg-[#161412] border border-[#E7DFD1] dark:border-[#35302A] text-base font-semibold tabular-nums"
              />
            </div>

            {countedCashInput !== '' && (
              <div
                className={`rounded-xl p-3 text-xs font-semibold flex justify-between ${
                  diffPreview === 0
                    ? 'bg-[#EBF7EE] text-[#166534]'
                    : diffPreview > 0
                    ? 'bg-[#E8F4FD] text-[#1E40AF]'
                    : 'bg-[#FDECEC] text-[#991B1B]'
                }`}
              >
                <span>Diferencia estimada:</span>
                <span className="tabular-nums">{formatCOP(diffPreview)}</span>
              </div>
            )}

            <button
              disabled={countedCashInput === ''}
              onClick={() => setConfirmCloseOpen(true)}
              className="w-full py-3 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] disabled:opacity-40 text-[#1E1B18] font-semibold text-sm"
            >
              Cerrar caja
            </button>
          </div>
        </div>
      )}

      {/* Immutable Closure History */}
      <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5">
        <h3 className="text-base font-bold mb-3">Historial de cierres de caja</h3>
        {closedHistory.length === 0 ? (
          <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
            Aún no hay cierres de caja finalizados.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#EFE9DF] dark:border-[#35302A] text-[#6E675F]">
                  <th className="py-2 pr-3">Fecha cierre</th>
                  <th className="py-2 pr-3">Responsable</th>
                  <th className="py-2 pr-3 text-right">Base</th>
                  <th className="py-2 pr-3 text-right">Ventas</th>
                  <th className="py-2 pr-3 text-right">Esperado</th>
                  <th className="py-2 pr-3 text-right">Contado</th>
                  <th className="py-2 text-right">Diferencia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4EFE6] dark:divide-[#2A2520]">
                {closedHistory.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => openClosureAudit(s)}
                    className="cursor-pointer hover:bg-[#FAF7F2] dark:hover:bg-[#26221E]"
                  >
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <div>{formatDateTimeCO(s.closedAtMs || s.openedAtMs)}</div>
                      {isCloudLinked && pendingEntityIds.has(s.id) && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#92400E] dark:text-amber-300">
                          <Clock className="w-3 h-3 shrink-0" />
                          <span>Por subir a la nube</span>
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">{s.closedByName || s.openedByName}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{formatCOP(s.initialBase)}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums font-medium">
                      {formatCOP(s.totalSales)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{formatCOP(s.expectedCash)}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {formatCOP(s.countedCash ?? 0)}
                    </td>
                    <td
                      className={`py-2.5 text-right tabular-nums font-semibold ${
                        (s.difference ?? 0) === 0
                          ? 'text-emerald-700'
                          : (s.difference ?? 0) < 0
                          ? 'text-rose-700'
                          : 'text-sky-700'
                      }`}
                    >
                      {formatCOP(s.difference ?? 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Closed Cash Session Audit & Append-only Adjustments Modal */}
      {selectedClosure && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (!submitting) setSelectedClosure(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Auditoría de cierre de caja"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 shadow-xl space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-bold text-base">Auditoría de cierre de caja</h3>
                <p className="text-[#6E675F] dark:text-[#A8A095]">
                  Cerrado por {selectedClosure.closedByName || selectedClosure.openedByName} ·{' '}
                  {formatDateTimeCO(selectedClosure.closedAtMs || selectedClosure.openedAtMs)}
                </p>
              </div>
              <button
                type="button"
                aria-label="Cerrar auditoría"
                onClick={() => setSelectedClosure(null)}
                className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[#F3EDE2] dark:hover:bg-[#292521]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] p-3 space-y-1">
              <div className="flex justify-between">
                <span>Base inicial:</span>
                <span className="tabular-nums font-semibold">{formatCOP(selectedClosure.initialBase)}</span>
              </div>
              <div className="flex justify-between">
                <span>Ventas totales:</span>
                <span className="tabular-nums font-semibold">{formatCOP(selectedClosure.totalSales)}</span>
              </div>
              <div className="flex justify-between">
                <span>Efectivo esperado:</span>
                <span className="tabular-nums font-semibold">{formatCOP(selectedClosure.expectedCash)}</span>
              </div>
              <div className="flex justify-between">
                <span>Efectivo contado:</span>
                <span className="tabular-nums font-semibold">{formatCOP(selectedClosure.countedCash ?? 0)}</span>
              </div>
              <div className="flex justify-between font-bold pt-1 border-t border-[#E7DFD1] dark:border-[#35302A]">
                <span>Diferencia:</span>
                <span className="tabular-nums">{formatCOP(selectedClosure.difference ?? 0)}</span>
              </div>
            </div>

            {isCloudLinked && (
              <div className="space-y-2.5">
                <div className="font-semibold">
                  Ajustes auditables ({closureAdjustments.length})
                </div>

                {role === 'admin' && (
                  <form onSubmit={handleSaveCashAdjustment} className="space-y-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-3">
                    <select
                      value={adjType}
                      onChange={(e) => setAdjType(e.target.value as CashSessionAdjustmentType)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                    >
                      {Object.entries(CASH_ADJ_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      required
                      value={adjDelta}
                      onChange={(e) => setAdjDelta(e.target.value)}
                      placeholder="Ajuste en COP (ej: -10000 o 5000)"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] tabular-nums"
                    />
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={300}
                      value={adjReason}
                      onChange={(e) => setAdjReason(e.target.value)}
                      placeholder="Motivo obligatorio de auditoría"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                    />
                    {adjError && <p className="text-[11px] text-[#991B1B]">{adjError}</p>}
                    <button
                      type="submit"
                      className="w-full py-2 rounded-lg bg-[#1E1B18] text-white font-semibold"
                    >
                      Registrar ajuste inmutable
                    </button>
                  </form>
                )}

                {closureAdjustments.length > 0 && (
                  <div className="divide-y divide-[#F1ECE2] dark:divide-[#2F2A25]">
                    {closureAdjustments.map((adj) => (
                      <div key={adj.id} className="py-1.5 space-y-0.5">
                        <div className="flex justify-between font-semibold">
                          <span>{CASH_ADJ_LABELS[adj.type]}</span>
                          <span className="tabular-nums">{formatCOP(adj.amountDelta)}</span>
                        </div>
                        <div className="text-[11px] text-[#6E675F] dark:text-[#A8A095]">
                          {adj.reason} · {adj.createdByName} · {formatDateTimeCO(adj.createdAtMs)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Close Confirmation Modal */}
      {confirmCloseOpen && activeCashSession && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (!submitting) setConfirmCloseOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirmar cierre de caja"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-[#D99B16]" />
              <h3 className="font-bold text-base">Confirmar cierre de caja</h3>
            </div>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
              Los cierres realizados quedan registrados de forma inmutable en el historial.
            </p>
            <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span>Efectivo esperado:</span>
                <span className="tabular-nums font-semibold">
                  {formatCOP(activeCashSession.expectedCash)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Efectivo contado:</span>
                <span className="tabular-nums font-semibold">{formatCOP(countedNumeric)}</span>
              </div>
              <div className="flex justify-between font-bold pt-1 border-t border-[#E7DFD1] dark:border-[#35302A]">
                <span>Diferencia:</span>
                <span className="tabular-nums">{formatCOP(diffPreview)}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 justify-end">
              <button
                onClick={() => setConfirmCloseOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                disabled={submitting}
                onClick={handleConfirmClose}
                className="px-4 py-2 rounded-xl bg-[#F5B82E] disabled:opacity-40 text-[#1E1B18] text-xs font-semibold"
              >
                {submitting ? 'Cerrando...' : 'Confirmar cierre'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
