import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { formatCOP } from '../utils/currency';

const DEFAULT_NEQUI_QR_URL = '/assets/nequi-qr.jpg';

export interface NequiConfigState {
  configured: boolean;
  llave: string;
  titular: string;
  qrImageUrl: string;
  removeAdsAmountCop: number;
  minSupportAmountCop: number;
  activationConfigured: boolean;
}

interface NequiQrCardProps {
  config: NequiConfigState | null;
  loading?: boolean;
  amountCop: number;
  conceptLabel: string;
}

export const NequiQrCard: React.FC<NequiQrCardProps> = ({
  config,
  loading = false,
  amountCop,
  conceptLabel,
}) => {
  const [copiedKey, setCopiedKey] = useState(false);

  const resolvedQrUrl = config?.qrImageUrl || DEFAULT_NEQUI_QR_URL;

  const handleCopyLlave = async () => {
    if (!config?.llave) return;
    try {
      await navigator.clipboard?.writeText(config.llave);
      setCopiedKey(true);
      window.setTimeout(() => setCopiedKey(false), 2200);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="rounded-2xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E6E0D4] dark:border-[#35302A] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#6E675F] dark:text-[#A8A095]">
          {conceptLabel}
        </span>
        <span className="text-base font-extrabold text-[#1C1917] dark:text-[#F4EFE6] tabular-nums">
          {formatCOP(amountCop)} COP
        </span>
      </div>

      <div className="flex flex-col items-center gap-2.5 pt-1">
        {loading && !config ? (
          <div className="w-52 h-52 rounded-2xl bg-white dark:bg-[#1A1714] border border-[#E6E0D4] dark:border-[#35302A] flex items-center justify-center text-xs text-[#78716C]">
            Cargando QR Nequi...
          </div>
        ) : (
          <div className="p-2.5 rounded-2xl bg-white border border-[#E6E0D4] shadow-xs">
            <img
              src={resolvedQrUrl}
              alt="Código QR llave bancaria Nequi"
              loading="lazy"
              decoding="async"
              className="w-52 h-52 sm:w-56 sm:h-56 object-contain rounded-xl bg-white"
            />
          </div>
        )}

        {(config?.llave || config?.titular) && (
          <div className="w-full rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] px-3 py-2.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              {config?.llave && (
                <>
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-[#78716C] dark:text-[#A8A095]">
                    Llave bancaria Nequi
                  </div>
                  <div className="text-xs font-bold text-[#1C1917] dark:text-[#F4EFE6] truncate">
                    {config.llave}
                  </div>
                </>
              )}
              {config?.titular && (
                <div className="text-[11px] text-[#6E675F] dark:text-[#A8A095] truncate">
                  Titular: {config.titular}
                </div>
              )}
            </div>

            {config?.llave && (
              <button
                type="button"
                onClick={handleCopyLlave}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-[11px] font-semibold shrink-0"
              >
                {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey ? 'Copiada' : 'Copiar'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      <p className="text-[11px] text-[#78716C] dark:text-[#A8A095] text-center leading-relaxed">
        Escanea este código QR desde tu app Nequi para realizar la transferencia de forma directa.
      </p>
    </div>
  );
};
