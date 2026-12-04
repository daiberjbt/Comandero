import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout, type NavTab } from './components/Layout';
import { ComanderoProvider, useComandero } from './context/ComanderoContext';
import { getAllowedTabsForRole, getDefaultTabForRole } from './utils/rbac';

const AuthScreen = lazy(() =>
  import('./components/AuthScreen').then((m) => ({ default: m.AuthScreen }))
);
const OnboardingModal = lazy(() =>
  import('./components/OnboardingModal').then((m) => ({ default: m.OnboardingModal }))
);
const FloorPlanView = lazy(() =>
  import('./components/FloorPlanView').then((m) => ({ default: m.FloorPlanView }))
);
const MenuManagerView = lazy(() =>
  import('./components/MenuManagerView').then((m) => ({ default: m.MenuManagerView }))
);
const OrdersView = lazy(() =>
  import('./components/OrdersView').then((m) => ({ default: m.OrdersView }))
);
const InvoicesView = lazy(() =>
  import('./components/InvoicesView').then((m) => ({ default: m.InvoicesView }))
);
const KitchenView = lazy(() =>
  import('./components/KitchenView').then((m) => ({ default: m.KitchenView }))
);
const CashRegisterView = lazy(() =>
  import('./components/CashRegisterView').then((m) => ({ default: m.CashRegisterView }))
);
const ReportsView = lazy(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const PlatformAdminView = lazy(() =>
  import('./components/PlatformAdminView').then((m) => ({ default: m.PlatformAdminView }))
);
const OrderPanelModal = lazy(() =>
  import('./components/OrderPanelModal').then((m) => ({ default: m.OrderPanelModal }))
);
const CheckoutModal = lazy(() =>
  import('./components/CheckoutModal').then((m) => ({ default: m.CheckoutModal }))
);

function ModuleLoadingFallback({ fullScreen = false }: { fullScreen?: boolean }) {
  return (
    <div
      className={
        fullScreen
          ? 'min-h-screen flex items-center justify-center bg-[#F6F2EA] dark:bg-[#161412]'
          : 'py-16 flex items-center justify-center'
      }
    >
      <div className="flex flex-col items-center gap-3">
        <div className="w-10 h-10 rounded-2xl bg-[#FFD768] flex items-center justify-center text-[#1C1917] font-bold text-lg">
          C
        </div>
        <div className="text-xs font-medium text-[#625B53] dark:text-[#A8A095]">
          Cargando módulo...
        </div>
      </div>
    </div>
  );
}

function ComanderoAppShell() {
  const {
    ready,
    authReady,
    firebaseUser,
    emailVerified,
    role,
    isPlatformAdmin,
    needsOnboarding,
    createDirectOrder,
  } = useComandero();
  const [activeTab, setActiveTab] = useState<NavTab>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/platform-admin'
      ? 'platform_admin'
      : 'tables'
  );
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [checkoutOrderId, setCheckoutOrderId] = useState<string | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);

  const handleQuickDirectOrder = useCallback(
    async (type: 'takeaway' | 'direct') => {
      const ord = await createDirectOrder(type);
      setActiveOrderId(ord.id);
    },
    [createDirectOrder]
  );

  const openConflicts = useCallback(() => setConflictOpen(true), []);
  const closeOrderModal = useCallback(() => setActiveOrderId(null), []);
  const closeCheckoutModal = useCallback(() => setCheckoutOrderId(null), []);
  const switchToCheckout = useCallback((id: string) => {
    setActiveOrderId(null);
    setCheckoutOrderId(id);
  }, []);

  const allowedTabs = getAllowedTabsForRole(role);
  const effectiveTab: NavTab =
    activeTab === 'platform_admin' && isPlatformAdmin
      ? 'platform_admin'
      : allowedTabs.includes(activeTab)
      ? activeTab
      : getDefaultTabForRole(role);

  useEffect(() => {
    if (typeof window === 'undefined' || !ready || !authReady || !firebaseUser || !emailVerified) return;
    if (effectiveTab === 'platform_admin' && isPlatformAdmin) {
      if (window.location.pathname !== '/platform-admin') {
        window.history.replaceState(null, '', '/platform-admin');
      }
    } else if (window.location.pathname === '/platform-admin') {
      window.history.replaceState(null, '', '/');
    }
  }, [ready, authReady, firebaseUser, emailVerified, effectiveTab, isPlatformAdmin]);

  const handleTabChange = useCallback((nextTab: NavTab) => {
    setActiveTab(nextTab);
    if (typeof window === 'undefined') return;
    if (nextTab === 'platform_admin' && isPlatformAdmin) {
      window.history.replaceState(null, '', '/platform-admin');
    } else if (window.location.pathname === '/platform-admin') {
      window.history.replaceState(null, '', '/');
    }
  }, [isPlatformAdmin]);

  if (!ready || !authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F2EA] dark:bg-[#161412]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-[#FFD768] flex items-center justify-center text-[#1C1917] font-bold text-xl">
            C
          </div>
          <div className="text-sm font-medium text-[#625B53] dark:text-[#A8A095]">
            Cargando Comandero...
          </div>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !emailVerified) {
    return (
      <Suspense fallback={<ModuleLoadingFallback fullScreen />}>
        <AuthScreen />
      </Suspense>
    );
  }

  const hasActiveOperation = Boolean(activeOrderId || checkoutOrderId);

  return (
    <Layout
      activeTab={effectiveTab}
      onTabChange={handleTabChange}
      conflictModalOpen={conflictOpen}
      setConflictModalOpen={setConflictOpen}
      hasActiveOperation={hasActiveOperation}
    >
      <Suspense fallback={<ModuleLoadingFallback />}>
        {effectiveTab === 'tables' && (
          <FloorPlanView
            onOpenOrder={setActiveOrderId}
            onOpenCheckout={setCheckoutOrderId}
            onNavigate={handleTabChange}
            onOpenConflicts={openConflicts}
          />
        )}
        {effectiveTab === 'products' && (
          <MenuManagerView onNavigate={handleTabChange} onOpenConflicts={openConflicts} />
        )}
        {effectiveTab === 'orders' && (
          <OrdersView
            onOpenOrder={setActiveOrderId}
            onQuickDirectOrder={handleQuickDirectOrder}
            onNavigate={handleTabChange}
            onOpenConflicts={openConflicts}
          />
        )}
        {effectiveTab === 'invoices' && (
          <InvoicesView onNavigate={handleTabChange} onOpenConflicts={openConflicts} />
        )}
        {effectiveTab === 'kitchen' && (
          <KitchenView onNavigate={handleTabChange} onOpenConflicts={openConflicts} />
        )}
        {effectiveTab === 'cash' && (
          <CashRegisterView onNavigate={handleTabChange} onOpenConflicts={openConflicts} />
        )}
        {effectiveTab === 'reports' && (
          <ReportsView onNavigate={handleTabChange} onOpenConflicts={openConflicts} />
        )}
        {effectiveTab === 'settings' && (
          <SettingsView onNavigate={handleTabChange} onOpenConflicts={openConflicts} />
        )}
        {effectiveTab === 'platform_admin' && isPlatformAdmin && (
          <PlatformAdminView onNavigate={handleTabChange} onOpenConflicts={openConflicts} />
        )}
      </Suspense>

      {activeOrderId && (
        <Suspense fallback={null}>
          <OrderPanelModal
            orderId={activeOrderId}
            onClose={closeOrderModal}
            onOpenCheckout={switchToCheckout}
          />
        </Suspense>
      )}

      {checkoutOrderId && (
        <Suspense fallback={null}>
          <CheckoutModal orderId={checkoutOrderId} onClose={closeCheckoutModal} />
        </Suspense>
      )}

      {needsOnboarding && !(effectiveTab === 'platform_admin' && isPlatformAdmin) && (
        <Suspense fallback={null}>
          <OnboardingModal
            onOpenPlatformAdmin={
              isPlatformAdmin ? () => handleTabChange('platform_admin') : undefined
            }
          />
        </Suspense>
      )}
    </Layout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ComanderoProvider>
        <ComanderoAppShell />
      </ComanderoProvider>
    </ErrorBoundary>
  );
}
