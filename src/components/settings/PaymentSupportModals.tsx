import React, { useEffect } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Heart,
  QrCode,
  Share2,
  X,
} from 'lucide-react';
import { formatCOP } from '../../utils/currency';
import { resolveCycleAmountCop } from '../../config/pricingConfig';
import type { CommercialConfig, LicenseCycle } from '../../types/models';
import { NequiQrCard, type NequiConfigState } from '../NequiQrCard';

interface SupportModalProps {
  open: boolean;
  step: 'menu' | 'donate';
  amountInput: string;
  amountNum: number;
  isAmountValid: boolean;
  note: string;
  messageSent: boolean;
  shareCopied: boolean;
  nequiConfig: NequiConfigState | null;
  nequiLoading: boolean;
  onClose: () => void;
  onStepChange: (step: 'menu' | 'donate') => void;
  onAmountChange: (val: string) => void;
  onNoteChange: (val: string) => void;
  onMarkSent: () => void;
  onShare: () => void;
}

export const VoluntarySupportModal: React.FC<SupportModalProps> = ({
  open,
  step,
  amountInput,
  amountNum,
  isAmountValid,
  note,
  messageSent,
  shareCopied,
  nequiConfig,
  nequiLoading,
  onClose,
  onStepChange,
  onAmountChange,
  onNoteChange,
  onMarkSent,
  onShare,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Apoyar al creador"
    >
      <div className="comandero-settings-panel w-full max-w-md max-h-[90vh] overflow-y-auto rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {step === 'donate' ? (
              <button
                type="button"
                onClick={() => onStepChange('menu')}
                aria-label="Volver"
                className="w-10 h-10 rounded-2xl bg-[#F3EDE2] dark:bg-[#292521] flex items-center justify-center text-[#1C1917] dark:text-[#F4EFE6] shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            ) : (
              <div className="w-10 h-10 rounded-2xl bg-[#FFD768] flex items-center justify-center text-[#1C1917] shrink-0">
                <Heart className="w-5 h-5" />
              </div>
            )}
            <div>
              <h3 className="font-bold text-base">
                {step === 'donate' ? 'Enviar agradecimiento' : 'Apoyar al creador'}
              </h3>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                {step === 'donate'
                  ? 'Aporte económico voluntario desde $5.000 COP.'
                  : 'Comandero es 100% gratis, sin pagos obligatorios.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === 'menu' ? (
          <>
            <p className="text-xs text-[#575049] dark:text-[#BFB7AC] leading-relaxed">
              Puedes usar Comandero de forma ilimitada y sin costo en tu negocio. Si te resulta útil y quieres contribuir de manera voluntaria a que siga creciendo, puedes hacerlo así:
            </p>

            <div className="space-y-2.5 text-xs">
              <button
                type="button"
                onClick={onShare}
                className="w-full rounded-2xl bg-[#F6F3EC] dark:bg-[#26221E] border border-[#E6E0D4] dark:border-[#35302A] p-3.5 flex items-center justify-between gap-3 text-left hover:border-[#FFD768] transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Share2 className="w-4 h-4 text-[#D99B16] shrink-0" />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#1C1917] dark:text-[#F4EFE6]">
                      Recomendar a otro restaurante
                    </div>
                    <div className="text-[11px] text-[#78716C] dark:text-[#A8A095]">
                      {shareCopied
                        ? 'Enlace de recomendación copiado al portapapeles.'
                        : 'Comparte Comandero con colegas y amigos del sector.'}
                    </div>
                  </div>
                </div>
                {shareCopied && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
              </button>

              <button
                type="button"
                onClick={() => onStepChange('donate')}
                className="w-full rounded-2xl bg-[#FFFBEB] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] p-3.5 flex items-center justify-between gap-3 text-left hover:border-[#FFD768] transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Heart className="w-4 h-4 text-[#D99B16] shrink-0" />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#1C1917] dark:text-[#F4EFE6]">
                      Enviar agradecimiento al equipo creador
                    </div>
                    <div className="text-[11px] text-[#78716C] dark:text-[#A8A095]">
                      Apoyo económico voluntario desde $5.000 COP vía QR Nequi.
                    </div>
                  </div>
                </div>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-xs font-semibold"
            >
              Cerrar
            </button>
          </>
        ) : messageSent ? (
          <div className="space-y-4 py-2 text-center">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#EBF7EE] text-[#166534] flex items-center justify-center">
              <Check className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <div className="font-bold text-base text-[#1C1917] dark:text-[#F4EFE6]">
                ¡Muchas gracias por tu aporte de {formatCOP(amountNum)} COP!
              </div>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                Tu agradecimiento ayuda directamente a mantener y mejorar Comandero para restaurantes independientes.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-xs font-semibold"
            >
              Listo
            </button>
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              <label className="font-semibold block text-[#1C1917] dark:text-[#F4EFE6]">
                Elige o escribe el valor de tu apoyo (mínimo $5.000 COP)
              </label>
              <div className="grid grid-cols-4 gap-2">
                {[5000, 10000, 20000, 50000].map((preset) => {
                  const active = amountNum === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => onAmountChange(String(preset))}
                      className={`py-2 px-1.5 rounded-xl border text-xs font-bold tabular-nums transition-colors ${
                        active
                          ? 'bg-[#FFD768] border-[#EAB308] text-[#1C1917]'
                          : 'bg-[#FAF7F2] dark:bg-[#26221E] border-[#E6E0D4] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC]'
                      }`}
                    >
                      {formatCOP(preset)}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#78716C]">
                    $
                  </span>
                  <input
                    type="number"
                    min={5000}
                    step={1000}
                    value={amountInput}
                    onChange={(e) => onAmountChange(e.target.value)}
                    placeholder="5000"
                    className="w-full pl-7 pr-14 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs font-bold tabular-nums"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-[#78716C]">
                    COP
                  </span>
                </div>
              </div>

              {!isAmountValid && (
                <p className="text-[11px] text-[#B91C1C] font-medium">
                  El aporte mínimo para enviar agradecimiento es de $5.000 COP.
                </p>
              )}
            </div>

            <div>
              <label className="font-semibold block mb-1 text-[#1C1917] dark:text-[#F4EFE6]">
                Mensaje de agradecimiento (opcional)
              </label>
              <input
                type="text"
                maxLength={140}
                value={note}
                onChange={(e) => onNoteChange(e.target.value)}
                placeholder="Ej: ¡Excelente app para nuestro restaurante!"
                className="w-full min-w-0 px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
              />
            </div>

            <NequiQrCard
              config={nequiConfig}
              loading={nequiLoading}
              amountCop={Math.max(5000, amountNum)}
              conceptLabel="Aporte voluntario al creador"
            />

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onStepChange('menu')}
                className="flex-1 py-2.5 rounded-xl bg-[#F3EDE2] dark:bg-[#292521] text-[#1C1917] dark:text-[#F4EFE6] text-xs font-semibold"
              >
                Volver
              </button>
              <button
                type="button"
                disabled={!isAmountValid}
                onClick={onMarkSent}
                className="flex-1 py-2.5 px-3 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] disabled:opacity-40 text-[#1C1917] text-xs font-bold"
              >
                Ya envié mi aporte
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};


interface RemoveAdsModalProps {
  open: boolean;
  restaurantId: string;
  commercialConfig: CommercialConfig;
  initialMode?: 'local_ad_free' | 'pro';
  nequiConfig: NequiConfigState | null;
  nequiLoading: boolean;
  nequiRefInput: string;
  activationCode: string;
  verifyLoading: boolean;
  paymentError: string;
  copiedRestId: boolean;
  onClose: () => void;
  onNequiRefChange: (val: string) => void;
  onActivationCodeChange: (val: string) => void;
  onCopyRestaurantId: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const RemoveAdsModal: React.FC<RemoveAdsModalProps> = ({
  open,
  restaurantId,
  commercialConfig,
  initialMode = 'pro',
  nequiConfig,
  nequiLoading,
  nequiRefInput,
  activationCode,
  verifyLoading,
  paymentError,
  copiedRestId,
  onClose,
  onNequiRefChange,
  onActivationCodeChange,
  onCopyRestaurantId,
  onSubmit,
}) => {
  const selectedTier = initialMode;
  const [selectedCycle, setSelectedCycle] = React.useState<LicenseCycle>('monthly');

  useEffect(() => {
    if (open) {
      setSelectedCycle(initialMode === 'local_ad_free' ? 'permanent' : 'monthly');
    }
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activeCycle: LicenseCycle = selectedTier === 'local_ad_free' ? 'permanent' : selectedCycle;
  const amountToPay = resolveCycleAmountCop(selectedTier, activeCycle, commercialConfig);
  const conceptLabel =
    selectedTier === 'local_ad_free'
      ? 'Plan Local Sin Anuncios (pago único)'
      : `Plan Pro · ${
          activeCycle === 'monthly'
            ? 'Mensual'
            : activeCycle === 'quarterly'
            ? 'Trimestral'
            : activeCycle === 'semiannual'
            ? 'Semestral'
            : 'Anual'
        } (hasta ${commercialConfig.proPlan.maxDevices} dispositivos)`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Activar o renovar licencia comercial"
    >
      <div className="comandero-settings-panel w-full max-w-md max-h-[90vh] overflow-y-auto rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-[#FFD768] flex items-center justify-center text-[#1C1917] shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base">Activar o renovar licencia</h3>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                Transferencia manual por Nequi y canje con código comercial único.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Dynamic Plan & Billing Cycle Selector */}
        <div className="space-y-2 text-xs">
          <div className="rounded-xl border p-3 font-semibold">{selectedTier === 'pro' ? 'Plan Pro' : 'Local Sin Anuncios'}</div>

          {selectedTier === 'pro' && (
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'monthly', label: '1 mes' },
                  { id: 'quarterly', label: '3 meses' },
                  { id: 'semiannual', label: '6 meses' },
                  { id: 'annual', label: '12 meses' },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCycle(c.id)}
                  className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold ${
                    selectedCycle === c.id
                      ? 'bg-[#FFD768] border-[#EAB308] text-[#1C1917]'
                      : 'bg-[#FAF7F2] dark:bg-[#26221E] border-[#E6E0D4] dark:border-[#35302A]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <NequiQrCard
          config={nequiConfig}
          loading={nequiLoading}
          amountCop={amountToPay}
          conceptLabel={conceptLabel}
        />

        <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E6E0D4] dark:border-[#35302A] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase text-[#78716C] dark:text-[#A8A095]">
              ID de tu restaurante (para tu comprobante)
            </div>
            <div className="font-mono font-bold text-[#1C1917] dark:text-[#F4EFE6] truncate">
              {restaurantId}
            </div>
          </div>
          <button
            type="button"
            onClick={onCopyRestaurantId}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] text-[11px] font-semibold shrink-0"
          >
            {copiedRestId ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
            <span>{copiedRestId ? 'Copiado' : 'Copiar ID'}</span>
          </button>
        </div>

        {paymentError && (
          <div className="rounded-xl bg-[#FDECEC] dark:bg-rose-950/40 border border-[#F8C7C7] dark:border-rose-900 px-3.5 py-2.5 text-xs text-[#991B1B] dark:text-rose-200 space-y-1">
            <div className="font-semibold">No se pudo activar la licencia</div>
            <div>{paymentError}</div>
          </div>
        )}

        <form
          onSubmit={onSubmit}
          className="pt-2 border-t border-[#EFE9DF] dark:border-[#35302A] space-y-2.5 text-xs"
        >
          <div className="font-semibold text-[#1C1917] dark:text-[#F4EFE6]">
            Canjear código de licencia comercial
          </div>
          <p className="text-[11px] text-[#78716C] dark:text-[#A8A095] leading-relaxed">
            Después de transferir {formatCOP(amountToPay)} COP por Nequi, ingresa tu código único de licencia comercial (distinto al código de vinculación entre dispositivos).
          </p>

          <input
            type="text"
            value={nequiRefInput}
            onChange={(e) => onNequiRefChange(e.target.value)}
            placeholder="Referencia / comprobante Nequi (opcional)"
            className="w-full min-w-0 px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
          />

          <div className="flex gap-2">
            <input
              type="text"
              value={activationCode}
              onChange={(e) => onActivationCodeChange(e.target.value)}
              placeholder="Ej: CMD-XXXX-XXXX-XXXX"
              className="min-w-0 flex-1 px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs font-mono uppercase"
            />
            <button
              type="submit"
              disabled={verifyLoading || !activationCode.trim()}
              className="px-4 py-2 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] disabled:opacity-40 text-[#1C1917] text-xs font-bold shrink-0"
            >
              {verifyLoading ? 'Validando...' : 'Activar'}
            </button>
          </div>
        </form>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2.5 rounded-xl bg-[#F3EDE2] dark:bg-[#292521] text-[#1C1917] dark:text-[#F4EFE6] text-xs font-semibold"
        >
          Cerrar
        </button>
      </div>
    </div>
  );
};

interface BackupConfirmModalProps {
  open: boolean;
  busy?:boolean;
  encrypted?:boolean;
  password?:string;
  error?:string;
  onPasswordChange?:(value:string)=>void;
  onCancel: () => void;
  onConfirm: () => void;
}

export const BackupConfirmModal: React.FC<BackupConfirmModalProps> = ({
  open,busy=false,encrypted=false,password='',error='',onPasswordChange,
  onCancel,
  onConfirm,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Confirmar restauración"
    >
      <div className="comandero-settings-panel w-full max-w-sm rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 shadow-xl space-y-4">
        <div className="flex items-center gap-2 text-[#92400E]">
          <AlertTriangle className="w-5 h-5" />
          <h3 className="font-bold text-base text-[#1E1B18] dark:text-[#F4EFE6]">
            Confirmar restauración
          </h3>
        </div>
        <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
          Se recuperarán la configuración, las mesas y los platos activos del respaldo, sin eliminar registros nuevos ni alterar pedidos activos. Los pedidos históricos y cierres faltantes se recuperan localmente, sin duplicarlos ni reenviar sus pagos a la nube.
        </p>
        {encrypted?<label className="block text-xs font-semibold">Contraseña del respaldo<input type="password" autoComplete="off" value={password} maxLength={256} disabled={busy} onChange={e=>onPasswordChange?.(e.target.value)} className="block w-full mt-1 p-2.5 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-transparent"/></label>:<p className="text-xs text-amber-800 dark:text-amber-300">Este es un respaldo anterior sin cifrar. Guárdalo en un lugar seguro.</p>}
        {error&&<p role="alert" className="text-xs text-red-700 dark:text-red-300">{error}</p>}
        <div className="flex gap-2 justify-end">
          <button
            onClick={onCancel}
            disabled={busy}
            className="px-4 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] text-xs font-medium disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            onClick={onConfirm}
            disabled={busy||(encrypted&&password.length<12)}
            className="px-4 py-2 rounded-xl bg-[#F5B82E] text-[#1E1B18] text-xs font-semibold disabled:opacity-50"
          >
            {busy?'Restaurando…':'Restaurar respaldo'}
          </button>
        </div>
      </div>
    </div>
  );
};

interface SignOutWarningModalProps {
  open: boolean;
  pendingCount: number;
  isOnline: boolean;
  isCloudLinked: boolean;
  onSyncNow: () => void;
  onCancel: () => void;
  onConfirmSignOut: () => Promise<void> | void;
}
export const SignOutWarningModal: React.FC<SignOutWarningModalProps> = ({
  open,pendingCount,isOnline,isCloudLinked,onSyncNow,onCancel,onConfirmSignOut,
}) => {
  const [busy,setBusy]=React.useState(false);
  const [error,setError]=React.useState('');
  React.useEffect(()=>{if(!open)setError('');},[open]);
  React.useEffect(()=>{
    if(!open||busy)return;
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')onCancel();};
    window.addEventListener('keydown',escape);
    return()=>window.removeEventListener('keydown',escape);
  },[open,busy,onCancel]);
  if(!open)return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="alertdialog" aria-modal="true" aria-label="Confirmar cierre de sesión">
      <div className="comandero-settings-panel w-full max-w-sm rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 shadow-xl space-y-4">
        <div className="flex items-center gap-2 text-[#B78103]">
          <AlertTriangle className="w-5 h-5 shrink-0"/>
          <h3 className="font-bold text-base text-[#1E1B18] dark:text-[#F4EFE6]">¿Cerrar sesión?</h3>
        </div>
        <p className="text-sm text-[#6E675F] dark:text-[#A8A095]">¿Estás seguro de que deseas cerrar tu sesión en Comandero? Tus datos locales permanecerán guardados en este dispositivo.</p>
        {pendingCount>0&&<p className="text-xs text-[#92400E] dark:text-amber-300">Tienes <strong>{pendingCount}</strong> cambios pendientes de sincronizar. Solo podrás recuperarlos en este equipo al iniciar sesión con la misma cuenta.</p>}
        {error&&<p role="alert" className="text-xs text-red-600 dark:text-red-300">{error}</p>}
        <div className="flex flex-wrap gap-2 justify-end">
          {pendingCount>0&&isOnline&&isCloudLinked&&<button type="button" disabled={busy} onClick={onSyncNow} className="px-4 py-2 rounded-xl bg-[#FFD768] text-[#1E1B18] text-xs font-semibold">Sincronizar primero</button>}
          <button autoFocus type="button" disabled={busy} onClick={onCancel} className="px-4 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] text-sm font-semibold">Cancelar</button>
          <button type="button" disabled={busy} onClick={async()=>{if(busy)return;setBusy(true);setError('');try{await onConfirmSignOut();}catch{setError('No se pudo cerrar la sesión. Inténtalo de nuevo.');}finally{setBusy(false);}}} className="px-4 py-2 rounded-xl bg-[#991B1B] text-white text-sm font-semibold disabled:opacity-50">{busy?'Cerrando…':'Cerrar sesión'}</button>
        </div>
      </div>
    </div>
  );
};
