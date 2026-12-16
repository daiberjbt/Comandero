import type { CommercialConfig, LicenseCycle, PromotionConfig } from '../types/models';

export const DEFAULT_PROMOTIONS: PromotionConfig[] = [
  {
    id: 'promo_launch_quarterly',
    title: 'Trimestral Pro (-10%)',
    description: '3 meses de Plan Pro con 10% de descuento por pago anticipado.',
    planTier: 'pro',
    cycle: 'quarterly',
    discountPercent: 10,
    durationDays: 90,
    active: true,
  },
  {
    id: 'promo_launch_annual',
    title: 'Anual Pro (2 meses gratis)',
    description: '12 meses de Plan Pro pagando 10 meses.',
    planTier: 'pro',
    cycle: 'annual',
    discountPercent: 17,
    durationDays: 365,
    active: true,
  },
];

export const DEFAULT_COMMERCIAL_CONFIG: CommercialConfig = {
  currency: 'COP',
  freePlan: {
    tier: 'free',
    name: 'Plan Gratuito',
    priceCop: 0,
    maxDevices: 1,
    adFree: false,
    cloudSync: false,
    description: 'Mesas, carta, comandas, cocina, caja y reportes locales 100% offline con anuncios discretos.',
  },
  basicPlan: {
    tier: 'basic',
    name: 'Plan Básico',
    monthlyPriceCop: 19900,
    maxDevices: 1,
    monthlyDurationDays: 30,
    adFree: false,
    cloudSync: false,
    description: 'Todas las funciones operativas del plan anterior, en un dispositivo, con publicidad discreta.',
  },
  localAdFreePlan: {
    tier: 'local_ad_free',
    name: 'Local Sin Anuncios',
    priceCop: 30000,
    maxDevices: 1,
    adFree: true,
    cloudSync: false,
    description: 'Pago único para eliminar anuncios de forma permanente sin mensualidades.',
  },
  proPlan: {
    tier: 'pro',
    name: 'Plan Pro',
    monthlyPriceCop: 9900,
    quarterlyPriceCop: 26700,
    semiannualPriceCop: 50500,
    annualPriceCop: 99000,
    maxDevices: 5,
    monthlyDurationDays: 30,
    adFree: true,
    cloudSync: true,
    description: 'Hasta 5 dispositivos autorizados, usuarios por rol y sincronización operativa en la nube.',
  },
  gracePeriodHours: 72,
  offlineCheckMaxHours: 336,
  sessionFreeOfflineHours: 24,
  sessionPaidOfflineHours: 72,
  sessionTransfersPerDay: 2,
  defaultTrialDays: 14,
  expirationWarningDays: 5,
  promotions: DEFAULT_PROMOTIONS,
  updatedAtMs: 0,
};

export function resolveCycleDurationDays(
  cycle: LicenseCycle,
  cfg: CommercialConfig = DEFAULT_COMMERCIAL_CONFIG
): number | null {
  switch (cycle) {
    case 'monthly':
      return cfg.proPlan.monthlyDurationDays || 30;
    case 'quarterly':
      return 90;
    case 'semiannual':
      return 180;
    case 'annual':
      return 365;
    case 'promo':
      return cfg.defaultTrialDays || 14;
    case 'permanent':
      return null;
    default:
      return 30;
  }
}

export function resolveCycleAmountCop(
  planTier: 'basic' | 'local_ad_free' | 'pro',
  cycle: LicenseCycle,
  cfg: CommercialConfig = DEFAULT_COMMERCIAL_CONFIG
): number {
  if (planTier === 'local_ad_free') {
    return Math.max(0, Math.round(cfg.localAdFreePlan.priceCop));
  }
  if (planTier === 'basic') {
    return Math.max(0, Math.round(cfg.basicPlan.monthlyPriceCop));
  }
  switch (cycle) {
    case 'monthly':
      return Math.max(0, Math.round(cfg.proPlan.monthlyPriceCop));
    case 'quarterly':
      return Math.max(0, Math.round(cfg.proPlan.quarterlyPriceCop));
    case 'semiannual':
      return Math.max(0, Math.round(cfg.proPlan.semiannualPriceCop));
    case 'annual':
      return Math.max(0, Math.round(cfg.proPlan.annualPriceCop));
    case 'promo':
      return 0;
    case 'permanent':
      return Math.max(0, Math.round(cfg.proPlan.annualPriceCop));
    default:
      return Math.max(0, Math.round(cfg.proPlan.monthlyPriceCop));
  }
}

export function normalizeCommercialConfig(raw?: Partial<CommercialConfig> | null): CommercialConfig {
  if (!raw || typeof raw !== 'object') return DEFAULT_COMMERCIAL_CONFIG;
  return {
    currency: 'COP',
    freePlan: {
      ...DEFAULT_COMMERCIAL_CONFIG.freePlan,
      ...(raw.freePlan || {}),
      priceCop: 0,
      maxDevices: Math.max(1, Math.min(5, Math.round(Number(raw.freePlan?.maxDevices ?? 1)))),
    },
    basicPlan: {
      ...DEFAULT_COMMERCIAL_CONFIG.basicPlan,
      ...(raw.basicPlan || {}),
      monthlyPriceCop: Math.max(0, Math.round(Number(raw.basicPlan?.monthlyPriceCop ?? 19900))),
      maxDevices: 1,
      monthlyDurationDays: Math.max(1, Math.min(366, Math.round(Number(raw.basicPlan?.monthlyDurationDays ?? 30)))),
    },
    localAdFreePlan: {
      ...DEFAULT_COMMERCIAL_CONFIG.localAdFreePlan,
      ...(raw.localAdFreePlan || {}),
      priceCop: Math.max(0, Math.round(Number(raw.localAdFreePlan?.priceCop ?? 30000))),
      maxDevices: Math.max(1, Math.min(5, Math.round(Number(raw.localAdFreePlan?.maxDevices ?? 1)))),
    },
    proPlan: {
      ...DEFAULT_COMMERCIAL_CONFIG.proPlan,
      ...(raw.proPlan || {}),
      monthlyPriceCop: Math.max(0, Math.round(Number(raw.proPlan?.monthlyPriceCop ?? 9900))),
      quarterlyPriceCop: Math.max(0, Math.round(Number(raw.proPlan?.quarterlyPriceCop ?? 26700))),
      semiannualPriceCop: Math.max(0, Math.round(Number(raw.proPlan?.semiannualPriceCop ?? 50500))),
      annualPriceCop: Math.max(0, Math.round(Number(raw.proPlan?.annualPriceCop ?? 99000))),
      maxDevices: Math.max(1, Math.min(25, Math.round(Number(raw.proPlan?.maxDevices ?? 5)))),
      monthlyDurationDays: Math.max(1, Math.min(366, Math.round(Number(raw.proPlan?.monthlyDurationDays ?? 30)))),
    },
    gracePeriodHours: Math.max(0, Math.min(720, Math.round(Number(raw.gracePeriodHours ?? 72)))),
    offlineCheckMaxHours: Math.max(24, Math.min(2160, Math.round(Number(raw.offlineCheckMaxHours ?? 336)))),
    sessionFreeOfflineHours: Math.max(1, Math.min(24, Number.isFinite(Number(raw.sessionFreeOfflineHours)) ? Math.round(Number(raw.sessionFreeOfflineHours)) : 24)),
    sessionPaidOfflineHours: Math.max(1, Math.min(72, Number.isFinite(Number(raw.sessionPaidOfflineHours)) ? Math.round(Number(raw.sessionPaidOfflineHours)) : 72)),
    sessionTransfersPerDay: Math.max(1, Math.min(2, Number.isFinite(Number(raw.sessionTransfersPerDay)) ? Math.round(Number(raw.sessionTransfersPerDay)) : 2)),
    defaultTrialDays: Math.max(1, Math.min(90, Math.round(Number(raw.defaultTrialDays ?? 14)))),
    expirationWarningDays: Math.max(1, Math.min(30, Math.round(Number(raw.expirationWarningDays ?? 5)))),
    promotions: Array.isArray(raw.promotions)
      ? raw.promotions.slice(0, 12).map((p) => ({
          id: String(p.id || 'promo'),
          title: String(p.title || 'Promoción').slice(0, 80),
          description: String(p.description || '').slice(0, 200),
          planTier: p.planTier === 'local_ad_free' ? 'local_ad_free' : 'pro',
          cycle: p.cycle || 'monthly',
          discountPercent: Math.max(0, Math.min(100, Number(p.discountPercent || 0))),
          durationDays: typeof p.durationDays === 'number' ? Math.max(1, Math.round(p.durationDays)) : undefined,
          active: Boolean(p.active),
        }))
      : DEFAULT_PROMOTIONS,
    updatedAtMs: typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : Date.now(),
  };
}
