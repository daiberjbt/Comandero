import React from 'react';
import { Check, Edit2, Plus, Trash2, X } from 'lucide-react';
import type { TableNode, ZoneDefinition } from '../../types/models';
import { canDeleteZone } from './floorPlanConstants';

interface SpaceManagerModalProps {
  open: boolean;
  zones: ZoneDefinition[];
  tables: TableNode[];
  zoneError: string;
  modalNewSpaceName: string;
  editingSpaceId: string | null;
  editingSpaceName: string;
  confirmDeleteZoneId: string | null;
  onClose: () => void;
  onNewSpaceNameChange: (val: string) => void;
  onEditingSpaceNameChange: (val: string) => void;
  onSetEditingSpace: (id: string | null, name?: string) => void;
  onSetConfirmDeleteZoneId: (id: string | null) => void;
  onSetZoneError: (err: string) => void;
  onAddSpace: (e: React.FormEvent) => void;
  onRenameSpace: (zoneId: string) => void;
  onDeleteSpace: (zoneId: string) => void;
}

export const SpaceManagerModal: React.FC<SpaceManagerModalProps> = ({
  open,
  zones,
  tables,
  zoneError,
  modalNewSpaceName,
  editingSpaceId,
  editingSpaceName,
  confirmDeleteZoneId,
  onClose,
  onNewSpaceNameChange,
  onEditingSpaceNameChange,
  onSetEditingSpace,
  onSetConfirmDeleteZoneId,
  onSetZoneError,
  onAddSpace,
  onRenameSpace,
  onDeleteSpace,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md max-h-[90vh] flex flex-col rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] shadow-2xl p-5 space-y-4 overflow-hidden">
        <div className="flex items-start justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="text-lg font-bold">Espacios del restaurante</h3>
            <p className="text-xs text-[#78716C] dark:text-[#A8A095] mt-0.5">
              Agrega, renombra o elimina zonas como Principal, Terraza, Barra o VIP.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {zoneError && (
          <div className="rounded-xl bg-[#FDECEC] border border-[#FCA5A5] text-[#991B1B] px-3 py-2 text-xs font-medium shrink-0">
            {zoneError}
          </div>
        )}

        <form onSubmit={onAddSpace} className="flex gap-2 shrink-0">
          <input
            type="text"
            required
            value={modalNewSpaceName}
            onChange={(e) => onNewSpaceNameChange(e.target.value)}
            placeholder="Nuevo espacio (ej: Principal, Terraza)..."
            className="min-w-0 flex-1 px-3 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-xs font-semibold shrink-0 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Añadir</span>
          </button>
        </form>

        <div className="space-y-2 flex-1 min-h-0 overflow-y-auto">
          {zones.map((z) => {
            const count = tables.filter((t) => t.zoneId === z.id && t.kind === 'table').length;
            const isEditing = editingSpaceId === z.id;
            const isConfirmingDel = confirmDeleteZoneId === z.id;

            return (
              <div
                key={z.id}
                className="rounded-2xl bg-[#F6F3EC] dark:bg-[#26221E] p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  {isEditing ? (
                    <div className="flex items-center gap-1.5 flex-1 min-w-0">
                      <input
                        type="text"
                        value={editingSpaceName}
                        onChange={(e) => onEditingSpaceNameChange(e.target.value)}
                        className="min-w-0 flex-1 px-2.5 py-1 rounded-lg border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#161412] text-xs font-medium"
                      />
                      <button
                        type="button"
                        onClick={() => onRenameSpace(z.id)}
                        className="p-1.5 rounded-lg bg-[#FFD768] text-[#1C1917]"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSetEditingSpace(null)}
                        className="p-1.5 rounded-lg bg-white dark:bg-[#201D1A]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="min-w-0">
                        <div className="text-sm font-bold truncate">{z.name}</div>
                        <div className="text-[11px] text-[#78716C] dark:text-[#A8A095]">
                          {count} {count === 1 ? 'mesa' : 'mesas'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onSetEditingSpace(z.id, z.name);
                            onSetConfirmDeleteZoneId(null);
                          }}
                          aria-label={`Renombrar ${z.name}`}
                          className="p-1.5 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC]"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        {zones.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const err = canDeleteZone(z.id, zones, tables);
                              if (err) {
                                onSetZoneError(err);
                                return;
                              }
                              onSetZoneError('');
                              onSetConfirmDeleteZoneId(isConfirmingDel ? null : z.id);
                            }}
                            aria-label={`Eliminar ${z.name}`}
                            className="p-1.5 rounded-lg bg-[#FDECEC] text-[#991B1B]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {isConfirmingDel && (
                  <div className="pt-2 border-t border-[#E6E0D4] dark:border-[#35302A] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-[#991B1B] font-medium">
                      ¿Eliminar espacio{count > 0 ? ` y sus ${count} mesas` : ''}?
                    </span>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onSetConfirmDeleteZoneId(null)}
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E6E0D4] font-medium"
                      >
                        No
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSpace(z.id)}
                        className="px-2.5 py-1 rounded-lg bg-[#991B1B] text-white font-semibold"
                      >
                        Eliminar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
