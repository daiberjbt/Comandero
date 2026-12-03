import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock, X } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { CashSession, OrderRecord, TableNode } from '../types/models';
import { formatCOP, formatDateTimeCO } from '../utils/currency';

export const ConflictModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { conflicts, resolveConflict } = useComandero();
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || conflicts.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, conflicts.length, onClose]);

  if (!open || conflicts.length === 0) return null;

  const handleResolve = async (id: string, resolution: 'keep_remote' | 'keep_local') => {
    if (resolvingId) return;
    setResolvingId(id);
    try {
      await resolveConflict(id, resolution);
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Revisar diferencias entre dispositivos"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7E0D5] dark:border-[#35302A] shadow-xl overflow-hidden max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#EFE9DF] dark:border-[#35302A]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#FDECEC] dark:bg-red-950/40 flex items-center justify-center text-[#991B1B] dark:text-red-300">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[#1E1B18] dark:text-[#F4EFE6]">
                Revisar diferencias entre dispositivos
              </h3>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                Elige qué información conservar sin perder ventas ni registros.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar revisión de diferencias"
            className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {conflicts.map((c) => {
            const localOrd = c.entityType === 'order' ? (c.localSnapshot as OrderRecord) : null;
            const remoteOrd = c.entityType === 'order' ? (c.remoteSnapshot as OrderRecord) : null;
            const localSess =
              c.entityType === 'cashSession' ? (c.localSnapshot as CashSession) : null;
            const remoteSess =
              c.entityType === 'cashSession' ? (c.remoteSnapshot as CashSession) : null;
            const localTable = c.entityType === 'table' ? (c.localSnapshot as TableNode) : null;
            const remoteTable = c.entityType === 'table' ? (c.remoteSnapshot as TableNode) : null;

            const isRemoteTerminal =
              (remoteOrd && (remoteOrd.status === 'paid' || remoteOrd.status === 'cancelled')) ||
              (remoteSess && remoteSess.status === 'closed');
            const allowKeepLocal = c.entityType === 'order' && !isRemoteTerminal;

            return (
              <div
                key={c.id}
                className="rounded-xl border border-[#E7E0D5] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#26221E] p-4 space-y-3"
              >
                <div>
                  <h4 className="font-semibold text-sm text-[#1E1B18] dark:text-[#F4EFE6]">{c.title}</h4>
                  <p className="text-xs text-[#6E675F] dark:text-[#A8A095] mt-0.5">{c.description}</p>
                  <p className="text-[11px] text-[#8C847B] mt-1">{formatDateTimeCO(c.createdAtMs)}</p>
                </div>

                {localOrd && remoteOrd && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] p-3 border border-[#E7E0D5] dark:border-[#35302A]">
                      <div className="font-medium text-[#1E1B18] dark:text-[#F4EFE6] mb-1">
                        Tu versión local
                      </div>
                      <div className="text-[#6E675F] dark:text-[#A8A095]">
                        Estado: {localOrd.status} · Ítems: {localOrd.items.length} · Total:{' '}
                        <span className="tabular-nums font-medium">{formatCOP(localOrd.total)}</span>
                      </div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] p-3 border border-[#E7E0D5] dark:border-[#35302A]">
                      <div className="font-medium text-[#1E1B18] dark:text-[#F4EFE6] mb-1">
                        Versión en la nube
                      </div>
                      <div className="text-[#6E675F] dark:text-[#A8A095]">
                        Estado: {remoteOrd.status} · Ítems: {remoteOrd.items.length} · Total:{' '}
                        <span className="tabular-nums font-medium">{formatCOP(remoteOrd.total)}</span>
                      </div>
                    </div>
                  </div>
                )}

                {localSess && remoteSess && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] p-3 border border-[#E7E0D5] dark:border-[#35302A] space-y-0.5">
                      <div className="font-medium text-[#1E1B18] dark:text-[#F4EFE6]">
                        Turno local ({localSess.status})
                      </div>
                      <div className="text-[#6E675F] dark:text-[#A8A095]">
                        Ventas: <span className="tabular-nums font-medium">{formatCOP(localSess.totalSales)}</span> · Esperado:{' '}
                        <span className="tabular-nums font-medium">{formatCOP(localSess.expectedCash)}</span>
                      </div>
                      {typeof localSess.countedCash === 'number' && (
                        <div className="text-[#6E675F] dark:text-[#A8A095]">
                          Contado: <span className="tabular-nums font-medium">{formatCOP(localSess.countedCash)}</span>
                        </div>
                      )}
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] p-3 border border-[#E7E0D5] dark:border-[#35302A] space-y-0.5">
                      <div className="font-medium text-[#1E1B18] dark:text-[#F4EFE6]">
                        Turno en nube ({remoteSess.status})
                      </div>
                      <div className="text-[#6E675F] dark:text-[#A8A095]">
                        Ventas: <span className="tabular-nums font-medium">{formatCOP(remoteSess.totalSales)}</span> · Esperado:{' '}
                        <span className="tabular-nums font-medium">{formatCOP(remoteSess.expectedCash)}</span>
                      </div>
                      {typeof remoteSess.countedCash === 'number' && (
                        <div className="text-[#6E675F] dark:text-[#A8A095]">
                          Contado: <span className="tabular-nums font-medium">{formatCOP(remoteSess.countedCash)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {localTable && remoteTable && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] p-3 border border-[#E7E0D5] dark:border-[#35302A]">
                      <div className="font-medium text-[#1E1B18] dark:text-[#F4EFE6] mb-1">
                        Mesa local: {localTable.name}
                      </div>
                      <div className="text-[#6E675F] dark:text-[#A8A095]">
                        Estado: {localTable.status}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] p-3 border border-[#E7E0D5] dark:border-[#35302A]">
                      <div className="font-medium text-[#1E1B18] dark:text-[#F4EFE6] mb-1">
                        Mesa nube: {remoteTable.name}
                      </div>
                      <div className="text-[#6E675F] dark:text-[#A8A095]">
                        Estado: {remoteTable.status}
                      </div>
                    </div>
                  </div>
                )}

                {isRemoteTerminal && (
                  <div className="flex items-center gap-1.5 text-[11px] text-[#78716C] dark:text-[#A8A095]">
                    <Lock className="w-3.5 h-3.5 shrink-0 text-[#B78103]" />
                    <span>
                      La versión en la nube ya es definitiva y no puede sobrescribirse desde este dispositivo.
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 justify-end">
                  <button
                    type="button"
                    disabled={resolvingId === c.id}
                    onClick={() => handleResolve(c.id, 'keep_remote')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E4DDD0] dark:border-[#3D3730] bg-white dark:bg-[#201D1A] text-xs font-medium hover:bg-[#F3EDE2] disabled:opacity-40 transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Conservar versión guardada en la nube</span>
                  </button>
                  {allowKeepLocal && (
                    <button
                      type="button"
                      disabled={resolvingId === c.id}
                      onClick={() => handleResolve(c.id, 'keep_local')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] text-xs font-medium disabled:opacity-40 transition-colors"
                    >
                      <span>Mantener cambios de este dispositivo</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
