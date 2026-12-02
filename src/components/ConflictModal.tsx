import React from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { OrderRecord } from '../types/models';
import { formatCOP, formatDateTimeCO } from '../utils/currency';

export const ConflictModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { conflicts, resolveConflict } = useComandero();

  if (!open || conflicts.length === 0) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7E0D5] dark:border-[#35302A] shadow-xl overflow-hidden max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#EFE9DF] dark:border-[#35302A]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#FDECEC] dark:bg-red-950/40 flex items-center justify-center text-[#991B1B] dark:text-red-300">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[#1E1B18] dark:text-[#F4EFE6]">
                Conciliación de conflictos offline
              </h3>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                Revisa los cambios en conflicto sin perder información registrada.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {conflicts.map((c) => {
            const localOrd = c.entityType === 'order' ? (c.localSnapshot as OrderRecord) : null;
            const remoteOrd = c.entityType === 'order' ? (c.remoteSnapshot as OrderRecord) : null;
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

                <div className="flex flex-wrap gap-2 justify-end">
                  <button
                    onClick={() => resolveConflict(c.id, 'keep_remote')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E4DDD0] dark:border-[#3D3730] bg-white dark:bg-[#201D1A] text-xs font-medium hover:bg-[#F3EDE2] transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Conservar versión nube</span>
                  </button>
                  {c.entityType === 'order' && (
                    <button
                      onClick={() => resolveConflict(c.id, 'keep_local')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] text-xs font-medium transition-colors"
                    >
                      <span>Forzar versión local</span>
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
