import React, { useState } from 'react';
import {
  BarChart3,
  ChefHat,
  ClipboardList,
  Coins,
  LayoutGrid,
  LogOut,
  Moon,
  ReceiptText,
  Settings,
  Sun,
  UtensilsCrossed,
} from 'lucide-react';
import { APP_CONFIG } from '../config/appConfig';
import { useComandero } from '../context/ComanderoContext';
import type { UserRole } from '../types/models';
import { ConflictModal } from './ConflictModal';
import { PWAInstallButton } from './PWAInstallButton';

export type NavTab =
  | 'tables'
  | 'products'
  | 'orders'
  | 'invoices'
  | 'kitchen'
  | 'cash'
  | 'reports'
  | 'settings';

interface NavItem {
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: UserRole[];
}

const SIDEBAR_ITEMS: NavItem[] = [
  { id: 'tables', label: 'Mesas', icon: LayoutGrid, roles: ['admin', 'mesero', 'cajero'] },
  { id: 'products', label: 'Menú', icon: UtensilsCrossed, roles: ['admin', 'mesero', 'cajero'] },
  { id: 'orders', label: 'Pedidos', icon: ClipboardList, roles: ['admin', 'mesero', 'cajero'] },
  { id: 'invoices', label: 'Facturas', icon: ReceiptText, roles: ['admin', 'cajero', 'mesero'] },
  { id: 'kitchen', label: 'Cocina', icon: ChefHat, roles: ['admin', 'cocina', 'mesero'] },
  { id: 'cash', label: 'Caja', icon: Coins, roles: ['admin', 'cajero'] },
  { id: 'reports', label: 'Reportes', icon: BarChart3, roles: ['admin', 'cajero'] },
  { id: 'settings', label: 'Ajustes', icon: Settings, roles: ['admin', 'mesero', 'cocina', 'cajero'] },
];

const MOBILE_BOTTOM_TABS: NavItem[] = [
  { id: 'tables', label: 'Mesas', icon: LayoutGrid, roles: ['admin', 'mesero', 'cajero', 'cocina'] },
  { id: 'products', label: 'Menú', icon: UtensilsCrossed, roles: ['admin', 'mesero', 'cajero', 'cocina'] },
  { id: 'orders', label: 'Pedidos', icon: ClipboardList, roles: ['admin', 'mesero', 'cajero', 'cocina'] },
  { id: 'invoices', label: 'Facturas', icon: ReceiptText, roles: ['admin', 'cajero', 'mesero', 'cocina'] },
];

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
  children: React.ReactNode;
}> = ({ activeTab, onTabChange, conflictModalOpen, setConflictModalOpen, children }) => {
  const { restaurant, role, userName, theme, setTheme, orders, outbox, signOutCloud } = useComandero();
  const [internalConflictOpen, setInternalConflictOpen] = useState(false);
  const isConflictOpen = conflictModalOpen ?? internalConflictOpen;
  const closeConflict = () => {
    if (setConflictModalOpen) setConflictModalOpen(false);
    else setInternalConflictOpen(false);
  };

  const visibleSidebar = SIDEBAR_ITEMS.filter((item) => item.roles.includes(role));
  const pendingKitchenCount = orders.filter(
    (o) => o.status === 'pending' || o.status === 'preparing'
  ).length;

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[#F6F2EA] dark:bg-[#161412] text-[#1C1917] dark:text-[#F4EFE6]">
      {/* PC & Tablet Left Sidebar */}
      <aside className="hidden md:flex md:w-56 lg:w-64 md:flex-col md:fixed md:inset-y-0 bg-[#EFEAE0] dark:bg-[#1E1B18] border-r border-[#E4DEC9] dark:border-[#2F2A25] no-print z-30">
        <div className="p-4 lg:p-5 flex items-center gap-3 border-b border-[#E4DEC9] dark:border-[#2F2A25]">
          {restaurant.logoDataUrl ? (
            <img
              src={restaurant.logoDataUrl}
              alt={restaurant.name}
              className="w-10 h-10 rounded-2xl object-cover border border-[#E4DEC9] dark:border-[#35302A]"
            />
          ) : (
            <div className="w-10 h-10 rounded-2xl bg-[#FFD768] flex items-center justify-center text-[#1C1917] font-bold text-lg shrink-0">
              C
            </div>
          )}
          <div className="min-w-0">
            <div className="text-base font-bold tracking-tight truncate">{APP_CONFIG.appName}</div>
            <div className="text-xs text-[#78716C] dark:text-[#A8A095] truncate">{restaurant.name}</div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {visibleSidebar.map((item, idx) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const showDivider =
              idx > 0 &&
              ['tables', 'products', 'orders', 'invoices'].includes(visibleSidebar[idx - 1].id) &&
              !['tables', 'products', 'orders', 'invoices'].includes(item.id);
            return (
              <React.Fragment key={item.id}>
                {showDivider && (
                  <div className="my-2 border-t border-[#E4DEC9] dark:border-[#2F2A25]" />
                )}
                <button
                  onClick={() => onTabChange(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-2xl text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#292521] text-[#1C1917] dark:text-[#F4EFE6] shadow-xs font-semibold'
                      : 'text-[#625B53] dark:text-[#BFB7AC] hover:bg-[#E7E1D5] dark:hover:bg-[#26221E]'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <span
                      className={`w-7 h-7 rounded-xl flex items-center justify-center ${
                        active ? 'bg-[#FFD768] text-[#1C1917]' : 'text-current'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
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
            <div className="text-xs text-[#6E675F] dark:text-[#A8A095] min-w-0">
              <div className="truncate font-semibold text-[#1C1917] dark:text-[#F4EFE6]">{userName}</div>
              <div>{ROLE_LABELS[role]}</div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
                aria-label="Cambiar tema"
                title="Cambiar tema"
                className="p-2 rounded-xl bg-white dark:bg-[#292521] border border-[#E4DEC9] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC]"
              >
                {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
              </button>
              <button
                onClick={() => {
                  if (outbox.length > 0) {
                    onTabChange('settings');
                  } else {
                    signOutCloud();
                  }
                }}
                aria-label="Cerrar sesión"
                title={outbox.length > 0 ? 'Tienes cambios sin sincronizar (revisar en Ajustes)' : 'Cerrar sesión'}
                className="p-2 rounded-xl bg-white dark:bg-[#292521] border border-[#E4DEC9] dark:border-[#35302A] text-[#991B1B] dark:text-rose-300"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
          <PWAInstallButton />
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 md:pl-56 lg:pl-64 pb-24 md:pb-8 min-w-0">
        <div className="max-w-[1440px] mx-auto px-4 pt-5 pb-4 sm:px-6 sm:pt-6">{children}</div>
      </main>

      {/* Mobile-Only Bottom Navigation (< 768px) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#1E1B18]/95 backdrop-blur border-t border-[#EBE6DC] dark:border-[#2F2A25] px-2 py-1.5 flex items-center justify-around no-print">
        {MOBILE_BOTTOM_TABS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onTabChange(item.id)}
              className="flex-1 min-w-0 max-w-[96px] flex flex-col items-center justify-center min-h-[48px] py-1 transition-colors"
            >
              <span
                className={`w-10 h-8 rounded-xl flex items-center justify-center transition-colors ${
                  active
                    ? 'bg-[#FFD768] text-[#1C1917]'
                    : 'text-[#78716C] dark:text-[#A8A095]'
                }`}
              >
                <Icon className="w-[18px] h-[18px]" />
              </span>
              <span
                className={`text-[11px] mt-0.5 ${
                  active
                    ? 'font-semibold text-[#1C1917] dark:text-[#F4EFE6]'
                    : 'font-medium text-[#78716C] dark:text-[#A8A095]'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      <ConflictModal open={isConflictOpen} onClose={closeConflict} />
    </div>
  );
};
