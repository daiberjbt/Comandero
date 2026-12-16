import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChefHat, Copy, LockKeyhole, WifiOff } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import { resolveCycleAmountCop } from '../config/pricingConfig';
import type { LicenseCycle } from '../types/models';
import { NequiQrCard, type NequiConfigState } from './NequiQrCard';

type PlanTier = 'basic' | 'local_ad_free' | 'pro';
const money = (value: number) => new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(value);

export const PlanAccessGate: React.FC<{ isOwner: boolean }> = ({ isOwner }) => {
  const { commercialConfig, isOnline, redeemLicenseCode, transferAccountSession, signOutCloud, restaurant, firebaseUser } = useComandero();
  const [code, setCode] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [selectedTier, setSelectedTier] = useState<PlanTier>('basic');
  const [selectedCycle, setSelectedCycle] = useState<LicenseCycle>('monthly');
  const [nequiConfig, setNequiConfig] = useState<NequiConfigState | null>(null);
  const [nequiLoading, setNequiLoading] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  useEffect(() => {
    if (!isOwner || !isOnline) return;
    let active = true;
    setNequiLoading(true);
    fetch('/api/payments/nequi-config', { cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('No se pudo cargar la información de pago.');
        return await response.json() as NequiConfigState;
      })
      .then(config => { if (active) setNequiConfig(config); })
      .catch(() => { if (active) setNequiConfig(null); })
      .finally(() => { if (active) setNequiLoading(false); });
    return () => { active = false; };
  }, [isOwner, isOnline]);

  const billingId = restaurant.id.startsWith('local_') && firebaseUser
    ? `acct_${firebaseUser.uid}`
    : restaurant.id;
  const amountToPay = useMemo(
    () => resolveCycleAmountCop(selectedTier, selectedTier === 'local_ad_free' ? 'permanent' : selectedTier === 'basic' ? 'monthly' : selectedCycle, commercialConfig),
    [selectedTier, selectedCycle, commercialConfig]
  );
  const conceptLabel = selectedTier === 'basic'
    ? 'Plan Básico · mensual · 1 dispositivo'
    : selectedTier === 'local_ad_free'
      ? 'Plan Local Sin Anuncios · pago único'
      : `Plan Pro · ${selectedCycle === 'monthly' ? 'mensual' : selectedCycle === 'quarterly' ? 'trimestral' : selectedCycle === 'semiannual' ? 'semestral' : 'anual'} · hasta ${commercialConfig.proPlan.maxDevices} dispositivos`;

  const activate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isOnline || busy || !code.trim()) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await redeemLicenseCode(code.trim(), reference.trim());
      await transferAccountSession();
      setMessage('Licencia activada. Comandero está validando tu acceso.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No fue posible activar el plan. Verifica el código e inténtalo de nuevo.');
    } finally { setBusy(false); }
  };

  const copyBillingId = async () => {
    try {
      await navigator.clipboard.writeText(billingId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      setError('No se pudo copiar el identificador. Puedes seleccionarlo y copiarlo manualmente.');
    }
  };

  const basic = commercialConfig.basicPlan;
  const local = commercialConfig.localAdFreePlan;
  const pro = commercialConfig.proPlan;

  return <main className="min-h-screen bg-[#F6F2EA] dark:bg-[#161412] text-[#1C1917] dark:text-[#F4EFE6] flex items-center justify-center p-4">
    <section className="w-full max-w-xl rounded-3xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 sm:p-7 shadow-sm space-y-5">
      <div className="text-center space-y-2">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-[#FFD768] flex items-center justify-center"><ChefHat className="w-6 h-6"/></div>
        <h1 className="text-2xl font-bold">Activa tu plan de Comandero</h1>
        <p className="text-sm text-[#6E675F] dark:text-[#A8A095]">Para ingresar y administrar tu restaurante necesitas una licencia vigente.</p>
      </div>
      {!isOwner ? <div className="rounded-2xl bg-[#FAF7F2] dark:bg-[#292521] p-4 text-sm space-y-2">
        <LockKeyhole className="w-5 h-5 text-[#B78103]"/>
        <p className="font-semibold">La licencia debe ser activada por el propietario del restaurante.</p>
        <p className="text-[#6E675F] dark:text-[#A8A095]">Comunícate con el administrador principal para que renueve el plan y restablezca el acceso del equipo.</p>
      </div> : <>
        <div className="grid gap-2 sm:grid-cols-3">
          <button type="button" onClick={()=>setSelectedTier('basic')} className={`rounded-2xl border-2 p-3 text-left space-y-1 ${selectedTier==='basic'?'border-[#D9A928] bg-[#FFF9EA] dark:bg-[#30271B]':'border-[#E7DFD1] dark:border-[#35302A]'}`}>
            <p className="text-sm font-bold">Básico</p><p className="text-lg font-extrabold">$ {money(basic.monthlyPriceCop)}</p><p className="text-[11px] text-[#6E675F] dark:text-[#C8BDAA]">COP / mes · 1 dispositivo</p><p className="text-[11px]">Operación local y anuncios discretos.</p>
          </button>
          <button type="button" onClick={()=>setSelectedTier('local_ad_free')} className={`rounded-2xl border-2 p-3 text-left space-y-1 ${selectedTier==='local_ad_free'?'border-[#D9A928] bg-[#FFF9EA] dark:bg-[#30271B]':'border-[#E7DFD1] dark:border-[#35302A]'}`}>
            <p className="text-sm font-bold">Local sin anuncios</p><p className="text-lg font-extrabold">$ {money(local.priceCop)}</p><p className="text-[11px] text-[#6E675F] dark:text-[#C8BDAA]">COP · pago único</p><p className="text-[11px]">Uso local en 1 dispositivo.</p>
          </button>
          <button type="button" onClick={()=>setSelectedTier('pro')} className={`rounded-2xl border-2 p-3 text-left space-y-1 ${selectedTier==='pro'?'border-[#D9A928] bg-[#FFF9EA] dark:bg-[#30271B]':'border-[#E7DFD1] dark:border-[#35302A]'}`}>
            <p className="text-sm font-bold">Pro</p><p className="text-lg font-extrabold">$ {money(pro.monthlyPriceCop)}</p><p className="text-[11px] text-[#6E675F] dark:text-[#C8BDAA]">COP / mes · hasta 5 dispositivos</p><p className="text-[11px]">Sin anuncios, sincronización y funciones Pro.</p>
          </button>
        </div>
        {selectedTier==='pro' && <div className="grid grid-cols-4 gap-2">
          {([{id:'monthly',label:'1 mes'},{id:'quarterly',label:'3 meses'},{id:'semiannual',label:'6 meses'},{id:'annual',label:'12 meses'}] as const).map(c=><button key={c.id} type="button" onClick={()=>setSelectedCycle(c.id)} className={`rounded-lg border py-2 text-xs font-semibold ${selectedCycle===c.id?'bg-[#FFD768] border-[#D9A928]':'border-[#E7DFD1] dark:border-[#454039]'}`}>{c.label}</button>)}
        </div>}
        <NequiQrCard config={nequiConfig} loading={nequiLoading} amountCop={amountToPay} conceptLabel={conceptLabel}/>
        {nequiConfig && !nequiConfig.activationConfigured && <p className="text-xs text-amber-700 dark:text-amber-300">La activación de licencias no está completamente configurada. Contacta al soporte antes de realizar el pago.</p>}
        <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#292521] p-3 space-y-2 text-xs">
          <p className="font-semibold">Identificador de tu restaurante para reportar el pago</p>
          <div className="flex items-center justify-between gap-2"><code className="font-mono break-all">{billingId}</code><button type="button" onClick={()=>void copyBillingId()} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#454039] font-semibold shrink-0"><Copy className="w-3 h-3"/>{copiedId?'Copiado':'Copiar'}</button></div>
          <p className="text-[#6E675F] dark:text-[#A8A095]">Después de realizar el pago, envía el comprobante por el canal de soporte autorizado. Una vez verificado, recibirás un código único para activar el plan seleccionado.</p>
        </div>
        <form onSubmit={activate} className="space-y-3 border-t border-[#E7DFD1] dark:border-[#35302A] pt-4">
          <p className="text-sm font-bold">¿Ya tienes tu código de activación?</p>
          <label className="block text-xs font-semibold">Código de activación</label>
          <input value={code} onChange={e=>setCode(e.target.value.toUpperCase())} placeholder="CMD-XXXX-XXXX-XXXX" autoComplete="off" className="w-full rounded-xl border border-[#E7DFD1] dark:border-[#454039] bg-[#FAF7F2] dark:bg-[#161412] px-3 py-3 text-sm font-mono"/>
          <label className="block text-xs font-semibold">Referencia de pago (opcional)</label>
          <input value={reference} onChange={e=>setReference(e.target.value)} placeholder="Referencia o comprobante" maxLength={64} className="w-full rounded-xl border border-[#E7DFD1] dark:border-[#454039] bg-[#FAF7F2] dark:bg-[#161412] px-3 py-3 text-sm"/>
          {!isOnline && <p className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2"><WifiOff className="w-4 h-4"/>Conéctate a internet para validar y activar tu licencia.</p>}
          {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
          {message && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2"><CheckCircle2 className="w-4 h-4"/>{message}</p>}
          <button type="submit" disabled={!isOnline || busy || !code.trim()} className="w-full rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] disabled:opacity-50 py-3 font-bold text-sm">{busy ? 'Validando licencia…' : 'Activar mi plan'}</button>
        </form>
      </>}
      <button type="button" onClick={()=>void signOutCloud()} className="w-full rounded-xl border border-[#E7DFD1] dark:border-[#454039] py-2.5 text-xs font-semibold">Cerrar sesión</button>
    </section>
  </main>;
};
