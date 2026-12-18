import { useQRSignal } from './hooks/useQRSignal';
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout, type NavTab } from './components/Layout';
import { ComanderoProvider, useComandero } from './context/ComanderoContext';
import { getAllowedTabsForRole, getDefaultTabForRole } from './utils/rbac';
import { normalizeNavigation, navigationPath, sameNavigation, type NavigationEntry, type NavigationSection } from './utils/navigationHistory';
import { isBillingOwnerAccount } from './utils/commercialAccess';

const PlanAccessGate = lazy(() =>
  import('./components/PlanAccessGate').then((m) => ({ default: m.PlanAccessGate }))
);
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
    accountSession,
    transferAccountSession,
    restaurant,
    entitlement,
    signOutCloud,
  } = useComandero();
  const qrSignal=useQRSignal();
  const [activeTab, setActiveTab] = useState<NavTab>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/platform-admin'
      ? 'platform_admin'
      : 'tables'
  );
  const [settingsSection,setSettingsSection]=useState<NavigationSection>('all');
  const navRef=useRef<NavigationEntry|null>(null);
  const [sessionTransferBusy,setSessionTransferBusy]=useState(false);
  const [sessionTransferError,setSessionTransferError]=useState('');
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

  const navigationReady=ready&&authReady&&Boolean(firebaseUser&&emailVerified);
  const uid=firebaseUser?.uid||'';
  const applyNavigation=useCallback((entry:NavigationEntry)=>{
    navRef.current=entry;
    setActiveTab(entry.tab);
    setSettingsSection(entry.section);
  },[]);
  useEffect(()=>{
    if(!navigationReady){navRef.current=null;return;}
    const initial=normalizeNavigation(window.history.state,uid,role,isPlatformAdmin,window.location.pathname==='/platform-admin'?'platform_admin':undefined);
    window.history.replaceState(initial,'',navigationPath(initial));
    applyNavigation(initial);
    const onPop=(event:PopStateEvent)=>{
      const entry=normalizeNavigation(event.state,uid,role,isPlatformAdmin);
      window.history.replaceState(entry,'',navigationPath(entry));
      setActiveOrderId(null);setCheckoutOrderId(null);setConflictOpen(false);
      applyNavigation(entry);
    };
    window.addEventListener('popstate',onPop);
    return()=>window.removeEventListener('popstate',onPop);
  },[navigationReady,uid,role,isPlatformAdmin,applyNavigation]);

  const navigate=useCallback((nextTab:NavTab,section:NavigationSection='all')=>{
    if(!navigationReady)return;
    const current=navRef.current??normalizeNavigation(window.history.state,uid,role,isPlatformAdmin,effectiveTab);
    const next=normalizeNavigation({comandero:true,uid,tab:nextTab,section},uid,role,isPlatformAdmin);
    if(sameNavigation(current,next))return;
    window.history.pushState(next,'',navigationPath(next));
    applyNavigation(next);
  },[navigationReady,uid,role,isPlatformAdmin,effectiveTab,applyNavigation]);
  const handleTabChange = useCallback((tab:NavTab)=>navigate(tab),[navigate]);
  const handleSettingsSectionChange=useCallback((section:NavigationSection)=>navigate('settings',section),[navigate]);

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

  const hasPaidEntitlement = entitlement.planTier !== 'free' || entitlement.adFreePermanent;
  const isBillingOwner = isBillingOwnerAccount({ role, restaurantId: restaurant.id, ownerId: restaurant.ownerId, uid: firebaseUser.uid });
  if((accountSession.mode==='active'||accountSession.mode==='finish_only')&&!isPlatformAdmin&&!hasPaidEntitlement){
    return <Suspense fallback={<ModuleLoadingFallback fullScreen />}><PlanAccessGate isOwner={isBillingOwner} /></Suspense>;
  }

  if(accountSession.mode==='subscription_suspended' && !isPlatformAdmin){
    return <Suspense fallback={<ModuleLoadingFallback fullScreen />}><PlanAccessGate isOwner={isBillingOwner} /></Suspense>;
  }

  // A newly registered owner can be blocked before the first restaurant session exists.
  // Show plan choices instead of the generic session error in that first-access state.
  if(accountSession.mode==='blocked' && !isPlatformAdmin && !hasPaidEntitlement && isBillingOwner){
    return <Suspense fallback={<ModuleLoadingFallback fullScreen />}><PlanAccessGate isOwner /></Suspense>;
  }

  if(accountSession.mode!=='active' && accountSession.mode!=='finish_only'){
    const conflict=accountSession.mode==='conflict';
    const restored=accountSession.mode==='access_restored';
    return <main className="min-h-screen flex items-center justify-center bg-[#F6F2EA] dark:bg-[#161412] p-6">
      <section className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#24211D] p-7 text-center shadow-sm space-y-4" role="alert">
        <svg viewBox="0 0 240 130" className="w-52 mx-auto" aria-hidden="true">
          <rect x="16" y="15" width="139" height="86" rx="10" fill="#A99A83"/><rect x="23" y="22" width="125" height="70" rx="5" fill="#F6ECDC"/>
          <path d="M76 101v12l-20 5h61l-21-5v-12" fill="#A99A83"/>
          <rect x="165" y="37" width="51" height="85" rx="10" fill="#776B58"/><rect x="170" y="44" width="41" height="65" rx="5" fill="#F6ECDC"/>
          <circle cx="87" cy="48" r="9" fill="#776B58"/><path d="M68 77a19 19 0 0 1 38 0" fill="#776B58"/>
          <path d="M121 62h65m-10-10 10 10-10 10" stroke="#BE7843" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
        </svg>
        <h1 className="text-xl font-bold text-[#1C1917] dark:text-white">{restored?'Ya tienes acceso':accountSession.mode==='member_revoked'?'Acceso revocado por el administrador':accountSession.mode==='subscription_suspended'?'Acceso temporalmente suspendido':conflict?'Tu cuenta está activa en otro dispositivo':accountSession.mode==='limit'?'Límite de transferencias alcanzado':accountSession.mode==='reauthenticate'?'Inicia sesión nuevamente':accountSession.mode==='slot_unavailable'?'Dispositivo no disponible':'Valida tu sesión'}</h1>
        <p className="text-sm text-[#625B53] dark:text-[#A8A095]">{restored?'El administrador ha restablecido tu acceso al restaurante. Conservas tu rol y tus datos.':accountSession.mode==='member_revoked'?'El administrador retiró tus permisos. Contacta con él para recuperar el acceso.':accountSession.mode==='subscription_suspended'?'Para ingresar con esta cuenta, el administrador de tu restaurante debe renovar su licencia Pro. Tu cuenta y tu rol se conservan.':conflict?'Solo puedes usar Comandero en un dispositivo a la vez. Si continúas aquí, se invalidará la autorización del otro equipo.':accountSession.mode==='limit'?'Alcanzaste el límite de cambios de dispositivo permitido en las últimas 24 horas.':accountSession.mode==='reauthenticate'?'Por seguridad, cierra sesión e inicia sesión nuevamente antes de transferir tu cuenta.':accountSession.mode==='slot_unavailable'?'No hay un cupo disponible o este dispositivo fue revocado. Consulta al administrador del restaurante.':'Conéctate a internet para verificar tu cuenta. Tus datos locales siguen guardados.'}</p>
        {restored&&<button className="w-full rounded-xl bg-[#FFD768] text-[#1C1917] font-bold p-3" onClick={()=>void transferAccountSession()}>Continuar</button>}
        {conflict&&<button disabled={sessionTransferBusy} className="w-full rounded-xl bg-[#FFD768] text-[#1C1917] font-bold p-3 disabled:opacity-50" onClick={async()=>{setSessionTransferBusy(true);setSessionTransferError('');try{await transferAccountSession();}catch{setSessionTransferError('No fue posible transferir la sesión. Inténtalo de nuevo.');}finally{setSessionTransferBusy(false);}}}>{sessionTransferBusy?'Verificando…':'Usar aquí'}</button>}
        {sessionTransferError&&<p className="text-sm text-red-600" role="alert">{sessionTransferError}</p>}
        <button className="w-full rounded-xl border border-[#A99A83] p-3 dark:text-white" onClick={()=>{if(window.confirm('¿Deseas cerrar sesión en Comandero?'))void signOutCloud();}}>Cancelar y cerrar sesión</button>
      </section>
    </main>;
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
      {qrSignal.unread&&effectiveTab!=='orders'&&<button type="button" className="w-full mb-3 rounded-xl bg-[#FFD768] text-[#1E1B18] p-3 text-sm font-semibold text-left" onClick={()=>{qrSignal.acknowledge();handleTabChange('orders');}}>Nueva solicitud de mesa · Ver pedidos</button>}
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
            qrSignal={qrSignal.eventId}
            onOpenOrder={setActiveOrderId}
            onQuickDirectOrder={handleQuickDirectOrder}
            onNavigate={handleTabChange}
            onOpenConflicts={openConflicts}
          />
        )}
        {effectiveTab === 'invoices' && (
          <InvoicesView onNavigate={handleTabChange} onOpenConflicts={openConflicts} onOpenCheckout={setCheckoutOrderId} />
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
          <SettingsView onNavigate={handleTabChange} onOpenConflicts={openConflicts} activeSection={settingsSection} onSectionChange={handleSettingsSectionChange} />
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
