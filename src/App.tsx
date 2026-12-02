import { useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { CashRegisterView } from './components/CashRegisterView';
import { CheckoutModal } from './components/CheckoutModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FloorPlanView } from './components/FloorPlanView';
import { InvoicesView } from './components/InvoicesView';
import { KitchenView } from './components/KitchenView';
import { Layout, type NavTab } from './components/Layout';
import { MenuManagerView } from './components/MenuManagerView';
import { OrderPanelModal } from './components/OrderPanelModal';
import { OrdersView } from './components/OrdersView';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { ComanderoProvider, useComandero } from './context/ComanderoContext';

function ComanderoAppShell() {
  const { ready, authReady, firebaseUser, emailVerified, role, createDirectOrder } = useComandero();
  const [activeTab, setActiveTab] = useState<NavTab>('tables');
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [checkoutOrderId, setCheckoutOrderId] = useState<string | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);

  if (!ready || !authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F2EA] dark:bg-[#161412]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-[#FFD768] flex items-center justify-center text-[#1C1917] font-bold text-xl">
            C
          </div>
          <div className="text-sm font-medium text-[#78716C] dark:text-[#A8A095]">
            Cargando Comandero...
          </div>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !emailVerified) {
    return <AuthScreen />;
  }

  // Ensure role-restricted tabs fallback cleanly if role changes
  const effectiveTab: NavTab =
    role === 'cocina' && !['tables', 'kitchen', 'settings', 'orders'].includes(activeTab)
      ? 'kitchen'
      : activeTab;

  const handleQuickDirectOrder = async (type: 'takeaway' | 'direct') => {
    const ord = await createDirectOrder(type);
    setActiveOrderId(ord.id);
  };

  const openConflicts = () => setConflictOpen(true);

  return (
    <Layout
      activeTab={effectiveTab}
      onTabChange={setActiveTab}
      conflictModalOpen={conflictOpen}
      setConflictModalOpen={setConflictOpen}
    >
      {effectiveTab === 'tables' && (
        <FloorPlanView
          onOpenOrder={(id) => setActiveOrderId(id)}
          onOpenCheckout={(id) => setCheckoutOrderId(id)}
          onNavigate={setActiveTab}
          onOpenConflicts={openConflicts}
        />
      )}
      {effectiveTab === 'products' && (
        <MenuManagerView onNavigate={setActiveTab} onOpenConflicts={openConflicts} />
      )}
      {effectiveTab === 'orders' && (
        <OrdersView
          onOpenOrder={(id) => setActiveOrderId(id)}
          onQuickDirectOrder={handleQuickDirectOrder}
          onNavigate={setActiveTab}
          onOpenConflicts={openConflicts}
        />
      )}
      {effectiveTab === 'invoices' && (
        <InvoicesView onNavigate={setActiveTab} onOpenConflicts={openConflicts} />
      )}
      {effectiveTab === 'kitchen' && (
        <KitchenView onNavigate={setActiveTab} onOpenConflicts={openConflicts} />
      )}
      {effectiveTab === 'cash' && (
        <CashRegisterView onNavigate={setActiveTab} onOpenConflicts={openConflicts} />
      )}
      {effectiveTab === 'reports' && (
        <ReportsView onNavigate={setActiveTab} onOpenConflicts={openConflicts} />
      )}
      {effectiveTab === 'settings' && (
        <SettingsView onNavigate={setActiveTab} onOpenConflicts={openConflicts} />
      )}

      <OrderPanelModal
        orderId={activeOrderId}
        onClose={() => setActiveOrderId(null)}
        onOpenCheckout={(id) => {
          setActiveOrderId(null);
          setCheckoutOrderId(id);
        }}
      />

      <CheckoutModal
        orderId={checkoutOrderId}
        onClose={() => setCheckoutOrderId(null)}
      />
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
