import React, { useState } from 'react';
import { Check, KeyRound, Shield, Sparkles, Store, UtensilsCrossed } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';

type OnboardingMode = 'choose' | 'fresh' | 'join';

export const OnboardingModal: React.FC<{ onOpenPlatformAdmin?: () => void }> = ({
  onOpenPlatformAdmin,
}) => {
  const {
    needsOnboarding,
    canDismissOnboarding,
    dismissOnboarding,
    hasCloudRestaurantRecord,
    orders,
    cashSessions,
    completeOnboardingFresh,
    completeOnboardingDemo,
    joinRestaurantWithInvite,
  } = useComandero();

  const [mode, setMode] = useState<OnboardingMode>('choose');
  const [name, setName] = useState('');
  const [taxPreset, setTaxPreset] = useState<'inc8' | 'iva19' | 'exempt'>('inc8');
  const [tableCount, setTableCount] = useState(4);
  const [joinRestId, setJoinRestId] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (
    !needsOnboarding ||
    hasCloudRestaurantRecord ||
    orders.length > 0 ||
    cashSessions.length > 0
  ) {
    return null;
  }

  const handleFreshSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErrorMsg('');
    setBusy(true);
    try {
      const taxRate = taxPreset === 'iva19' ? 19 : 0;
      const incRate = taxPreset === 'inc8' ? 8 : 0;
      await completeOnboardingFresh({
        name: name.trim() || 'Mi Restaurante',
        taxRate,
        incRate,
        tableCount,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo configurar tu restaurante.');
    } finally {
      setBusy(false);
    }
  };

  const handleDemoSubmit = async () => {
    if (busy) return;
    setErrorMsg('');
    setBusy(true);
    try {
      await completeOnboardingDemo();
    } finally {
      setBusy(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErrorMsg('');
    setBusy(true);
    try {
      await joinRestaurantWithInvite(joinRestId, joinCode);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo validar la invitación.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
    >
      <div className="w-full max-w-xl rounded-[28px] bg-[#FAF7F2] dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] shadow-2xl p-6 sm:p-7 space-y-5 my-auto">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#FFD768] flex items-center justify-center text-[#1C1917] font-bold text-lg shrink-0">
            C
          </div>
          <div>
            <h2
              id="onboarding-title"
              className="text-xl font-bold tracking-tight text-[#1C1917] dark:text-[#F4EFE6]"
            >
              ¿Cómo quieres empezar en Comandero?
            </h2>
            <p className="text-xs sm:text-sm text-[#625B53] dark:text-[#A8A095] mt-0.5">
              Elige si prefieres arrancar con tu propio negocio limpio, probar con ejemplos o unirte a un equipo.
            </p>
          </div>
        </div>

        {canDismissOnboarding && <button type="button" disabled={busy} onClick={dismissOnboarding} className="w-full rounded-xl border px-3 py-2 text-xs font-semibold">Cerrar guía y continuar</button>}
        {errorMsg && (
          <div
            role="alert"
            aria-live="polite"
            className="rounded-xl bg-[#FDECEC] border border-[#FCA5A5] text-[#991B1B] px-3.5 py-2.5 text-xs font-medium"
          >
            {errorMsg}
          </div>
        )}

        {mode === 'choose' && (
          <div className="space-y-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => setMode('fresh')}
              className="w-full text-left rounded-2xl bg-white dark:bg-[#26221E] border-2 border-[#FFD768] hover:bg-[#FFFBEB] dark:hover:bg-[#2E281C] p-4 flex items-start gap-3.5 transition-colors"
            >
              <div className="w-10 h-10 rounded-xl bg-[#FFD768] text-[#1C1917] flex items-center justify-center shrink-0">
                <Store className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-sm text-[#1C1917] dark:text-[#F4EFE6]">
                  Crear mi restaurante desde cero
                </div>
                <p className="text-xs text-[#625B53] dark:text-[#A8A095] mt-0.5">
                  Inicia con tu nombre comercial, mesas básicas configurables y una carta vacía lista para tus propios platos.
                </p>
              </div>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={handleDemoSubmit}
              className="w-full text-left rounded-2xl bg-white dark:bg-[#26221E] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#D9A73E] p-4 flex items-start gap-3.5 transition-colors"
            >
              <div className="w-10 h-10 rounded-xl bg-[#DCEAD8] dark:bg-emerald-950/60 text-[#2E5938] dark:text-emerald-300 flex items-center justify-center shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-sm text-[#1C1917] dark:text-[#F4EFE6]">
                  Explorar con datos de demostración
                </div>
                <p className="text-xs text-[#625B53] dark:text-[#A8A095] mt-0.5">
                  Carga platos colombianos y mesas de ejemplo en Salón y Terraza para probar todo al instante.
                </p>
              </div>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => setMode('join')}
              className="w-full text-left rounded-2xl bg-white dark:bg-[#26221E] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#D9A73E] p-4 flex items-start gap-3.5 transition-colors"
            >
              <div className="w-10 h-10 rounded-xl bg-[#E7DEFA] dark:bg-[#2B233D] text-[#312847] dark:text-purple-200 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-sm text-[#1C1917] dark:text-[#F4EFE6]">
                  Unirme a un restaurante existente
                </div>
                <p className="text-xs text-[#625B53] dark:text-[#A8A095] mt-0.5">
                  Ingresa el código que te compartió el administrador de tu equipo.
                </p>
              </div>
            </button>

            {onOpenPlatformAdmin && (
              <button
                type="button"
                disabled={busy}
                onClick={onOpenPlatformAdmin}
                className="w-full text-left rounded-2xl bg-[#1C1917] text-white dark:bg-[#FFD768] dark:text-[#1C1917] p-4 flex items-start gap-3.5 transition-colors"
              >
                <div className="w-10 h-10 rounded-xl bg-white/15 dark:bg-black/10 flex items-center justify-center shrink-0">
                  <Shield className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-sm">Abrir Consola de Plataforma</div>
                  <p className="text-xs opacity-80 mt-0.5">
                    Ir directamente a /platform-admin para gestionar licencias, códigos y tarifas.
                  </p>
                </div>
              </button>
            )}
          </div>
        )}

        {mode === 'fresh' && (
          <form onSubmit={handleFreshSubmit} className="space-y-4 text-xs">
            <div>
              <label htmlFor="onb-name" className="font-semibold block mb-1.5 text-[#1C1917] dark:text-[#F4EFE6]">
                Nombre de tu restaurante o cafetería
              </label>
              <input
                id="onb-name"
                type="text"
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej: Café La Esquina"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#161412] border border-[#E6E0D4] dark:border-[#35302A] text-sm"
              />
            </div>

            <div>
              <span className="font-semibold block mb-1.5 text-[#1C1917] dark:text-[#F4EFE6]">
                Impuesto principal
              </span>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'inc8', label: 'INC 8%' },
                  { id: 'iva19', label: 'IVA 19%' },
                  { id: 'exempt', label: 'Exento 0%' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTaxPreset(opt.id as 'inc8' | 'iva19' | 'exempt')}
                    className={`py-2.5 rounded-xl border font-semibold ${
                      taxPreset === opt.id
                        ? 'bg-[#FFD768] border-[#FFD768] text-[#1C1917]'
                        : 'bg-white dark:bg-[#26221E] border-[#E6E0D4] dark:border-[#35302A]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="onb-tables" className="font-semibold block mb-1.5 text-[#1C1917] dark:text-[#F4EFE6]">
                Mesas iniciales en el salón ({tableCount})
              </label>
              <input
                id="onb-tables"
                type="range"
                min={1}
                max={12}
                value={tableCount}
                onChange={(e) => setTableCount(Number(e.target.value))}
                className="w-full accent-[#FFD768]"
              />
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setMode('choose')}
                className="px-4 py-2.5 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#26221E] font-semibold"
              >
                Volver
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-sm font-bold disabled:opacity-45"
              >
                <UtensilsCrossed className="w-4 h-4" />
                <span>{busy ? 'Preparando...' : 'Empezar con mi restaurante'}</span>
              </button>
            </div>
          </form>
        )}

        {mode === 'join' && (
          <form onSubmit={handleJoinSubmit} className="space-y-3 text-xs">
            <div>
              <label htmlFor="onb-rest-id" className="font-semibold block mb-1">
                Código del restaurante
              </label>
              <input
                id="onb-rest-id"
                type="text"
                required
                value={joinRestId}
                onChange={(e) => setJoinRestId(e.target.value)}
                placeholder="Ej: rest_abc123"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#161412] border border-[#E6E0D4] dark:border-[#35302A] text-sm"
              />
            </div>
            <div>
              <label htmlFor="onb-inv-code" className="font-semibold block mb-1">
                Código de invitación
              </label>
              <input
                id="onb-inv-code"
                type="text"
                required
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="Ej: INV_XYZ123"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#161412] border border-[#E6E0D4] dark:border-[#35302A] text-sm"
              />
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setMode('choose')}
                className="px-4 py-2.5 rounded-xl border border-[#E6E0D4] dark:border-[#35302A] bg-white dark:bg-[#26221E] font-semibold"
              >
                Volver
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#1C1917] text-white text-sm font-bold disabled:opacity-45"
              >
                <Check className="w-4 h-4" />
                <span>{busy ? 'Conectando...' : 'Unirme al equipo'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
