import { QRMenuSection } from './settings/QRMenuSection';
import { LegalFooter } from './LegalFooter';
import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Check, AlertTriangle, BookOpen, ChevronDown, Download, Heart, HelpCircle, Plus, QrCode, Share2, ShieldAlert, ShieldCheck, Sparkles, Upload, WifiOff, X } from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type { PrintFormat, UserRole } from '../types/models';
import { formatCOP, formatDateTimeCO, generateLocalId, hasSimultaneousIvaAndInc } from '../utils/currency';
import { AdBanner } from './AdBanner';
import { KpiHeaderRow } from './KpiHeaderRow';
import type { NavTab } from './Layout';
import type { NequiConfigState } from './NequiQrCard';
import { CloudSyncSection } from './settings/CloudSyncSection';
const InteractiveHelp=lazy(()=>import('./settings/InteractiveHelp').then(m=>({default:m.InteractiveHelp})));
import {
  BackupConfirmModal,
  RemoveAdsModal,
  VoluntarySupportModal,
} from './settings/PaymentSupportModals';
import { friendlyError, purchaseOptions } from '../utils/userFeedback';
import { BrandIcon } from './BrandIcon';
import { SettingsIllustration } from './settings/SettingsIllustration';
import { SETTINGS_SECTIONS, type SettingsSectionId } from './settings/settingsSections';

const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);
import { encryptBackup, decryptBackup, isEncryptedBackup, MAX_BACKUP_FILE_BYTES } from '../utils/backupCrypto';
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

async function compressLogoToDataUrl(file: File): Promise<string> {
  if (!ALLOWED_IMAGE_MIME.has(file.type)) {
    throw new Error('Formato de logotipo no permitido. Usa PNG, JPG o WEBP.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('El logotipo supera el límite máximo de 5 MB.');
  }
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
  activeSection: 'all' | SettingsSectionId;
  onSectionChange: (section: 'all' | SettingsSectionId) => void;
}> = ({ onNavigate, onOpenConflicts, activeSection, onSectionChange: setActiveSection }) => {
  const {
    restaurant,
    orders,
    cashSessions,
    role,
    userName,
    theme,
    isOnline,
    isCloudLinked,
    hasCloudRestaurantRecord,
    firebaseUser,
    outbox,
    adFreeVerified,
    commercialConfig,
    entitlement,
    revocationNotice,
    dismissRevocationNotice,
    reopenOnboarding,
    setTheme,
    setLocalRole,
    setLocalUserName,
    updateRestaurantConfig,
    loadInvitations,
    loadMembers,
    loadDevices,
    verifyRemoveAdsCode,
    syncNow,
    exportBackup,
    importBackup,
  } = useComandero();


  const isOwner=role==='admin'&&!!firebaseUser&&(restaurant.id.startsWith('local_')||restaurant.ownerId===firebaseUser.uid);
  const [name, setName] = useState(restaurant.name);
  const [nit, setNit] = useState(restaurant.nit || '');
  const [address, setAddress] = useState(restaurant.address || '');
  const [phone, setPhone] = useState(restaurant.phone || '');
  const [taxRate, setTaxRate] = useState(String(restaurant.taxRate));
  const [incRate, setIncRate] = useState(String(restaurant.incRate));
  const [tipRate, setTipRate] = useState(String(restaurant.suggestedTipRate));
  const [printFormat, setPrintFormat] = useState<PrintFormat>(restaurant.printFormat);
  const [newMethodName, setNewMethodName] = useState('');

  const [pendingImportJson, setPendingImportJson] = useState<string | null>(null);
  const [encryptedImport,setEncryptedImport]=useState(false);
  const [importPassword,setImportPassword]=useState('');
  const [importError,setImportError]=useState('');
  const [backupPassword,setBackupPassword]=useState('');
  const [backupPasswordConfirm,setBackupPasswordConfirm]=useState('');
  const [exportingBackup,setExportingBackup]=useState(false);
  const [restoringBackup,setRestoringBackup]=useState(false);
  const [backupFeedback, setBackupFeedback] = useState('');

  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [supportStep, setSupportStep] = useState<'menu' | 'donate'>('menu');
  const [supportAmountInput, setSupportAmountInput] = useState('5000');
  const [supportNote, setSupportNote] = useState('');
  const [supportMessageSent, setSupportMessageSent] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [manualOpen,setManualOpen]=useState(false);
  const [manualVisited,setManualVisited]=useState(false);
  const [resourcesOpen,setResourcesOpen]=useState(false);

  const [nequiConfig, setNequiConfig] = useState<NequiConfigState | null>(null);
  const [nequiLoading, setNequiLoading] = useState(false);
  const [removeAdsModalOpen, setRemoveAdsModalOpen] = useState(false);
  const [licenseModalMode, setLicenseModalMode] = useState<'local_ad_free' | 'pro'>('pro');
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
    if (isCloudLinked && role==='admin' && isOnline) {
      loadMembers().catch(() => {});
      loadInvitations().catch(() => {});
      loadDevices().catch(() => {});
    }
  }, [isCloudLinked, role, isOnline]); // eslint-disable-line react-hooks/exhaustive-deps

  const showSection = (id: SettingsSectionId) => (id!=='plan_publicidad'||isOwner) && (!['dispositivos_equipo','copias_seguridad'].includes(id)||role==='admin') && (activeSection === 'all' || activeSection === id);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateRestaurantConfig({
      name: name.trim() || 'Mi Restaurante',
      nit: nit.trim(),
      address: address.trim(),
      phone: phone.trim(),
    });
    setBackupFeedback('Datos del establecimiento guardados.');
  };

  const handleSaveBilling = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateRestaurantConfig({
      taxRate: Math.max(0, Math.min(100, Number(taxRate || 0))),
      incRate: Math.max(0, Math.min(100, Number(incRate || 0))),
      suggestedTipRate: Math.max(0, Math.min(100, Number(tipRate || 0))),
      printFormat,
    });
    setBackupFeedback('Impuestos y formato de comprobante guardados.');
  };

  const handleExportBackup = async () => {
    if(role!=='admin'||exportingBackup)return;
    if(backupPassword.length<12||backupPassword.length>256||backupPassword!==backupPasswordConfirm){setBackupFeedback('Escribe y confirma una contraseña de 12 a 256 caracteres.');return;}
    setExportingBackup(true);
    let json:string;
    try{json=await encryptBackup(await exportBackup(),backupPassword);}catch(err){setBackupFeedback(friendlyError(err,'No se pudo cifrar el respaldo.'));return;}finally{setExportingBackup(false);setBackupPassword('');setBackupPasswordConfirm('');}
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `respaldo_comandero_protegido_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    setBackupFeedback('Respaldo cifrado descargado. Conserva la contraseña en un lugar seguro.');
  };

  const handleConfirmImport = async () => {
    if (!pendingImportJson||restoringBackup||role!=='admin') return;
    setRestoringBackup(true);setImportError('');
    try {
      const plaintext=encryptedImport?await decryptBackup(pendingImportJson,importPassword):pendingImportJson;
      const summary = await importBackup(plaintext);
      setBackupFeedback(
        `Respaldo restaurado: ${summary.tables} mesas, ${summary.products} productos activos, ${summary.orders} pedidos históricos y ${summary.cashSessions} cierres recuperados localmente.${isCloudLinked?' La carta y el plano se sincronizarán con la nube.':''}`
      );
      setPendingImportJson(null);setImportPassword('');setEncryptedImport(false);
    } catch (err) {
      setImportError(friendlyError(err, 'No pudimos restaurar el respaldo. Verifica el archivo y la contraseña.'));
      setImportPassword('');
    }finally{setRestoringBackup(false);}
  };

  const adsRemoved = entitlement.adFreeActive || adFreeVerified;
  const { canManage: canManageRemoveAds, proCurrent, canBuyLocal, canBuyPro } = purchaseOptions({role, isOnline, ...entitlement});
  const billingId = restaurant.id.startsWith('local_') && firebaseUser ? `acct_${firebaseUser.uid}` : restaurant.id;
  const supportAmountNum = Math.round(Number(supportAmountInput) || 0);
  const isSupportAmountValid = supportAmountNum >= 5000;
  const canReopenOnboarding =
    !hasCloudRestaurantRecord && orders.length === 0 && cashSessions.length === 0;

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

  useEffect(() => {
    if (role !== 'admin' && activeSection === 'plan_publicidad') setActiveSection('dispositivos_equipo');
    if (role !== 'admin' || (licenseModalMode === 'pro' ? !canBuyPro : !canBuyLocal)) setRemoveAdsModalOpen(false);
  }, [role, activeSection, licenseModalMode, canBuyPro, canBuyLocal]);

  const openLicenseModal = (mode: 'local_ad_free' | 'pro') => {
    if (mode === 'pro' ? !canBuyPro : !canBuyLocal) return;
    setLicenseModalMode(mode);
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
    if (!cleanCode || !canManageRemoveAds || (licenseModalMode === 'pro' ? !canBuyPro : !canBuyLocal)) return;
    setPaymentError('');
    setVerifyLoading(true);
    try {
      await verifyRemoveAdsCode(cleanCode, nequiRefInput.trim());
      setRemoveAdsModalOpen(false);
      setBackupFeedback(
        'Licencia comercial validada y activada correctamente en tu restaurante.'
      );
    } catch (err) {
      setPaymentError(
        friendlyError(err, 'No pudimos activar la licencia. Revisa el código o contacta con soporte.')
      );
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
    <div className="space-y-6 comandero-settings">
      <KpiHeaderRow
        title="Ajustes del sistema"
        subtitle="Organiza tu negocio, equipo, respaldos en la nube y preferencias de atención."
        onNavigate={onNavigate}
        onOpenConflicts={onOpenConflicts}
        showKpis={false}
      />

      {/* Section filter pills */}
      <div
        role="tablist"
        aria-label="Secciones de configuración"
        className="flex items-center gap-2 overflow-x-auto pb-1 no-print"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'all'}
          onClick={() => setActiveSection('all')}
          className={`px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            activeSection === 'all'
              ? 'bg-[#1C1917] text-white dark:bg-[#FFD768] dark:text-[#1C1917]'
              : 'bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC]'
          }`}
        >
          Todas
        </button>
        {SETTINGS_SECTIONS.filter(sec => (sec.id!=='plan_publicidad'||isOwner)&&(!['dispositivos_equipo','copias_seguridad'].includes(sec.id)||role==='admin')).map((sec) => (
          <button
            key={sec.id}
            type="button"
            role="tab"
            aria-selected={activeSection === sec.id}
            onClick={() => setActiveSection(sec.id)}
            className={`px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              activeSection === sec.id
                ? 'bg-[#1C1917] text-white dark:bg-[#FFD768] dark:text-[#1C1917]'
                : 'bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC]'
            }`}
          >
            {sec.label}
          </button>
        ))}
      </div>

      {activeSection === 'all' && <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 no-print">
        {([
          {id:'mi_restaurante',title:'Mi restaurante',description:'Identidad y datos del negocio',art:'restaurant'},
          {id:'sincronizacion',title:'Sincronización',description:'Tus cambios entre dispositivos',art:'sync'},
          {id:'plan_publicidad',title:'Planes y suscripción',description:'Gestiona tu plan',art:'plan'},
          {id:'dispositivos_equipo',title:'Mi equipo',description:'Tu restaurante y colaboradores',art:'team'},
          {id:'preferencias',title:'Preferencias',description:'Apariencia y tema visual',art:'bell'},
          {id:'pagos_comprobantes',title:'Pagos y comprobantes',description:'Impuestos e impresión',art:'payments'},
          {id:'copias_seguridad',title:'Copias de seguridad',description:'Protege tus datos',art:'backup'},
          {id:'ayuda',title:'Ayuda',description:'Manual interactivo de Comandero',art:'help'},
        ] as const).filter(item=>(item.id!=='plan_publicidad'||isOwner)&&(!['dispositivos_equipo','copias_seguridad'].includes(item.id)||role==='admin')).map(item=>(
          <button key={item.id} type="button" onClick={()=>setActiveSection(item.id)} className="comandero-setting-card text-left rounded-2xl border border-[#E7DFD1] dark:border-[#35302A] bg-white dark:bg-[#201D1A] p-3 sm:p-4">
            <SettingsIllustration kind={item.art}/>
            <span className="block font-bold text-sm mt-2">{item.title} <span aria-hidden="true" className="float-right text-amber-700 dark:text-amber-300">›</span></span>
            <span className="block text-xs text-[#6E675F] dark:text-[#BFB7AC] mt-1">{item.description}</span>
          </button>
        ))}
      </div>}

      {revocationNotice && (
        <div className="rounded-xl bg-[#FDECEC] dark:bg-rose-950/40 border border-[#FCA5A5] text-[#991B1B] dark:text-rose-200 px-4 py-3 text-xs font-medium flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{revocationNotice}</span>
          </span>
          <button
            type="button"
            onClick={dismissRevocationNotice}
            aria-label="Cerrar aviso"
            className="p-1.5 rounded hover:bg-black/5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {backupFeedback && (
        <div className="rounded-xl bg-[#EBF7EE] dark:bg-emerald-950/40 border border-[#CDE9D4] text-[#166534] dark:text-emerald-300 px-4 py-3 text-xs font-medium flex items-center justify-between gap-2">
          <span>{backupFeedback}</span>
          <button
            type="button"
            onClick={() => setBackupFeedback('')}
            aria-label="Cerrar mensaje"
            className="p-1 rounded hover:bg-black/5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Mi restaurante */}
        {showSection('mi_restaurante') && (
          <form
            onSubmit={handleSaveProfile}
            className="comandero-settings-panel rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4"
          >
            <div>
              <h2 className="text-base font-bold comandero-section-heading"><BrandIcon kind="restaurant" active/>Mi restaurante</h2>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                Información básica y logotipo para tus comandas y comprobantes.
              </p>
            </div>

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

              <div className="sm:col-span-2">
                <label className="font-semibold block mb-1">
                  Logotipo del negocio (guardado en este dispositivo)
                </label>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={role !== 'admin'}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const dataUrl = await compressLogoToDataUrl(file);
                      await updateRestaurantConfig({ logoDataUrl: dataUrl });
                      setBackupFeedback('Logotipo actualizado.');
                    } catch (err) {
                      setBackupFeedback(
                        friendlyError(err, 'No pudimos cargar el logotipo. Usa una imagen PNG, JPG o WEBP de máximo 5 MB.')
                      );
                    } finally {
                      e.target.value = '';
                    }
                  }}
                  className="text-xs w-full max-w-full min-w-0 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#EFEAE0] file:text-xs file:font-semibold"
                />
              </div>
            </div>

            {!isCloudLinked && (
              <div className="pt-3 border-t border-[#EFE9DF] dark:border-[#35302A] space-y-2.5 text-xs">
                <div className="font-semibold">Perfil en este dispositivo</div>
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

            {role === 'admin' && (
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] text-sm font-semibold"
              >
                Guardar datos del negocio
              </button>
            )}
          </form>
        )}

        {showSection('mi_restaurante') && <QRMenuSection />}

        {/* 2. Preferencias */}
        {showSection('preferencias') && (
          <div className="comandero-settings-panel rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4 h-fit">
            <div>
              <h2 className="text-base font-bold comandero-section-heading"><BrandIcon kind="bell" active/>Preferencias</h2>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                Ajusta la apariencia visual según la iluminación de tu restaurante.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
              <span className="font-medium">Tema visual</span>
              <div className="inline-flex p-1 rounded-xl bg-[#F3EDE2] dark:bg-[#292521] shrink-0">
                <button
                  type="button"
                  onClick={() => setTheme('light')}
                  className={`px-3 py-1.5 rounded-lg font-semibold ${
                    theme === 'light' ? 'bg-white dark:bg-[#201D1A] shadow-xs' : 'text-[#6E675F]'
                  }`}
                >
                  Claro crema
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('dark')}
                  className={`px-3 py-1.5 rounded-lg font-semibold ${
                    theme === 'dark' ? 'bg-[#201D1A] text-white shadow-xs' : 'text-[#6E675F]'
                  }`}
                >
                  Oscuro
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 3. Dispositivos y equipo */}
      {showSection('dispositivos_equipo') && (
        <CloudSyncSection
          onOpenPlans={() => setActiveSection('plan_publicidad')}
          mode="team"
          onFeedback={setBackupFeedback}
        />
      )}

      {/* 4. Sincronización */}
      {showSection('sincronizacion') && (
        <CloudSyncSection
          onOpenPlans={() => setActiveSection('plan_publicidad')}
          mode="sync"
          onFeedback={setBackupFeedback}
        />
      )}

      {/* 5. Pagos y comprobantes */}
      {showSection('pagos_comprobantes') && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleSaveBilling}
            className="comandero-settings-panel rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4"
          >
            <div>
              <h2 className="text-base font-bold comandero-section-heading"><BrandIcon kind="payments" active/>Pagos y comprobantes</h2>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                Impuestos aplicables, propina sugerida y tamaño de impresión.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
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

              {role === 'admin' && (
                <div className="sm:col-span-2 space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-[#6E675F] dark:text-[#A8A095]">
                      Régimen rápido:
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setTaxRate('0');
                        setIncRate('8');
                      }}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                        Number(taxRate || 0) === 0 && Number(incRate || 0) === 8
                          ? 'bg-[#FFD768] border-[#FFD768] text-[#1C1917]'
                          : 'bg-[#FAF7F2] dark:bg-[#26221E] border-[#E7DFD1] dark:border-[#35302A]'
                      }`}
                    >
                      INC 8% (Sin IVA)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTaxRate('19');
                        setIncRate('0');
                      }}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                        Number(taxRate || 0) === 19 && Number(incRate || 0) === 0
                          ? 'bg-[#FFD768] border-[#FFD768] text-[#1C1917]'
                          : 'bg-[#FAF7F2] dark:bg-[#26221E] border-[#E7DFD1] dark:border-[#35302A]'
                      }`}
                    >
                      IVA 19% (Sin INC)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTaxRate('0');
                        setIncRate('0');
                      }}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                        Number(taxRate || 0) === 0 && Number(incRate || 0) === 0
                          ? 'bg-[#FFD768] border-[#FFD768] text-[#1C1917]'
                          : 'bg-[#FAF7F2] dark:bg-[#26221E] border-[#E7DFD1] dark:border-[#35302A]'
                      }`}
                    >
                      Exento (0%)
                    </button>
                  </div>

                  {hasSimultaneousIvaAndInc(Number(taxRate || 0), Number(incRate || 0)) && (
                    <div className="rounded-xl bg-[#FEF3C7] dark:bg-amber-950/40 border border-[#F2D388] dark:border-amber-800 px-3 py-2 text-[11px] text-[#92400E] dark:text-amber-200 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        Tienes IVA ({taxRate}%) e INC ({incRate}%) activos al mismo tiempo. En restaurantes en Colombia normalmente aplica uno u otro régimen salvo operaciones mixtas; la propina nunca entra en la base gravable.
                      </span>
                    </div>
                  )}

                  <p className="text-[11px] text-[#6E675F] dark:text-[#A8A095]">
                    Los comprobantes emitidos son documentos internos de control y no sustituyen factura electrónica DIAN.
                  </p>
                </div>
              )}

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
            </div>

            {role === 'admin' && (
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] text-sm font-semibold"
              >
                Guardar impuestos y formato
              </button>
            )}
          </form>

          {role === 'admin' && (
            <div className="comandero-settings-panel rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-3 h-fit">
              <h3 className="text-base font-bold comandero-section-heading"><BrandIcon kind="payments" active/>Medios de pago habilitados</h3>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                Activa o desactiva los métodos disponibles al cobrar en caja.
              </p>
              <div className="flex flex-wrap gap-2">
                {restaurant.paymentMethods.map((m) => (
                  <button
                    key={m.id}
                    type="button"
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
                        : 'bg-[#FAF7F2] border-[#E7DFD1] text-[#6E675F] line-through'
                    }`}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
              <div className="flex gap-2 pt-1">
                <input
                  type="text"
                  value={newMethodName}
                  onChange={(e) => setNewMethodName(e.target.value)}
                  placeholder="Agregar otro medio (ej: RappiPay)"
                  className="min-w-0 flex-1 px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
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
                  className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#1E1B18] text-white text-xs font-semibold shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Agregar</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 6. Copias de seguridad */}
      {showSection('copias_seguridad') && (
        <div className="comandero-settings-panel rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold comandero-section-heading"><BrandIcon kind="backup" active/>Copias de seguridad</h2>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
              Descarga un respaldo protegido con contraseña o restaura uno existente, sin duplicar registros. Conserva tu contraseña: Comandero no puede recuperarla.
            </p>
          </div>

          <div className="flex flex-col gap-2 w-full sm:max-w-xs">
            <label className="text-xs font-semibold">Contraseña del nuevo respaldo<input type="password" autoComplete="new-password" minLength={12} maxLength={256} value={backupPassword} onChange={e=>setBackupPassword(e.target.value)} disabled={exportingBackup} className="block w-full mt-1 p-2.5 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-transparent" placeholder="Mínimo 12 caracteres"/></label>
            <label className="text-xs font-semibold">Confirmar contraseña<input type="password" autoComplete="new-password" maxLength={256} value={backupPasswordConfirm} onChange={e=>setBackupPasswordConfirm(e.target.value)} disabled={exportingBackup} className="block w-full mt-1 p-2.5 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-transparent"/></label>
            <button
              type="button"
              disabled={exportingBackup}
              onClick={handleExportBackup}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E7DFD1] dark:border-[#35302A] text-xs font-semibold"
            >
              <Download className="w-4 h-4" />
              <span>{exportingBackup?'Cifrando…':'Descargar respaldo protegido'}</span>
            </button>

            {role === 'admin' && (
              <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1E1B18] text-white text-xs font-semibold cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Restaurar desde archivo</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > MAX_BACKUP_FILE_BYTES) {
                      setBackupFeedback('El archivo de respaldo supera el límite permitido.');
                      e.target.value = '';
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => {try{const json=String(reader.result||'');setEncryptedImport(isEncryptedBackup(json));setImportPassword('');setImportError('');setPendingImportJson(json);}catch{setBackupFeedback('El archivo de respaldo no es válido.');}};
                    reader.onerror=()=>setBackupFeedback('No se pudo leer el archivo de respaldo. Inténtalo nuevamente.');
                    reader.readAsText(file);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
          </div>
        </div>
      )}

      {/* 7. Plan y publicidad */}
      {showSection('plan_publicidad') && (
        <div className="space-y-4">
          <div className="comandero-settings-panel rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#1C1917] dark:text-[#F4EFE6] comandero-section-heading">
                  <BrandIcon kind="plan" active/>Planes, licencia y publicidad
                </h2>
                <p className="text-xs text-[#6E675F] dark:text-[#A8A095] mt-0.5">
                  Usa Comandero gratis en un dispositivo, quita los anuncios con pago único o activa Plan Pro para sincronizar hasta {commercialConfig.proPlan.maxDevices} equipos.
                </p>
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E6E0D4] dark:border-[#35302A] font-semibold shrink-0">
                <ShieldCheck className="w-3.5 h-3.5 text-[#166534]" />
                <span>
                  Actual:{' '}
                  {entitlement.planTier === 'pro'
                    ? 'Plan Pro'
                    : entitlement.planTier === 'local_ad_free'
                    ? 'Local Sin Anuncios'
                    : 'Plan Gratuito'}
                </span>
              </div>
            </div>

            {entitlement.proExpiresAtMs && (
              <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E6E0D4] dark:border-[#35302A] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Vigencia Plan Pro:{' '}
                  <strong>{formatDateTimeCO(entitlement.proExpiresAtMs)}</strong>
                  {entitlement.inGracePeriod && ' (en período de gracia temporal)'}
                  {entitlement.proExpired && ' (vencido — datos locales intactos)'}
                </span>
                {entitlement.adFreePermanent && (
                  <span className="px-2 py-0.5 rounded-lg bg-[#EBF7EE] text-[#166534] font-semibold">
                    Sin anuncios permanente conservado
                  </span>
                )}
              </div>
            )}

            {/* Dynamic 3-Tier Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Plan Gratuito */}
              <div
                className={`rounded-2xl border p-4 space-y-2.5 ${
                  entitlement.planTier === 'free'
                    ? 'bg-[#FAF7F2] dark:bg-[#26221E] border-[#1C1917] dark:border-[#FFD768]'
                    : 'bg-[#FAF7F2] dark:bg-[#26221E] border-[#E6E0D4] dark:border-[#35302A]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm">{commercialConfig.freePlan.name}</span>
                  <span className="font-extrabold text-sm tabular-nums">$0</span>
                </div>
                <ul className="space-y-1 text-[11px] text-[#575049] dark:text-[#BFB7AC]">
                  <li className="flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-[#166534] shrink-0" />
                    <span>Mesas, platos y pedidos ilimitados</span>
                  </li>
                  <li className="flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-[#166534] shrink-0" />
                    <span>Gestor visual de mesas, cocina, caja y offline</span>
                  </li>
                  <li className="flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-[#166534] shrink-0" />
                    <span>{commercialConfig.freePlan.maxDevices} dispositivo operativo · publicidad discreta</span>
                  </li>
                </ul>
              </div>

              {/* Plan Local Sin Anuncios */}
              <div
                className={`rounded-2xl border p-4 space-y-2.5 flex flex-col justify-between ${
                  entitlement.planTier === 'local_ad_free'
                    ? 'bg-[#EBF7EE] dark:bg-emerald-950/30 border-[#166534]'
                    : 'bg-[#FAF7F2] dark:bg-[#26221E] border-[#E6E0D4] dark:border-[#35302A]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm">{commercialConfig.localAdFreePlan.name}</span>
                    <span className="font-extrabold text-sm tabular-nums">
                      {formatCOP(commercialConfig.localAdFreePlan.priceCop)}
                    </span>
                  </div>
                  <div className="text-[10px] font-semibold uppercase text-[#6E675F]">Pago único · Sin mensualidades</div>
                  <ul className="space-y-1 text-[11px] text-[#575049] dark:text-[#BFB7AC]">
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-[#166534] shrink-0" />
                      <span>Eliminación permanente de anuncios</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-[#166534] shrink-0" />
                      <span>Todas las funciones locales en 1 dispositivo</span>
                    </li>
                  </ul>
                </div>

                {entitlement.adFreePermanent || proCurrent ? (
                  <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#EBF7EE] border border-[#B7E1C4] text-[11px] font-semibold text-[#166534]">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{entitlement.adFreePermanent ? 'Sin anuncios permanente activo' : 'Sin anuncios incluido en tu plan Pro'}</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!canBuyLocal}
                    onClick={() => openLicenseModal('local_ad_free')}
                    className="w-full py-2 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] hover:border-[#1C1917] disabled:opacity-50 text-[11px] font-bold"
                  >
                    Activar pago único ({formatCOP(commercialConfig.localAdFreePlan.priceCop)})
                  </button>
                )}
              </div>

              {/* Plan Pro */}
              <div
                className={`rounded-2xl border p-4 space-y-2.5 flex flex-col justify-between ${
                  entitlement.planTier === 'pro'
                    ? 'bg-[#FFFBEB] dark:bg-[#2B2518] border-[#EAB308]'
                    : 'bg-[#FFFBEB]/60 dark:bg-[#262118] border-[#F2E2BA] dark:border-[#493D22]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm">{commercialConfig.proPlan.name}</span>
                    <span className="font-extrabold text-sm tabular-nums">
                      {formatCOP(commercialConfig.proPlan.monthlyPriceCop)}/mes
                    </span>
                  </div>
                  <div className="text-[10px] font-semibold uppercase text-[#9A6B06]">
                    Hasta {commercialConfig.proPlan.maxDevices} dispositivos autorizados
                  </div>
                  <ul className="space-y-1 text-[11px] text-[#575049] dark:text-[#BFB7AC]">
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-[#166534] shrink-0" />
                      <span>Usuarios, roles, pedidos, carta, mesas y caja sincronizados</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-[#166534] shrink-0" />
                      <span>Respaldo en la nube y sin anuncios durante la vigencia</span>
                    </li>
                  </ul>
                  {commercialConfig.promotions
                    .filter((p) => p.active)
                    .slice(0, 2)
                    .map((promo) => (
                      <div
                        key={promo.id}
                        className="rounded-lg bg-white/80 dark:bg-[#201D1A] px-2.5 py-1 text-[10px] font-semibold text-[#92400E] dark:text-amber-200"
                      >
                        {promo.title}: {promo.description}
                      </div>
                    ))}
                </div>

                <button
                  type="button"
                  disabled={!canBuyPro}
                  onClick={() => openLicenseModal('pro')}
                  className="w-full py-2 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] disabled:opacity-50 text-[#1C1917] text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>{proCurrent ? 'Plan Pro vigente' : entitlement.proExpired ? 'Renovar Plan Pro' : 'Activar Plan Pro'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={openSupportModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A] text-[#1C1917] dark:text-[#F4EFE6] text-xs font-semibold shrink-0"
              >
                <Heart className="w-3.5 h-3.5 text-[#D99B16]" />
                <span>Apoyar al creador</span>
              </button>
            </div>

            {!adsRemoved && !canManageRemoveAds && (
              <p className="text-[11px] text-[#6E675F] dark:text-[#A8A095]">
                {isCloudLinked
                  ? 'Solo un Administrador del restaurante puede activar o renovar licencias.'
                  : 'Solo el administrador puede activar una licencia comercial.'}
              </p>
            )}
          </div>


        </div>
      )}

      {/* 8. Ayuda */}
      {showSection('ayuda') && (
        <div className="comandero-settings-panel rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
          <div className="flex items-start gap-3">
            
            <div>
              <h2 className="text-base font-bold comandero-section-heading"><BrandIcon kind="help" active/>Ayuda y manual de uso</h2>
              <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                Consulta las funciones de Comandero con instrucciones prácticas según tu perfil.
              </p>
            </div>
          </div>

          <div className="min-w-0 rounded-2xl border border-[#EADBC4] dark:border-[#493C2E] bg-[#FDF6E7] dark:bg-[#30271B]">
            <button type="button" aria-expanded={manualOpen} aria-controls="comandero-manual-content" onClick={()=>{setManualVisited(true);setManualOpen(v=>!v);}} className="w-full min-h-[56px] flex items-center gap-3 text-left p-4 rounded-2xl">
              <BookOpen className="w-5 h-5 shrink-0 text-[#9A6B06] dark:text-[#FFD768]"/>
              <span className="flex-1 min-w-0 break-words"><span className="block text-sm font-bold">{manualOpen?'Ocultar manual de uso':'Desplegar manual de uso'}</span><span className="block text-xs mt-1 text-[#625B53] dark:text-[#BFB7AC]">27 guías · Buscador · Instrucciones por perfil</span></span>
              <ChevronDown className={'w-5 h-5 shrink-0 transition-transform '+(manualOpen?'rotate-180':'')}/>
            </button>
            <div id="comandero-manual-content" hidden={!manualOpen} className="px-3 pb-4 sm:px-4">
              {manualVisited&&<Suspense fallback={<p role="status" className="text-xs p-3">Cargando manual…</p>}><InteractiveHelp role={role} isOwner={isOwner} onNavigate={onNavigate} onSectionChange={setActiveSection} /></Suspense>}
            </div>
          </div>

          <div className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] min-w-0">
            <button type="button" aria-expanded={resourcesOpen} aria-controls="comandero-help-resources" onClick={()=>setResourcesOpen(v=>!v)} className="w-full min-h-[52px] flex items-center gap-3 text-left p-3">
              <span className="flex-1 min-w-0"><span className="block font-bold text-sm">Recursos para gestionar tu restaurante</span><span className="block text-xs mt-1 text-[#625B53] dark:text-[#BFB7AC]">Consejos de servicio, caja y respaldo</span></span>
              <ChevronDown className={'w-5 h-5 shrink-0 transition-transform '+(resourcesOpen?'rotate-180':'')}/>
            </button>
          <article id="comandero-help-resources" hidden={!resourcesOpen} className="px-3 pb-4 space-y-3 text-sm text-[#575049] dark:text-[#BFB7AC]">
            <section className="space-y-1">
              <h4 className="font-semibold">Organiza el servicio antes de abrir</h4>
              <p>Revisa la disponibilidad de ingredientes y actualiza la carta antes de recibir clientes. Asigna nombres claros a las mesas y acuerda con el equipo quién registra pedidos, quién confirma su preparación y quién recibe los pagos. Al ingresar una comanda, anota las modificaciones solicitadas y confirma cualquier restricción alimentaria directamente con cocina.</p>
            </section>
            <section className="space-y-1">
              <h4 className="font-semibold">Controla las diferencias de caja</h4>
              <p>Registra el saldo inicial y separa las ventas en efectivo de los pagos electrónicos. Al cerrar el turno, compara el efectivo contado con el saldo esperado, incluyendo entradas, retiros y devoluciones. Si hay diferencias, registra el motivo y revisa los comprobantes antes de cerrar el arqueo. Conserva los respaldos de manera segura.</p>
            </section>
            <section className="space-y-1">
              <h4 className="font-semibold">Prepara un respaldo del trabajo</h4>
              <p>Si se interrumpe internet, continúa registrando los pedidos en el dispositivo autorizado. Antes de borrar datos del navegador, cambiar de teléfono o reinstalar la aplicación, exporta una copia de seguridad desde Ajustes. Si utilizas sincronización, comprueba que las operaciones pendientes se hayan enviado al recuperar la conexión.</p>
            </section>
            <a href="/recursos.html" className="underline font-semibold">Consultar más guías y buenas prácticas</a>
          </article>
          </div>
          {(manualOpen||resourcesOpen)&&<AdBanner section="ayuda" />}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleShareComandero}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E7DFD1] dark:border-[#35302A] text-xs font-semibold"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>{shareCopied ? 'Enlace copiado' : 'Recomendar Comandero'}</span>
            </button>

            {canReopenOnboarding && (
              <button
                type="button"
                onClick={reopenOnboarding}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-xs font-semibold"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Abrir asistente inicial</span>
              </button>
            )}

            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('tables')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#292521] border border-[#E7DFD1] dark:border-[#35302A] text-xs font-semibold"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Ir a Mesas</span>
              </button>
            )}
          </div>
        </div>
      )}

      <LegalFooter account={firebaseUser?{email:firebaseUser.email||'',restaurantId:billingId,getToken:()=>firebaseUser.getIdToken()}:undefined}/>

      <BackupConfirmModal
        open={Boolean(pendingImportJson)}
        busy={restoringBackup}
        encrypted={encryptedImport}
        password={importPassword}
        error={importError}
        onPasswordChange={setImportPassword}
        onCancel={() => {if(!restoringBackup){setPendingImportJson(null);setImportPassword('');setImportError('');setEncryptedImport(false);}}}
        onConfirm={handleConfirmImport}
      />

      <VoluntarySupportModal
        open={supportModalOpen}
        step={supportStep}
        amountInput={supportAmountInput}
        amountNum={supportAmountNum}
        isAmountValid={isSupportAmountValid}
        note={supportNote}
        messageSent={supportMessageSent}
        shareCopied={shareCopied}
        nequiConfig={nequiConfig}
        nequiLoading={nequiLoading}
        onClose={() => setSupportModalOpen(false)}
        onStepChange={(step) => {
          setSupportMessageSent(false);
          setSupportStep(step);
        }}
        onAmountChange={setSupportAmountInput}
        onNoteChange={setSupportNote}
        onMarkSent={() => setSupportMessageSent(true)}
        onShare={handleShareComandero}
      />

      <RemoveAdsModal
        open={removeAdsModalOpen && canManageRemoveAds && (licenseModalMode === 'pro' ? canBuyPro : canBuyLocal)}
        restaurantId={billingId}
        commercialConfig={commercialConfig}
        initialMode={licenseModalMode}
        nequiConfig={nequiConfig}
        nequiLoading={nequiLoading}
        nequiRefInput={nequiRefInput}
        activationCode={activationCode}
        verifyLoading={verifyLoading}
        paymentError={paymentError}
        copiedRestId={copiedRestId}
        onClose={() => setRemoveAdsModalOpen(false)}
        onNequiRefChange={setNequiRefInput}
        onActivationCodeChange={setActivationCode}
        onCopyRestaurantId={async () => {
          try {
            await navigator.clipboard?.writeText(billingId);
            setCopiedRestId(true);
            window.setTimeout(() => setCopiedRestId(false), 2000);
          } catch {
            // Ignore clipboard errors
          }
        }}
        onSubmit={handleActivateWithCode}
      />
    </div>
  );
};
