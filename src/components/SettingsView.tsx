import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Cloud,
  Copy,
  Download,
  Heart,
  Info,
  KeyRound,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  Share2,
  ShieldCheck,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { PrintFormat, RestaurantInvitation, UserRole } from '../types/models';
import { formatCOP, generateLocalId } from '../utils/currency';
import { AdBanner } from './AdBanner';
import { KpiHeaderRow } from './KpiHeaderRow';
import type { NavTab } from './Layout';
import { NequiQrCard, type NequiConfigState } from './NequiQrCard';

async function compressLogoToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 180;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('No se pudo comprimir el logotipo'));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Archivo de imagen inválido'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Error leyendo archivo'));
    reader.readAsDataURL(file);
  });
}

export const SettingsView: React.FC<{
  onNavigate?: (tab: NavTab) => void;
  onOpenConflicts?: () => void;
}> = ({ onNavigate, onOpenConflicts }) => {
  const {
    restaurant,
    role,
    userName,
    theme,
    isOnline,
    isCloudLinked,
    firebaseUser,
    outbox,
    members,
    setTheme,
    setLocalRole,
    setLocalUserName,
    updateRestaurantConfig,
    signOutCloud,
    createAndMigrateCloudRestaurant,
    joinRestaurantWithInvite,
    createInvite,
    loadMembers,
    updateMemberRole,
    syncNow,
    exportBackup,
    importBackup,
  } = useComandero();

  // Restaurant form state
  const [name, setName] = useState(restaurant.name);
  const [nit, setNit] = useState(restaurant.nit || '');
  const [address, setAddress] = useState(restaurant.address || '');
  const [phone, setPhone] = useState(restaurant.phone || '');
  const [taxRate, setTaxRate] = useState(String(restaurant.taxRate));
  const [incRate, setIncRate] = useState(String(restaurant.incRate));
  const [tipRate, setTipRate] = useState(String(restaurant.suggestedTipRate));
  const [printFormat, setPrintFormat] = useState<PrintFormat>(restaurant.printFormat);
  const [newMethodName, setNewMethodName] = useState('');

  // Join restaurant state
  const [joinRestId, setJoinRestId] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('mesero');
  const [createdInvite, setCreatedInvite] = useState<RestaurantInvitation | null>(null);

  // Backup import state
  const [pendingImportJson, setPendingImportJson] = useState<string | null>(null);
  const [backupFeedback, setBackupFeedback] = useState('');
  const [signOutWarning, setSignOutWarning] = useState(false);
  const [showCostDocs, setShowCostDocs] = useState(false);
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [supportStep, setSupportStep] = useState<'menu' | 'donate'>('menu');
  const [supportAmountInput, setSupportAmountInput] = useState('5000');
  const [supportNote, setSupportNote] = useState('');
  const [supportMessageSent, setSupportMessageSent] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);

  // Nequi QR & Llave config + 30.000 COP Remove Ads state
  const [nequiConfig, setNequiConfig] = useState<NequiConfigState | null>(null);
  const [nequiLoading, setNequiLoading] = useState(false);
  const [removeAdsModalOpen, setRemoveAdsModalOpen] = useState(false);
  const [activationCode, setActivationCode] = useState('');
  const [nequiRefInput, setNequiRefInput] = useState('');
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [copiedRestId, setCopiedRestId] = useState(false);

  useEffect(() => {
    setName(restaurant.name);
    setNit(restaurant.nit || '');
    setAddress(restaurant.address || '');
    setPhone(restaurant.phone || '');
    setTaxRate(String(restaurant.taxRate));
    setIncRate(String(restaurant.incRate));
    setTipRate(String(restaurant.suggestedTipRate));
    setPrintFormat(restaurant.printFormat);
  }, [restaurant]);

  useEffect(() => {
    if (isCloudLinked && role === 'admin' && isOnline) {
      loadMembers().catch(() => {});
    }
  }, [isCloudLinked, role, isOnline]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateRestaurantConfig({
      name: name.trim() || 'Mi Restaurante',
      nit: nit.trim(),
      address: address.trim(),
      phone: phone.trim(),
      taxRate: Math.max(0, Math.min(100, Number(taxRate || 0))),
      incRate: Math.max(0, Math.min(100, Number(incRate || 0))),
      suggestedTipRate: Math.max(0, Math.min(100, Number(tipRate || 0))),
      printFormat,
    });
    setBackupFeedback('Configuración del restaurante guardada.');
  };

  const handleExportJson = async () => {
    const json = await exportBackup();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `respaldo_comandero_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleConfirmImport = async () => {
    if (!pendingImportJson) return;
    try {
      const summary = await importBackup(pendingImportJson);
      setBackupFeedback(
        `Respaldo restaurado: ${summary.tables} mesas, ${summary.products} productos, ${summary.orders} pedidos nuevos y ${summary.cashSessions} turnos de caja.`
      );
      setPendingImportJson(null);
    } catch (err) {
      setBackupFeedback(err instanceof Error ? err.message : 'Error restaurando respaldo');
      setPendingImportJson(null);
    }
  };

  const adsRemoved = restaurant.plan === 'premium';
  const canManageRemoveAds = !isCloudLinked || role === 'admin';
  const supportAmountNum = Math.round(Number(supportAmountInput) || 0);
  const isSupportAmountValid = supportAmountNum >= 5000;

  const loadNequiConfig = async () => {
    setNequiLoading(true);
    try {
      const res = await fetch('/api/payments/nequi-config');
      if (!res.ok) return;
      const data = (await res.json()) as NequiConfigState;
      setNequiConfig(data);
    } catch {
      // Offline fallback: keep existing state or null placeholder
    } finally {
      setNequiLoading(false);
    }
  };

  const openRemoveAdsModal = () => {
    setPaymentError('');
    setActivationCode('');
    setNequiRefInput('');
    setRemoveAdsModalOpen(true);
    loadNequiConfig();
  };

  const openSupportModal = () => {
    setSupportStep('menu');
    setSupportAmountInput('5000');
    setSupportNote('');
    setSupportMessageSent(false);
    setSupportModalOpen(true);
    loadNequiConfig();
  };

  const handleActivateWithCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = activationCode.trim();
    if (!cleanCode) return;
    setPaymentError('');
    setVerifyLoading(true);
    try {
      const res = await fetch('/api/payments/remove-ads/verify-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurantId: restaurant.id,
          code: cleanCode,
          nequiReference: nequiRefInput.trim(),
        }),
      });
      const data = (await res.json()) as {
        verified?: boolean;
        entitlementToken?: string;
        error?: string;
      };
      if (!res.ok || !data.verified || !data.entitlementToken) {
        setPaymentError(data.error || 'No se pudo validar el código de activación.');
        return;
      }
      try {
        window.localStorage.setItem(
          `comandero_ads_entitlement_${restaurant.id}`,
          data.entitlementToken
        );
      } catch {
        // Ignore storage quota issues
      }
      await updateRestaurantConfig({ plan: 'premium' });
      setRemoveAdsModalOpen(false);
      setBackupFeedback(
        'Pago único de $30.000 COP activado. Los anuncios fueron eliminados permanentemente.'
      );
    } catch {
      setPaymentError('No se pudo conectar con el servidor para validar el código.');
    } finally {
      setVerifyLoading(false);
    }
  };

  const handleShareComandero = async () => {
    const shareText =
      'Te recomiendo Comandero, una app gratuita y offline para gestionar mesas, cocina, caja y pedidos en restaurantes.';
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Comandero',
          text: shareText,
          url: window.location.origin,
        });
        return;
      }
    } catch {
      // Fall back to clipboard copy
    }
    try {
      await navigator.clipboard?.writeText(`${shareText} ${window.location.origin}`);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2500);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="space-y-6">
      <KpiHeaderRow
        title="Ajustes y nube"
        subtitle="Personaliza tu restaurante, roles, sincronización y respaldos."
        onNavigate={onNavigate}
        onOpenConflicts={onOpenConflicts}
        showKpis={false}
      />

      {backupFeedback && (
        <div className="rounded-xl bg-[#EBF7EE] dark:bg-emerald-950/40 border border-[#CDE9D4] text-[#166534] dark:text-emerald-300 px-4 py-3 text-xs font-medium">
          {backupFeedback}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Restaurant Profile & Taxes (Admin) */}
        <form
          onSubmit={handleSaveGeneral}
          className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4"
        >
          <h2 className="text-base font-bold">Datos del establecimiento</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="sm:col-span-2">
              <label className="font-semibold block mb-1">Nombre comercial</label>
              <input
                type="text"
                required
                disabled={role !== 'admin'}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] disabled:opacity-60"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">NIT (opcional)</label>
              <input
                type="text"
                disabled={role !== 'admin'}
                value={nit}
                onChange={(e) => setNit(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] disabled:opacity-60"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Teléfono</label>
              <input
                type="text"
                disabled={role !== 'admin'}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] disabled:opacity-60"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="font-semibold block mb-1">Dirección</label>
              <input
                type="text"
                disabled={role !== 'admin'}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] disabled:opacity-60"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">IVA (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                step={0.5}
                disabled={role !== 'admin'}
                value={taxRate}
                onChange={(e) => setTaxRate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] tabular-nums"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Impoconsumo INC (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                step={0.5}
                disabled={role !== 'admin'}
                value={incRate}
                onChange={(e) => setIncRate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] tabular-nums"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Propina sugerida (%)</label>
              <input
                type="number"
                min={0}
                max={30}
                disabled={role !== 'admin'}
                value={tipRate}
                onChange={(e) => setTipRate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] tabular-nums"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Formato impresión</label>
              <select
                disabled={role !== 'admin'}
                value={printFormat}
                onChange={(e) => setPrintFormat(e.target.value as PrintFormat)}
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              >
                <option value="58mm">Tirilla 58 mm</option>
                <option value="80mm">Tirilla 80 mm</option>
                <option value="letter">Tamaño Carta</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="font-semibold block mb-1">
                Logotipo local (optimizado en dispositivo)
              </label>
              <input
                type="file"
                accept="image/*"
                disabled={role !== 'admin'}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const dataUrl = await compressLogoToDataUrl(file);
                  await updateRestaurantConfig({ logoDataUrl: dataUrl });
                }}
                className="text-xs w-full max-w-full min-w-0 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:bg-[#EFEAE0] file:text-xs file:font-semibold"
              />
            </div>
          </div>

          {role === 'admin' && (
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] text-sm font-semibold"
            >
              Guardar configuración
            </button>
          )}
        </form>

        {/* 2. Appearance, Ads & Creator Support */}
        <div className="space-y-6">
          <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
            <h2 className="text-base font-bold">Preferencias y apoyo</h2>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium">Tema visual</span>
              <div className="inline-flex p-1 rounded-xl bg-[#F3EDE2] dark:bg-[#292521] shrink-0">
                <button
                  onClick={() => setTheme('light')}
                  className={`px-3 py-1 rounded-lg font-semibold ${
                    theme === 'light' ? 'bg-white dark:bg-[#201D1A] shadow-xs' : 'text-[#6E675F]'
                  }`}
                >
                  Claro crema
                </button>
                <button
                  onClick={() => setTheme('dark')}
                  className={`px-3 py-1 rounded-lg font-semibold ${
                    theme === 'dark' ? 'bg-[#201D1A] text-white shadow-xs' : 'text-[#6E675F]'
                  }`}
                >
                  Oscuro
                </button>
              </div>
            </div>

            <div className="pt-2 border-t border-[#EFE9DF] dark:border-[#35302A] space-y-3 text-xs">
              <div>
                <div className="font-semibold text-[#1C1917] dark:text-[#F4EFE6]">
                  Aplicación gratuita con opción sin anuncios
                </div>
                <div className="text-[11px] text-[#6E675F] dark:text-[#A8A095] mt-0.5">
                  Usa todas las funciones sin pagos obligatorios. Para quitar los anuncios para siempre se realiza un pago único de $30.000 COP.
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {adsRemoved ? (
                  <div className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EBF7EE] dark:bg-emerald-950/40 border border-[#B7E1C4] dark:border-emerald-900 text-xs font-semibold text-[#166534] dark:text-emerald-300 shrink-0">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Sin anuncios activo · Pago único $30.000 COP</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!canManageRemoveAds}
                    onClick={openRemoveAdsModal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F6F3EC] dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#1C1917] disabled:opacity-50 text-xs font-semibold text-[#1C1917] dark:text-[#F4EFE6] shrink-0"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Eliminar anuncios · $30.000 COP</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={openSupportModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-xs font-semibold shrink-0"
                >
                  <Heart className="w-3.5 h-3.5" />
                  <span>Apoyar al creador</span>
                </button>
              </div>

              {!adsRemoved && !canManageRemoveAds && (
                <p className="text-[11px] text-[#78716C] dark:text-[#A8A095]">
                  Solo un Administrador del restaurante puede activar la licencia sin anuncios en modo nube.
                </p>
              )}
            </div>

            {!isCloudLinked && (
              <div className="pt-2 border-t border-[#EFE9DF] dark:border-[#35302A] space-y-2.5 text-xs">
                <div className="font-semibold">Perfil en modo local (sin cuenta nube)</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={userName}
                    onChange={(e) => setLocalUserName(e.target.value)}
                    placeholder="Tu nombre"
                    className="min-w-0 w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                  />
                  <select
                    value={role}
                    onChange={(e) => setLocalRole(e.target.value as UserRole)}
                    className="min-w-0 w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                  >
                    <option value="admin">Rol: Administrador</option>
                    <option value="mesero">Rol: Mesero</option>
                    <option value="cocina">Rol: Cocina</option>
                    <option value="cajero">Rol: Cajero</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* Payment Methods */}
          {role === 'admin' && (
            <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-3">
              <h3 className="text-sm font-bold">Métodos de pago habilitados</h3>
              <div className="flex flex-wrap gap-2">
                {restaurant.paymentMethods.map((m) => (
                  <button
                    key={m.id}
                    onClick={() =>
                      updateRestaurantConfig({
                        paymentMethods: restaurant.paymentMethods.map((x) =>
                          x.id === m.id ? { ...x, enabled: !x.enabled } : x
                        ),
                      })
                    }
                    className={`px-3 py-1.5 rounded-xl border text-xs font-medium ${
                      m.enabled
                        ? 'bg-[#EBF7EE] border-[#86EFAC] text-[#166534]'
                        : 'bg-[#FAF7F2] border-[#E7DFD1] text-[#8C847B] line-through'
                    }`}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newMethodName}
                  onChange={(e) => setNewMethodName(e.target.value)}
                  placeholder="Agregar otro medio (ej: RappiPay)"
                  className="min-w-0 flex-1 px-3 py-1.5 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const clean = newMethodName.trim().slice(0, 30);
                    if (!clean) return;
                    await updateRestaurantConfig({
                      paymentMethods: [
                        ...restaurant.paymentMethods,
                        { id: generateLocalId('pm'), name: clean, enabled: true, isCash: false },
                      ],
                    });
                    setNewMethodName('');
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#1E1B18] text-white text-xs font-medium shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Agregar</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 3. Cloud Sync, Multi-Tenant & Team Invitations */}
      <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#FDF6E7] dark:bg-[#2B2518] flex items-center justify-center text-[#B78103]">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">Sincronización en la nube (Firebase)</h2>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                Opcional: conecta varios dispositivos (meseros, cocina y caja) manteniendo el modo offline.
              </p>
            </div>
          </div>
          <button
            onClick={() => setShowCostDocs(!showCostDocs)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] text-xs font-medium"
          >
            <Info className="w-3.5 h-3.5 text-[#D99B16]" />
            <span>{showCostDocs ? 'Ocultar guía de consumo' : 'Consumo y optimización Firestore'}</span>
          </button>
        </div>

        {showCostDocs && (
          <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] p-4 text-xs space-y-2 text-[#575049] dark:text-[#BFB7AC]">
            <div className="font-bold text-[#1E1B18] dark:text-[#F4EFE6]">
              Estrategia de optimización extrema en Firestore
            </div>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>Lecturas al iniciar:</strong> 1 documento de restaurante + mesas + catálogo de productos + <strong>únicamente pedidos activos</strong> (abiertos/cocina) + caja abierta. El historial pagado no se descarga al arrancar.
              </li>
              <li>
                <strong>Cero lecturas por navegación:</strong> cambiar entre Inicio, Mesas, Cocina o Reportes consulta exclusivamente IndexedDB local.
              </li>
              <li>
                <strong>Edición de plano por lotes:</strong> arrastrar, rotar o redimensionar mesas no escribe en Firestore; se sincroniza una sola vez al pulsar Guardar distribución.
              </li>
              <li>
                <strong>Sin Base64 ni PDFs en nube:</strong> logotipos/fotos se comprimen localmente y las tirillas PDF se generan en el navegador.
              </li>
              <li>
                <strong>Estimación orientativa:</strong> un restaurante moderado (~60 pedidos/día, 4 dispositivos) consume aprox. 300–600 escrituras y 600–1.500 lecturas diarias, procurando mantenerse dentro de cuotas gratuitas según su nivel de actividad (sujeto a límites vigentes de Firebase).
              </li>
            </ul>
          </div>
        )}

        {firebaseUser && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] p-3.5 border border-[#E7DFD1] dark:border-[#35302A]">
              <div className="text-xs">
                <div className="font-semibold text-sm">{firebaseUser.displayName || firebaseUser.email}</div>
                <div className="text-[#6E675F] dark:text-[#A8A095]">
                  {firebaseUser.email} ·{' '}
                  {firebaseUser.emailVerified ? 'Correo verificado' : 'Pendiente verificación de correo'}
                </div>
                {isCloudLinked && (
                  <div className="text-[11px] font-mono mt-0.5 text-[#9A6B06]">
                    ID Restaurante: {restaurant.id}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isCloudLinked && (
                  <button
                    onClick={syncNow}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-xs font-medium"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Sincronizar ahora</span>
                  </button>
                )}
                <button
                  onClick={() => {
                    if (outbox.length > 0) setSignOutWarning(true);
                    else signOutCloud();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FDECEC] text-[#991B1B] text-xs font-semibold"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Cerrar sesión</span>
                </button>
              </div>
            </div>

            {!isCloudLinked && firebaseUser.emailVerified && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-3">
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#D99B16]" />
                    <span>Crear restaurante y migrar datos locales</span>
                  </div>
                  <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                    Sube tu plano de mesas, menú actual y pedidos locales a tu cuenta en la nube como Administrador.
                  </p>
                  <button
                    onClick={() => createAndMigrateCloudRestaurant()}
                    className="w-full py-2.5 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] text-xs font-semibold"
                  >
                    Crear y migrar "{restaurant.name}"
                  </button>
                </div>

                <div className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-3">
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-[#D99B16]" />
                    <span>Unirme a un restaurante existente</span>
                  </div>
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={joinRestId}
                      onChange={(e) => setJoinRestId(e.target.value)}
                      placeholder="ID del Restaurante (ej: rest_abc123)"
                      className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
                    />
                    <input
                      type="text"
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value)}
                      placeholder="Código de invitación (ej: INV_XYZ123)"
                      className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
                    />
                    <button
                      onClick={async () => {
                        setJoinError('');
                        try {
                          await joinRestaurantWithInvite(joinRestId, joinCode);
                        } catch (err) {
                          setJoinError(err instanceof Error ? err.message : 'Error al unirse');
                        }
                      }}
                      className="w-full py-2.5 rounded-xl bg-[#1E1B18] text-white text-xs font-semibold"
                    >
                      Vincular dispositivo
                    </button>
                    {joinError && <p className="text-xs text-rose-700">{joinError}</p>}
                  </div>
                </div>
              </div>
            )}

            {/* Team Invitations & Role Management (Admin) */}
            {isCloudLinked && role === 'admin' && (
              <div className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <Users className="w-4 h-4 text-[#D99B16]" />
                    <span>Equipo e invitaciones</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as UserRole)}
                      className="px-2.5 py-1.5 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
                    >
                      <option value="mesero">Mesero</option>
                      <option value="cocina">Cocina</option>
                      <option value="cajero">Cajero</option>
                      <option value="admin">Administrador</option>
                    </select>
                    <button
                      onClick={async () => {
                        const inv = await createInvite(inviteRole);
                        setCreatedInvite(inv);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F5B82E] text-[#1E1B18] text-xs font-semibold shrink-0"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Generar invitación</span>
                    </button>
                  </div>
                </div>

                {createdInvite && (
                  <div className="rounded-xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="break-all">
                      Invitación para <strong>{createdInvite.role}</strong> · ID Restaurante:{' '}
                      <code className="font-mono font-bold">{restaurant.id}</code> · Código:{' '}
                      <code className="font-mono font-bold">{createdInvite.code}</code>
                    </div>
                    <button
                      onClick={() =>
                        navigator.clipboard?.writeText(
                          `Restaurante: ${restaurant.id}\nCódigo: ${createdInvite.code}`
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white text-[#1E1B18] font-medium shrink-0 self-start sm:self-auto"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copiar datos</span>
                    </button>
                  </div>
                )}

                {members.length > 0 && (
                  <div className="divide-y divide-[#F1ECE2] dark:divide-[#2F2A25] text-xs">
                    {members.map((m) => (
                      <div key={m.uid} className="py-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{m.displayName}</div>
                          <div className="text-[11px] text-[#6E675F]">
                            Estado: {m.status === 'active' ? 'Activo' : 'Revocado'}
                          </div>
                        </div>
                        {m.uid !== firebaseUser.uid && (
                          <div className="flex items-center gap-2">
                            <select
                              value={m.role}
                              onChange={(e) =>
                                updateMemberRole(m.uid, e.target.value as UserRole, m.status)
                              }
                              className="px-2 py-1 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                            >
                              <option value="mesero">Mesero</option>
                              <option value="cocina">Cocina</option>
                              <option value="cajero">Cajero</option>
                              <option value="admin">Administrador</option>
                            </select>
                            <button
                              onClick={() =>
                                updateMemberRole(
                                  m.uid,
                                  m.role,
                                  m.status === 'active' ? 'revoked' : 'active'
                                )
                              }
                              className="px-2.5 py-1 rounded-lg bg-[#FDECEC] text-[#991B1B] font-medium"
                            >
                              {m.status === 'active' ? 'Revocar' : 'Reactivar'}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 4. Backups & Local Data Safety */}
      <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold">Copias de seguridad (JSON)</h2>
          <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
            Exporta o restaura tu base local con validación de estructura y protección contra duplicados.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleExportJson}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E7DFD1] dark:border-[#35302A] text-xs font-semibold"
          >
            <Download className="w-4 h-4" />
            <span>Exportar respaldo JSON</span>
          </button>

          <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1E1B18] text-white text-xs font-semibold cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>Importar respaldo</span>
            <input
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => setPendingImportJson(String(reader.result || ''));
                reader.readAsText(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </div>

      {/* Discrete Ad Slot */}
      <AdBanner slotIndex={0} />

      {/* Import Backup Confirmation Modal */}
      {pendingImportJson && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 shadow-xl space-y-4">
            <div className="flex items-center gap-2 text-[#92400E]">
              <AlertTriangle className="w-5 h-5" />
              <h3 className="font-bold text-base text-[#1E1B18] dark:text-[#F4EFE6]">
                Confirmar restauración
              </h3>
            </div>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
              Se actualizará la configuración, mesas y catálogo local. Los pedidos y cierres ya existentes no se duplicarán.
            </p>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setPendingImportJson(null)}
                className="px-4 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmImport}
                className="px-4 py-2 rounded-xl bg-[#F5B82E] text-[#1E1B18] text-xs font-semibold"
              >
                Restaurar respaldo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pending Sync Sign-out Warning Modal */}
      {signOutWarning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 shadow-xl space-y-4">
            <div className="flex items-center gap-2 text-[#991B1B]">
              <AlertTriangle className="w-5 h-5" />
              <h3 className="font-bold text-base">Operaciones pendientes</h3>
            </div>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
              Tienes <strong>{outbox.length}</strong> cambios pendientes de sincronizar con la nube. Si cierras sesión ahora se descartará la cola pendiente.
            </p>
            <div className="flex flex-wrap gap-2 justify-end">
              <button
                onClick={() => setSignOutWarning(false)}
                className="px-4 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] text-xs font-medium"
              >
                Volver y sincronizar
              </button>
              <button
                onClick={async () => {
                  setSignOutWarning(false);
                  await signOutCloud();
                }}
                className="px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-semibold"
              >
                Cerrar sesión igual
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Voluntary Support Modal */}
      {supportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                {supportStep === 'donate' ? (
                  <button
                    type="button"
                    onClick={() => setSupportStep('menu')}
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
                    {supportStep === 'donate' ? 'Enviar agradecimiento' : 'Apoyar al creador'}
                  </h3>
                  <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                    {supportStep === 'donate'
                      ? 'Aporte económico voluntario desde $5.000 COP.'
                      : 'Comandero es 100% gratis, sin pagos obligatorios.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSupportModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {supportStep === 'menu' ? (
              <>
                <p className="text-xs text-[#575049] dark:text-[#BFB7AC] leading-relaxed">
                  Puedes usar Comandero de forma ilimitada y sin costo en tu negocio. Si te resulta útil y quieres contribuir de manera voluntaria a que siga creciendo, puedes hacerlo así:
                </p>

                <div className="space-y-2.5 text-xs">
                  <button
                    type="button"
                    onClick={handleShareComandero}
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
                    onClick={() => {
                      setSupportMessageSent(false);
                      setSupportStep('donate');
                    }}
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
                  onClick={() => setSupportModalOpen(false)}
                  className="w-full py-2.5 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-xs font-semibold"
                >
                  Cerrar
                </button>
              </>
            ) : supportMessageSent ? (
              <div className="space-y-4 py-2 text-center">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-[#EBF7EE] text-[#166534] flex items-center justify-center">
                  <Check className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <div className="font-bold text-base text-[#1C1917] dark:text-[#F4EFE6]">
                    ¡Muchas gracias por tu aporte de {formatCOP(supportAmountNum)} COP!
                  </div>
                  <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                    Tu agradecimiento ayuda directamente a mantener y mejorar Comandero para restaurantes independientes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSupportModalOpen(false)}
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
                      const active = supportAmountNum === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setSupportAmountInput(String(preset))}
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
                        value={supportAmountInput}
                        onChange={(e) => setSupportAmountInput(e.target.value)}
                        placeholder="5000"
                        className="w-full pl-7 pr-14 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs font-bold tabular-nums"
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-[#78716C]">
                        COP
                      </span>
                    </div>
                  </div>

                  {!isSupportAmountValid && (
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
                    value={supportNote}
                    onChange={(e) => setSupportNote(e.target.value)}
                    placeholder="Ej: ¡Excelente app para nuestro restaurante!"
                    className="w-full min-w-0 px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
                  />
                </div>

                <NequiQrCard
                  config={nequiConfig}
                  loading={nequiLoading}
                  amountCop={Math.max(5000, supportAmountNum)}
                  conceptLabel="Aporte voluntario al creador"
                />

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setSupportStep('menu')}
                    className="flex-1 py-2.5 rounded-xl bg-[#F3EDE2] dark:bg-[#292521] text-[#1C1917] dark:text-[#F4EFE6] text-xs font-semibold"
                  >
                    Volver
                  </button>
                  <button
                    type="button"
                    disabled={!isSupportAmountValid}
                    onClick={() => setSupportMessageSent(true)}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] disabled:opacity-40 text-[#1C1917] text-xs font-bold"
                  >
                    Ya envié mi aporte
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* One-Time 30.000 COP Remove Ads via Nequi QR Modal */}
      {removeAdsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-[24px] bg-white dark:bg-[#201D1A] border border-[#EBE6DC] dark:border-[#35302A] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-[#FFD768] flex items-center justify-center text-[#1C1917] shrink-0">
                  <QrCode className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base">Eliminar anuncios</h3>
                  <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                    Pago único de $30.000 COP por llave Nequi
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRemoveAdsModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[#F3EDE2] dark:hover:bg-[#2D2924] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <NequiQrCard
              config={nequiConfig}
              loading={nequiLoading}
              amountCop={30000}
              conceptLabel="Pago único sin anuncios"
            />

            <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E6E0D4] dark:border-[#35302A] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase text-[#78716C] dark:text-[#A8A095]">
                  ID de tu restaurante (para tu comprobante)
                </div>
                <div className="font-mono font-bold text-[#1C1917] dark:text-[#F4EFE6] truncate">
                  {restaurant.id}
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard?.writeText(restaurant.id);
                    setCopiedRestId(true);
                    window.setTimeout(() => setCopiedRestId(false), 2000);
                  } catch {
                    // Ignore clipboard errors
                  }
                }}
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
              onSubmit={handleActivateWithCode}
              className="pt-2 border-t border-[#EFE9DF] dark:border-[#35302A] space-y-2.5 text-xs"
            >
              <div className="font-semibold text-[#1C1917] dark:text-[#F4EFE6]">
                Activar licencia sin anuncios
              </div>
              <p className="text-[11px] text-[#78716C] dark:text-[#A8A095] leading-relaxed">
                Después de transferir los $30.000 COP al QR o llave Nequi, ingresa el código de activación recibido para desbloquear tu restaurante.
              </p>

              <input
                type="text"
                value={nequiRefInput}
                onChange={(e) => setNequiRefInput(e.target.value)}
                placeholder="Referencia / comprobante Nequi (opcional)"
                className="w-full min-w-0 px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
              />

              <div className="flex gap-2">
                <input
                  type="text"
                  value={activationCode}
                  onChange={(e) => setActivationCode(e.target.value)}
                  placeholder="Código de activación"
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
              onClick={() => setRemoveAdsModalOpen(false)}
              className="w-full py-2.5 rounded-xl bg-[#F3EDE2] dark:bg-[#292521] text-[#1C1917] dark:text-[#F4EFE6] text-xs font-semibold"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
