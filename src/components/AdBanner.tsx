import React, { useState } from 'react';
import { ChefHat, X } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';

interface AdBannerProps {
  slotIndex?: number;
  onUpgradeClick?: () => void;
}

/**
 * Discrete, non-invasive sponsor banner matching the exact MagicPath card design.
 * Shown ONLY on non-critical screens until permanently unlocked via the 30.000 COP payment.
 */
export const AdBanner: React.FC<AdBannerProps> = ({ slotIndex = 0 }) => {
  const { adFreeVerified, entitlement } = useComandero();
  const [dismissed, setDismissed] = useState(false);

  if (entitlement.adFreeActive || adFreeVerified || dismissed) return null;

  const copy =
    slotIndex % 2 === 0
      ? 'Pequeños negocios, grandes ideas.'
      : 'Rollos térmicos 80mm y 58mm para tu punto de venta.';

  return (
    <div className="space-y-4 pt-1">
      <div className="rounded-[22px] bg-[#ECE7DD] dark:bg-[#23201C] px-4 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-[#F6F2EA] dark:bg-[#2E2A25] flex items-center justify-center text-[#1C1917] dark:text-[#F4EFE6] shrink-0">
            <ChefHat className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-semibold tracking-wider text-[#78716C] dark:text-[#9D958B] uppercase">
              ESPACIO PATROCINADO · EJEMPLO
            </div>
            <p className="text-sm font-semibold text-[#1C1917] dark:text-[#F4EFE6] truncate">
              {copy}
            </p>
          </div>
        </div>
        <button
          onClick={() => setDismissed(true)}
          aria-label="Cerrar espacio patrocinado"
          className="p-1.5 rounded-full text-[#78716C] hover:bg-[#E1DBD0] dark:hover:bg-[#322D27] shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <p className="text-center text-xs text-[#8C847B] dark:text-[#8E867D]">
        Comandero · Hecho para restaurantes independientes
      </p>
    </div>
  );
};
