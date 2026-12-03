import React from 'react';
import { Check, X } from 'lucide-react';
import { APP_CONFIG } from '../../config/appConfig';
import type { MenuProduct, OrderItem, ProductOption } from '../../types/models';
import { formatCOP } from '../../utils/currency';

interface OrderCustomizationModalProps {
  product: MenuProduct | null;
  pickedVariant: ProductOption | null;
  pickedAddons: ProductOption[];
  customNote: string;
  submittingAction: boolean;
  onClose: () => void;
  onPickVariant: (variant: ProductOption) => void;
  onToggleAddon: (addon: ProductOption) => void;
  onNoteChange: (note: string) => void;
  onAppendQuickNote: (quickNote: string) => void;
  onConfirm: () => void;
}

export const OrderCustomizationModal: React.FC<OrderCustomizationModalProps> = ({
  product,
  pickedVariant,
  pickedAddons,
  customNote,
  submittingAction,
  onClose,
  onPickVariant,
  onToggleAddon,
  onNoteChange,
  onAppendQuickNote,
  onConfirm,
}) => {
  if (!product) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={() => {
        if (!submittingAction) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Personalizar ${product.name}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 shadow-xl space-y-4"
      >
        <div className="flex items-start justify-between">
          <div>
            <h3 className="font-bold text-base">{product.name}</h3>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095] tabular-nums">
              Base: {formatCOP(product.price)}
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar personalización"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {product.variants.length > 0 && (
          <div>
            <label className="text-xs font-semibold block mb-1.5">Variante</label>
            <div className="grid grid-cols-2 gap-2">
              {product.variants.map((v) => (
                <button
                  key={v.id}
                  onClick={() => onPickVariant(v)}
                  className={`p-2.5 rounded-xl border text-left text-xs font-medium ${
                    pickedVariant?.id === v.id
                      ? 'bg-[#FEF3C7] border-[#F5B82E] text-[#1E1B18]'
                      : 'border-[#E7DFD1] dark:border-[#35302A]'
                  }`}
                >
                  <div>{v.name}</div>
                  {v.extraPrice !== 0 && (
                    <div className="text-[11px] opacity-75 tabular-nums">
                      {v.extraPrice > 0 ? `+${formatCOP(v.extraPrice)}` : formatCOP(v.extraPrice)}
                    </div>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        {product.addons.length > 0 && (
          <div>
            <label className="text-xs font-semibold block mb-1.5">Adiciones</label>
            <div className="space-y-1.5">
              {product.addons.map((a) => {
                const selected = pickedAddons.some((x) => x.id === a.id);
                return (
                  <button
                    key={a.id}
                    onClick={() => onToggleAddon(a)}
                    className={`w-full flex items-center justify-between p-2.5 rounded-xl border text-xs ${
                      selected
                        ? 'bg-[#EBF7EE] border-emerald-400 text-[#166534]'
                        : 'border-[#E7DFD1] dark:border-[#35302A]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      {selected && <Check className="w-3.5 h-3.5" />}
                      <span>{a.name}</span>
                    </span>
                    <span className="tabular-nums font-semibold">+{formatCOP(a.extraPrice)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <label className="text-xs font-semibold block mb-1.5">Observaciones</label>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {APP_CONFIG.quickNotes.map((qn) => (
              <button
                key={qn}
                onClick={() => onAppendQuickNote(qn)}
                className="px-2 py-1 rounded-lg bg-[#FAF7F2] dark:bg-[#292521] text-[11px] hover:bg-[#F3EDE2]"
              >
                + {qn}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={customNote}
            onChange={(e) => onNoteChange(e.target.value)}
            placeholder="Ej: Sin cebolla, salsa aparte..."
            className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-sm"
          />
        </div>

        <button
          disabled={submittingAction}
          onClick={onConfirm}
          className="w-full py-3 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] disabled:opacity-40 text-[#1E1B18] font-semibold text-sm"
        >
          Agregar al pedido
        </button>
      </div>
    </div>
  );
};

interface CancelOrderItemModalProps {
  item: OrderItem | null;
  reason: string;
  submittingAction: boolean;
  onReasonChange: (reason: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}

export const CancelOrderItemModal: React.FC<CancelOrderItemModalProps> = ({
  item,
  reason,
  submittingAction,
  onReasonChange,
  onClose,
  onConfirm,
}) => {
  if (!item) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={() => {
        if (!submittingAction) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Cancelar producto enviado"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 shadow-xl space-y-4"
      >
        <h3 className="font-bold text-base">Cancelar producto enviado</h3>
        <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
          "{item.productName}" ya fue enviado a cocina. La cancelación quedará registrada en el historial y notificará a cocina.
        </p>
        <input
          type="text"
          value={reason}
          onChange={(e) => onReasonChange(e.target.value)}
          placeholder="Motivo obligatorio (ej: Error de digitación, cliente cambió)"
          className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-sm"
        />
        <div className="flex flex-wrap gap-2 justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] text-xs font-medium"
          >
            Volver
          </button>
          <button
            disabled={submittingAction || !reason.trim()}
            onClick={onConfirm}
            className="px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-semibold disabled:opacity-40"
          >
            Confirmar cancelación
          </button>
        </div>
      </div>
    </div>
  );
};
