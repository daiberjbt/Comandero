import type { EffectiveEntitlementState, UserRole } from '../types/models';

/** New modules only; existing POS functions retain their current permissions. */
export const PRO_MODULES = [
  'inventory', 'recipes', 'purchases', 'expenses', 'business_dashboard',
  'business_insights', 'public_menu', 'qr_orders', 'kitchen_stations',
  'kitchen_timers', 'promotions', 'catalog_import', 'item_split',
  'advanced_printing', 'cash_denominations', 'operation_audit', 'advanced_reports',
  'receivables',
] as const;
export type ProModule = typeof PRO_MODULES[number];
export type ProModuleSettings = Partial<Record<ProModule, boolean>>;
export type ProSessionMode = 'active' | 'finish_only' | 'blocked';

const knownModules = new Set<string>(PRO_MODULES);
const operationalRoles: Partial<Record<ProModule, readonly UserRole[]>> = {
  qr_orders: ['admin', 'mesero', 'cajero'],
  kitchen_stations: ['admin', 'mesero', 'cocina'],
  kitchen_timers: ['admin', 'mesero', 'cocina'],
  item_split: ['admin', 'cajero'],
  advanced_printing: ['admin', 'mesero', 'cocina', 'cajero'],
  cash_denominations: ['admin', 'cajero'],
};
export function normalizeProModules(input: unknown): ProModuleSettings {
  const result: ProModuleSettings = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return result;
  for (const [key, value] of Object.entries(input)) {
    if (knownModules.has(key) && typeof value === 'boolean') result[key as ProModule] = value;
  }
  if (result.public_menu !== true) result.qr_orders = false;
  return result;
}

/** UI/local gate, never a substitute for trusted server and Firestore authorization. */
export function hasActiveProTerm(entitlement: EffectiveEntitlementState, nowMs = Date.now()): boolean {
  return entitlement.verified === true && entitlement.planTier === 'pro' &&
    entitlement.proSyncActive === true && !entitlement.clockTampered &&
    !entitlement.offlineExpired && !entitlement.inGracePeriod && !entitlement.proExpired &&
    Number.isSafeInteger(nowMs) && nowMs > 0 &&
    typeof entitlement.proExpiresAtMs === 'number' &&
    Number.isSafeInteger(entitlement.proExpiresAtMs) && entitlement.proExpiresAtMs > nowMs;
}

export function canUseProModule(input: {
  module: ProModule; settings: ProModuleSettings; entitlement: EffectiveEntitlementState;
  role: UserRole; sessionMode: ProSessionMode; nowMs?: number;
}): boolean {
  if (!knownModules.has(input.module) || input.sessionMode !== 'active' ||
      !hasActiveProTerm(input.entitlement, input.nowMs) ||
      !Object.hasOwn(input.settings, input.module) || input.settings[input.module] !== true) return false;
  if (input.module === 'qr_orders' && input.settings.public_menu !== true) return false;
  return (operationalRoles[input.module] ?? ['admin']).includes(input.role);
}
