import type { OrderStatus, TableStatus, UserRole } from '../types/models';

export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  open: ['open', 'pending', 'paid', 'cancelled'],
  pending: ['pending', 'preparing', 'paid', 'cancelled'],
  preparing: ['preparing', 'pending', 'ready', 'paid', 'cancelled'],
  ready: ['ready', 'pending', 'delivered', 'paid', 'cancelled'],
  delivered: ['delivered', 'pending', 'paid', 'cancelled'],
  paid: [],
  cancelled: [],
};

export function isTerminalOrderStatus(status: OrderStatus): boolean {
  return status === 'paid' || status === 'cancelled';
}

export function isValidOrderTransition(from: OrderStatus, to: OrderStatus): boolean {
  const allowed = ALLOWED_ORDER_TRANSITIONS[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

export function canRoleEditRestaurantConfig(role: UserRole): boolean {
  return role === 'admin';
}

export function canRoleManageFloorPlan(role: UserRole): boolean {
  return role === 'admin';
}

export function canRoleManageMenu(role: UserRole): boolean {
  return role === 'admin';
}

export function canRoleManageTeamOrDevices(role: UserRole): boolean {
  return role === 'admin';
}

export function canRoleImportBackup(role: UserRole): boolean {
  return role === 'admin';
}

export function canRoleEditOrderItems(role: UserRole): boolean {
  return role === 'admin' || role === 'mesero' || role === 'cajero';
}

export function canRoleSendToKitchen(role: UserRole): boolean {
  return role === 'admin' || role === 'mesero' || role === 'cajero';
}

export function canRoleAdvanceKitchenOrder(
  role: UserRole,
  fromStatus: OrderStatus,
  nextStatus: OrderStatus
): boolean {
  if (!['admin', 'mesero', 'cocina', 'cajero'].includes(role)) return false;
  if (isTerminalOrderStatus(fromStatus)) return false;
  if (role === 'cocina') {
    return (
      (fromStatus === 'pending' && nextStatus === 'preparing') ||
      (fromStatus === 'preparing' && nextStatus === 'ready') ||
      (fromStatus === 'ready' && nextStatus === 'delivered')
    );
  }
  if (role === 'mesero' && nextStatus === 'paid') return false;
  return isValidOrderTransition(fromStatus, nextStatus);
}

export function canRoleApplyDiscountOrTip(role: UserRole): boolean {
  return role === 'admin' || role === 'cajero';
}

export function canRoleRecordPayment(role: UserRole): boolean {
  return role === 'admin' || role === 'cajero';
}

export function canRoleManageCashRegister(role: UserRole): boolean {
  return role === 'admin' || role === 'cajero';
}

export function canRoleUpdateTableStatus(role: UserRole, nextStatus: TableStatus): boolean {
  if (role === 'admin' || role === 'mesero' || role === 'cajero') return true;
  if (role === 'cocina') {
    return nextStatus === 'preparing' || nextStatus === 'ready' || nextStatus === 'occupied';
  }
  return false;
}

export function canRoleCreateAdjustment(role: UserRole): boolean {
  return role === 'admin';
}

export type AppNavTab =
  | 'tables'
  | 'products'
  | 'orders'
  | 'invoices'
  | 'kitchen'
  | 'cash'
  | 'reports'
  | 'settings'
  | 'platform_admin';

export interface NavTabDefinition {
  id: AppNavTab;
  label: string;
  section: 'service' | 'operations';
  roles: readonly UserRole[];
}

export const NAV_TAB_CONFIG: readonly NavTabDefinition[] = [
  { id: 'tables', label: 'Mesas', section: 'service', roles: ['admin', 'mesero', 'cajero'] },
  { id: 'products', label: 'Menú', section: 'service', roles: ['admin', 'mesero'] },
  { id: 'orders', label: 'Pedidos', section: 'service', roles: ['admin', 'mesero', 'cajero'] },
  { id: 'invoices', label: 'Facturas', section: 'service', roles: ['admin', 'cajero'] },
  { id: 'kitchen', label: 'Cocina', section: 'operations', roles: ['admin', 'cocina', 'mesero'] },
  { id: 'cash', label: 'Caja', section: 'operations', roles: ['admin', 'cajero'] },
  { id: 'reports', label: 'Reportes', section: 'operations', roles: ['admin', 'cajero'] },
  {
    id: 'settings',
    label: 'Ajustes',
    section: 'operations',
    roles: ['admin', 'mesero', 'cocina', 'cajero'],
  },
];

export function getAllowedTabsForRole(role: UserRole): AppNavTab[] {
  return NAV_TAB_CONFIG.filter((item) => item.roles.includes(role)).map((item) => item.id);
}

export function getDefaultTabForRole(role: UserRole): AppNavTab {
  if (role === 'cocina') return 'kitchen';
  if (role === 'cajero') return 'cash';
  return 'tables';
}

