import React, { Suspense, lazy, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  BarChart3,
  ChefHat,
  ClipboardList,
  Coins,
  LayoutGrid,
  LogOut,
  Moon,
  MoreHorizontal,
  ReceiptText,
  RefreshCw,
  Settings,
  Shield,
  Sun,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { BrandIcon } from './BrandIcon';
import { APP_CONFIG } from '../config/appConfig';
import { useComandero } from '../context/ComanderoContext';
import {
  applyPwaUpdate,
  dismissPwaUpdateBanner,
  getPwaUpdateSnapshot,
  subscribePwaUpdate,
} from '../services/pwaUpdater';
import type { UserRole } from '../types/models';
import { NAV_TAB_CONFIG, type AppNavTab } from '../utils/rbac';
import { PWAInstallButton } from './PWAInstallButton';

const SignOutWarningModal = lazy(() => import('./settings/PaymentSupportModals').then(m=>({default:m.SignOutWarningModal})));
const ConflictModal = lazy(() =>
  import('./ConflictModal').then((m) => ({ default: m.ConflictModal }))
);

export type NavTab = AppNavTab;

const TAB_ICONS: Record<NavTab, React.ComponentType<{ className?: string }>> = {
  tables: LayoutGrid,
  products: UtensilsCrossed,
  orders: ClipboardList,
  invoices: ReceiptText,
  kitchen: ChefHat,
  cash: Coins,
  reports: BarChart3,
  settings: Settings,
  platform_admin: Shield,
};

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrador',
  mesero: 'Mesero',
  cocina: 'Cocina',
  cajero: 'Cajero',
};

export const Layout: React.FC<{
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  conflictModalOpen?: boolean;
  setConflictModalOpen?: (open: boolean) => void;
  hasActiveOperation?: boolean;
  children: React.ReactNode;
}> = React.memo(
  ({
    activeTab,
    onTabChange,
    conflictModalOpen,
    setConflictModalOpen,
    hasActiveOperation = false,
    children,
  }) => {
    const {
      restaurant,
      role,
      userName,
      theme,
      setTheme,
      orders,
      outbox,
      signOutCloud,
      isOnline,
      isCloudLinked,
      syncNow,
      isPlatformAdmin,
      entitlement,
      syncBlockedByPlanReason,
    } = useComandero();
    const [signOutOpen,setSignOutOpen]=useState(false);
    const [internalConflictOpen, setInternalConflictOpen] = useState(false);
    const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
    const [licenseBannerDismissed, setLicenseBannerDismissed] = useState(false);
    const pwaState = useSyncExternalStore(subscribePwaUpdate, getPwaUpdateSnapshot);

    const isConflictOpen = conflictModalOpen ?? internalConflictOpen;
    const closeConflict = () => {
      if (setConflictModalOpen) setConflictModalOpen(false);
      else setInternalConflictOpen(false);
    };

    const visibleItems = useMemo(() => {
      const base = NAV_TAB_CONFIG.filter((item) => item.roles.includes(role)).map((item) => ({
        ...item,
        icon: TAB_ICONS[item.id],
      }));
      if (isPlatformAdmin) {
        base.push({
          id: 'platform_admin',
          label: 'Plataforma',
          section: 'operations',
          roles: ['admin', 'mesero', 'cocina', 'cajero'],
          icon: Shield,
        });
      }
      return base;
    }, [role, isPlatformAdmin]);

    const hasMobileOverflow = visibleItems.length > 5;
    const mobilePrimaryItems = useMemo(
      () => (hasMobileOverflow ? visibleItems.slice(0, 4) : visibleItems),
      [hasMobileOverflow, visibleItems]
    );
    const mobileOverflowItems = useMemo(
      () => (hasMobileOverflow ? visibleItems.slice(4) : []),
      [hasMobileOverflow, visibleItems]
    );
    const isOverflowTabActive = mobileOverflowItems.some((item) => item.id === activeTab);

    const pendingKitchenCount = useMemo(
      () => orders.filter((o) => o.status === 'pending' || o.status === 'preparing').length,
      [orders]
    );

    useEffect(() => {
      setMobileMoreOpen(false);
    }, [activeTab, role]);

    useEffect(() => {
      if (!mobileMoreOpen) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setMobileMoreOpen(false);
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [mobileMoreOpen]);

    return (
      <div className="min-h-screen flex flex-col md:flex-row bg-[#F6F2EA] dark:bg-[#161412] text-[#1C1917] dark:text-[#F4EFE6]">
        {/* PC & Tablet Left Sidebar */}
        <aside
          aria-label="Navegación principal"
          className="hidden md:flex md:w-56 lg:w-64 md:flex-col md:fixed md:inset-y-0 bg-[#EFEAE0] dark:bg-[#1E1B18] border-r border-[#E4DEC9] dark:border-[#2F2A25] no-print z-30"
        >
          <div className="p-4 lg:p-5 flex items-center gap-3 border-b border-[#E4DEC9] dark:border-[#2F2A25]">
            {restaurant.logoDataUrl ? (
              <img
                src={restaurant.logoDataUrl}
                alt={restaurant.name}
                loading="lazy"
                decoding="async"
                className="w-10 h-10 rounded-2xl object-cover border border-[#E4DEC9] dark:border-[#35302A]"
              />
            ) : (
              <div className="w-10 h-10 rounded-2xl bg-[#FFD768] flex items-center justify-center text-[#1C1917] font-bold text-lg shrink-0">
                <BrandIcon kind="kitchen" active/>
              </div>
            )}
            <div className="min-w-0">
              <div className="text-base font-bold tracking-tight truncate">{APP_CONFIG.appName}</div>
              <div className="text-xs text-[#625B53] dark:text-[#A8A095] truncate">
                {restaurant.name}
              </div>
            </div>
          </div>

          <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
            {visibleItems.map((item, idx) => {
              const active = activeTab === item.id;
              const showDivider =
                idx > 0 &&
                visibleItems[idx - 1].section === 'service' &&
                item.section === 'operations';
              return (
                <React.Fragment key={item.id}>
                  {showDivider && (
                    <div className="my-2 border-t border-[#E4DEC9] dark:border-[#2F2A25]" />
                  )}
                  <button
                    type="button"
                    onClick={() => onTabChange(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`comandero-nav-button w-full flex items-center justify-between px-3 py-2.5 rounded-2xl text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white dark:bg-[#292521] text-[#1C1917] dark:text-[#F4EFE6] shadow-xs font-semibold'
                        : 'text-[#575049] dark:text-[#BFB7AC] hover:bg-[#E7E1D5] dark:hover:bg-[#26221E]'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <span
                        className={`w-7 h-7 rounded-xl flex items-center justify-center ${
                          active ? 'bg-[#FFD768] text-[#1C1917]' : 'text-current'
                        }`}
                      >
                        <BrandIcon kind={item.id} active={active}/>
                      </span>
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'kitchen' && pendingKitchenCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-[#FFD768] text-[#1C1917] text-[11px] font-bold tabular-nums">
                        {pendingKitchenCount}
                      </span>
                    )}
                  </button>
                </React.Fragment>
              );
            })}
          </nav>

          <div className="p-4 border-t border-[#E4DEC9] dark:border-[#2F2A25] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs text-[#625B53] dark:text-[#A8A095] min-w-0">
                <div className="truncate font-semibold text-[#1C1917] dark:text-[#F4EFE6]">
                  {userName}
                </div>
                <div>{ROLE_LABELS[role]}</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
                  aria-label="Cambiar tema visual"
                  title="Cambiar tema visual"
                  className="p-2 min-w-[38px] min-h-[38px] rounded-xl bg-white dark:bg-[#292521] border border-[#E4DEC9] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC] flex items-center justify-center"
                >
                  {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={()=>setSignOutOpen(true)}
                  aria-label="Cerrar sesión"
                  title={
                    outbox.length > 0
                      ? 'Tienes cambios por subir a la nube (revisar en Ajustes)'
                      : 'Cerrar sesión'
                  }
                  className="p-2 min-w-[38px] min-h-[38px] rounded-xl bg-white dark:bg-[#292521] border border-[#E4DEC9] dark:border-[#35302A] text-[#991B1B] dark:text-rose-300 flex items-center justify-center"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>
            <PWAInstallButton />
          </div>
        </aside>

        {/* Main Content Area */}
        <main className="comandero-main flex-1 md:pl-56 lg:pl-64 pb-24 md:pb-8 min-w-0">
          {pwaState.needRefresh && (
            <div className="no-print max-w-[1440px] mx-auto px-4 pt-3 sm:px-6">
              <div className="rounded-2xl bg-[#FFFBEB] dark:bg-amber-950/40 border border-[#F5C64A] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-[#92400E] dark:text-amber-200 font-medium">
                  <RefreshCw className="w-4 h-4 shrink-0" />
                  <span>
                    {hasActiveOperation
                      ? 'Nueva actualización lista. Recomendamos aplicarla al cerrar el pedido o cobro actual.'
                      : 'Hay una nueva actualización de Comandero disponible.'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pwaState.updating || hasActiveOperation}
                    onClick={() => void applyPwaUpdate()}
                    className="px-3 py-1.5 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] font-semibold disabled:opacity-45"
                  >
                    {pwaState.updating ? 'Actualizando...' : 'Actualizar ahora'}
                  </button>
                  <button
                    type="button"
                    onClick={dismissPwaUpdateBanner}
                    aria-label="Posponer actualización"
                    className="p-1.5 rounded-xl text-[#625B53] hover:bg-black/5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {(syncBlockedByPlanReason ||
            (!licenseBannerDismissed && (entitlement.inGracePeriod || entitlement.expiresSoon))) && (
            <div className="no-print max-w-[1440px] mx-auto px-4 pt-3 sm:px-6">
              <div
                className={`rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs border ${
                  syncBlockedByPlanReason
                    ? 'bg-[#FFF5EE] dark:bg-amber-950/35 border-[#F2C6A0] dark:border-amber-800 text-[#92400E] dark:text-amber-200'
                    : 'bg-[#FFFBEB] dark:bg-amber-950/30 border-[#F5C64A] text-[#78530A] dark:text-amber-200'
                }`}
              >
                <span className="font-medium">
                  {syncBlockedByPlanReason
                    ? syncBlockedByPlanReason
                    : entitlement.inGracePeriod
                    ? 'Tu Plan Pro está en período de gracia temporal. Renueva pronto para mantener la sincronización entre dispositivos.'
                    : `Tu Plan Pro vence en ${entitlement.daysRemaining ?? 1} día(s). Renueva con tiempo para evitar interrupciones.`}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onTabChange('settings')}
                    className="px-3 py-1.5 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] font-semibold"
                  >
                    Ver planes
                  </button>
                  {!syncBlockedByPlanReason && (
                    <button
                      type="button"
                      onClick={() => setLicenseBannerDismissed(true)}
                      aria-label="Ocultar aviso de plan"
                      className="p-1.5 rounded-xl hover:bg-black/5"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {!hasActiveOperation && <div className="md:hidden no-print max-w-[1440px] mx-auto px-4 pt-3">
            <div className="flex items-center justify-between gap-3 min-w-0">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold truncate">{userName}</p>
                <p className="text-[11px] text-[#625B53] dark:text-[#A8A095]">{ROLE_LABELS[role]}</p>
              </div>
              <button type="button" onClick={()=>setSignOutOpen(true)} className="inline-flex shrink-0 items-center justify-center gap-2 min-h-[44px] px-3 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-white dark:bg-[#292521] text-[#991B1B] dark:text-rose-300 text-xs font-semibold">
                <LogOut className="w-4 h-4 shrink-0"/> Cerrar sesión
              </button>
            </div>
          </div>}
          <div className="max-w-[1440px] mx-auto px-4 pt-5 pb-4 sm:px-6 sm:pt-6">{children}</div>
        </main>

        {/* Mobile Bottom Overflow Drawer ("Más") */}
        {mobileMoreOpen && hasMobileOverflow && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Más herramientas"
            className="md:hidden fixed inset-0 z-40 bg-black/45 flex items-end no-print"
            onClick={() => setMobileMoreOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[85dvh] overflow-y-auto rounded-t-[28px] bg-[#FAF7F2] dark:bg-[#201D1A] border-t border-[#E6E0D4] dark:border-[#35302A] p-5 pb-24 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 break-words">
                  <h3 className="font-bold text-sm text-[#1C1917] dark:text-[#F4EFE6]">
                    Más herramientas
                  </h3>
                  <p className="text-[11px] text-[#625B53] dark:text-[#A8A095]">
                    {userName} · {ROLE_LABELS[role]}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMoreOpen(false)}
                  aria-label="Cerrar menú"
                  className="p-2 rounded-xl bg-white dark:bg-[#292521] border border-[#E6E0D4] dark:border-[#35302A]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5 min-w-0">
                {mobileOverflowItems.map((item) => {
                      const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onTabChange(item.id);
                        setMobileMoreOpen(false);
                      }}
                      className={`comandero-nav-button min-h-[52px] px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2 text-left transition-colors ${
                        active
                          ? 'bg-[#FFD768] border-[#FFD768] text-[#1C1917] font-bold'
                          : 'bg-white dark:bg-[#26221E] border-[#E6E0D4] dark:border-[#35302A] text-[#1C1917] dark:text-[#F4EFE6] font-semibold'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <BrandIcon kind={item.id} active={active}/>
                        <span className="text-xs min-w-0 break-words">{item.label}</span>
                      </span>
                      {item.id === 'kitchen' && pendingKitchenCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-[#1C1917] text-white text-[10px] font-bold tabular-nums">
                          {pendingKitchenCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <button type="button" onClick={()=>{setMobileMoreOpen(false);setSignOutOpen(true);}} className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] text-[#991B1B] dark:text-rose-300 font-semibold text-sm">
                <LogOut className="w-4 h-4 shrink-0"/> Cerrar sesión
              </button>
            </div>
          </div>
        )}

        {/* Mobile-Only Bottom Navigation (< 768px) — Unified with role permissions */}
        <nav
          aria-label="Navegación móvil"
          className="comandero-floating-nav md:hidden fixed bottom-0 inset-x-0 z-30 px-2 flex items-center justify-around no-print"
        >
          {mobilePrimaryItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                aria-current={active ? 'page' : undefined}
                className="comandero-nav-button relative flex-1 min-w-0 max-w-[96px] flex flex-col items-center justify-center min-h-[48px] py-1 transition-colors"
              >
                <span
                  className={`comandero-floating-icon flex items-center justify-center transition-colors ${
                    active
                      ? 'comandero-floating-selected text-[#1C1917]'
                      : 'text-[#625B53] dark:text-[#A8A095]'
                  }`}
                >
                  <BrandIcon kind={item.id} active={active}/>
                </span>
                {item.id === 'kitchen' && pendingKitchenCount > 0 && (
                  <span className="absolute top-1 right-2.5 px-1.5 py-0.2 rounded-full bg-[#1C1917] dark:bg-[#FFD768] text-white dark:text-[#1C1917] text-[9px] font-bold tabular-nums">
                    {pendingKitchenCount}
                  </span>
                )}
                <span
                  className={`text-[11px] mt-0.5 truncate max-w-full ${
                    active
                      ? 'font-semibold text-[#1C1917] dark:text-[#F4EFE6]'
                      : 'font-medium text-[#625B53] dark:text-[#A8A095]'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}

          {hasMobileOverflow && (
            <button
              type="button"
              onClick={() => setMobileMoreOpen((prev) => !prev)}
              aria-expanded={mobileMoreOpen}
              aria-label="Abrir más secciones"
              className="comandero-nav-button relative flex-1 min-w-0 max-w-[96px] flex flex-col items-center justify-center min-h-[48px] py-1 transition-colors"
            >
              <span
                className={`comandero-floating-icon flex items-center justify-center transition-colors ${
                  mobileMoreOpen || isOverflowTabActive
                    ? 'comandero-floating-selected text-[#1C1917]'
                    : 'text-[#625B53] dark:text-[#A8A095]'
                }`}
              >
                <BrandIcon kind="more" active={mobileMoreOpen || isOverflowTabActive}/>
              </span>
              {pendingKitchenCount > 0 &&
                mobileOverflowItems.some((i) => i.id === 'kitchen') && (
                  <span className="absolute top-1 right-2.5 w-2 h-2 rounded-full bg-[#D97706]" />
                )}
              <span
                className={`text-[11px] mt-0.5 ${
                  mobileMoreOpen || isOverflowTabActive
                    ? 'font-semibold text-[#1C1917] dark:text-[#F4EFE6]'
                    : 'font-medium text-[#625B53] dark:text-[#A8A095]'
                }`}
              >
                Más
              </span>
            </button>
          )}
        </nav>

        {signOutOpen&&<Suspense fallback={null}><SignOutWarningModal open={signOutOpen} pendingCount={outbox.length} isOnline={isOnline} isCloudLinked={isCloudLinked} onCancel={()=>setSignOutOpen(false)} onSyncNow={()=>{setSignOutOpen(false);void syncNow().catch(()=>{});}} onConfirmSignOut={async()=>{await signOutCloud();setSignOutOpen(false);}}/></Suspense>}
        {isConflictOpen && (
          <Suspense fallback={null}>
            <ConflictModal open={isConflictOpen} onClose={closeConflict} />
          </Suspense>
        )}
      </div>
    );
  }
);
