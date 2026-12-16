import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  Building2,
  Check,
  Clock,
  Coins,
  Copy,
  KeyRound,
  Laptop,
  RefreshCw,
  Search,
  Settings2,
  Shield,
  ShieldCheck,
  Sparkles,
  Tag,
} from 'lucide-react';
import { useComandero } from '../context/ComanderoContext';
import type {
  CommercialConfig,
  LicenseCycle,
  PlatformAuditLogEntry,
  PlatformLicenseCodeSummary,
  PlatformPaymentRecord,
  PlatformRestaurantBillingSummary,
} from '../types/models';
import { formatCOP, formatDateTimeCO } from '../utils/currency';
import { normalizeCommercialConfig } from '../config/pricingConfig';
import { KpiHeaderRow } from './KpiHeaderRow';
import type { NavTab } from './Layout';

type AdminSubTab = 'restaurants' | 'codes' | 'pricing' | 'payments';

interface OverviewResponse {
  ok: boolean;
  commercialConfig: CommercialConfig;
  cursorMode?: boolean;
  nextCursor?: string | null;
  nextAuditCursor?: string | null;
  totals: {
    restaurants: number;
    proActive: number;
    adFreePermanent: number;
    unusedCodes: number;
    paymentsCount: number;
  } | null;
  pagination: {
    page: number;
    pageSize: number;
    totalRestaurants: number;
    totalCodes: number;
    totalPayments: number;
    totalAudits: number;
  };
  restaurants: PlatformRestaurantBillingSummary[];
  licenseCodes: PlatformLicenseCodeSummary[];
  payments: PlatformPaymentRecord[];
  auditLog: PlatformAuditLogEntry[];
}

export const PlatformAdminView: React.FC<{
  onNavigate?: (tab: NavTab) => void;
  onOpenConflicts?: () => void;
}> = ({ onNavigate, onOpenConflicts }) => {
  const { firebaseUser, isPlatformAdmin, refreshLicenseStatus } = useComandero();

  const [subTab, setSubTab] = useState<AdminSubTab>('restaurants');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [appliedSearch, setAppliedSearch] = useState('');
  const [cursors, setCursors] = useState<Record<number,{cursor:string; auditCursor:string}>>({1:{cursor:'',auditCursor:''}});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);

  // Code generation form
  const [genPlanTier, setGenPlanTier] = useState<'basic' | 'pro' | 'local_ad_free'>('pro');
  const [genCycle, setGenCycle] = useState<LicenseCycle>('monthly');
  const [genDurationDays, setGenDurationDays] = useState('');
  const [genGrantAdFree, setGenGrantAdFree] = useState(false);
  const [genMaxDevices, setGenMaxDevices] = useState('');
  const [genTargetRest, setGenTargetRest] = useState('*');
  const [genExpiryDays, setGenExpiryDays] = useState('30');
  const [genAmountCop, setGenAmountCop] = useState('');
  const [genQuantity, setGenQuantity] = useState('1');
  const [genNotes, setGenNotes] = useState('');
  const [generatedBatch, setGeneratedBatch] = useState<
    Array<{ rawCode: string; summary: PlatformLicenseCodeSummary }>
  >([]);
  const [copiedCodeIdx, setCopiedCodeIdx] = useState<number | null>(null);

  // Pricing editor state
  const [cfgDraft, setCfgDraft] = useState<CommercialConfig | null>(null);

  const loadOverview = useCallback(
    async (targetPage = page, queryText = appliedSearch) => {
      if (!firebaseUser || !isPlatformAdmin) return;
      setLoading(true);
      setError('');
      try {
        const idToken = await firebaseUser.getIdToken();
        const params = new URLSearchParams({
          q: queryText.trim(),
          page: String(targetPage),
          pageSize: '15',
          tab: subTab,
          cursor: cursors[targetPage]?.cursor || '',
          auditCursor: cursors[targetPage]?.auditCursor || '',
        });
        const res = await fetch(`/api/platform-admin/overview?${params.toString()}`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const data = (await res.json()) as OverviewResponse & { error?: string };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'No se pudo cargar la consola de plataforma.');
        }
        setOverview(data);
        setCfgDraft(normalizeCommercialConfig(data.commercialConfig));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error cargando consola');
      } finally {
        setLoading(false);
      }
    },
    [firebaseUser, isPlatformAdmin, page, appliedSearch, subTab, cursors]
  );

  useEffect(() => {
    loadOverview(page, appliedSearch);
  }, [loadOverview, page, appliedSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isPlatformAdmin) {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-8 text-center space-y-2">
        <Shield className="w-8 h-8 mx-auto text-[#991B1B]" />
        <h2 className="text-base font-bold">Acceso restringido</h2>
        <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
          Esta consola es exclusiva para el Administrador General de Comandero.
        </p>
      </div>
    );
  }

  const handleRestaurantAction = async (
    restaurantId: string,
    restaurantName: string,
    action: string,
    extra: { days?: number; maxDevices?: number; reason?: string } = {}
  ) => {
    if (!firebaseUser) return;
    setError('');
    setFeedback('');
    try {
      const idToken = await firebaseUser.getIdToken();
      const res = await fetch('/api/platform-admin/restaurants/license', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          restaurantId,
          restaurantName,
          action,
          ...extra,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || 'Acción rechazada');
      setFeedback(`Licencia de ${restaurantName} actualizada (${action}).`);
      await loadOverview(page, search);
      await refreshLicenseStatus().catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la licencia.');
    }
  };

  const handleAccountLifecycle = async (restaurantId: string, restaurantName: string, action: 'revoke_access' | 'delete' | 'restore' | 'reactivate') => {
    if (!firebaseUser) return;
    const labels = { revoke_access: 'revocar el acceso', delete: 'eliminar lógicamente', restore: 'restaurar', reactivate: 'reactivar' };
    if (!window.confirm(`¿Confirmas ${labels[action]} a ${restaurantName}? ${action === 'delete' ? 'Se conservarán sus datos, historial y pagos.' : ''}`)) return;
    if (action === 'delete') {
      const typed = window.prompt(`Para confirmar, escribe exactamente el nombre del cliente: ${restaurantName}`);
      if (typed !== restaurantName) { setFeedback('No se realizó la eliminación: el nombre no coincide.'); return; }
    }
    setError(''); setFeedback('');
    try {
      const idToken = await firebaseUser.getIdToken();
      const res = await fetch('/api/platform-admin/restaurants/lifecycle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ restaurantId, action }),
      });
      const data = await res.json() as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo actualizar el estado del cliente.');
      setFeedback(action === 'delete' ? 'Cliente eliminado lógicamente. Su información permanece conservada.' :
        action === 'revoke_access' ? 'Acceso del cliente y sus dispositivos revocado.' :
        'Acceso del cliente restaurado. Debe iniciar sesión y vincular nuevamente sus dispositivos.');
      await loadOverview(page, appliedSearch);
      await refreshLicenseStatus().catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el estado del cliente.');
    }
  };

  const handleGenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setError('');
    setFeedback('');
    try {
      const idToken = await firebaseUser.getIdToken();
      const res = await fetch('/api/platform-admin/codes/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          planTier: genPlanTier,
          cycle: genPlanTier === 'local_ad_free' ? 'permanent' : genPlanTier === 'basic' ? 'monthly' : genCycle,
          ...(genDurationDays ? { durationDays: Number(genDurationDays) } : {}),
          grantAdFreePermanent: genPlanTier === 'local_ad_free' || (genPlanTier !== 'basic' && genGrantAdFree),
          ...(genMaxDevices ? { maxDevices: Number(genMaxDevices) } : {}),
          targetRestaurantId: genTargetRest.trim() || '*',
          activationExpiryDays: genExpiryDays ? Number(genExpiryDays) : null,
          ...(genAmountCop ? { amountCop: Number(genAmountCop) } : {}),
          quantity: Math.max(1, Math.min(20, Number(genQuantity) || 1)),
          notes: genNotes.trim(),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        created?: Array<{ rawCode: string; summary: PlatformLicenseCodeSummary }>;
      };
      if (!res.ok || !data.ok || !data.created) {
        throw new Error(data.error || 'No se pudieron generar los códigos.');
      }
      setGeneratedBatch(data.created);
      setFeedback(`Se generaron ${data.created.length} código(s) seguros de un solo uso.`);
      await loadOverview(1, search);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error generando códigos');
    }
  };

  const handleRevokeCode = async (codeId: string) => {
    if (!firebaseUser) return;
    setError('');
    try {
      const idToken = await firebaseUser.getIdToken();
      const res = await fetch('/api/platform-admin/codes/revoke', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ codeId, reason: 'Revocado desde consola general' }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo revocar.');
      setFeedback('Código revocado.');
      await loadOverview(page, search);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error revocando código');
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !cfgDraft) return;
    setError('');
    setFeedback('');
    try {
      const idToken = await firebaseUser.getIdToken();
      const res = await fetch('/api/platform-admin/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(cfgDraft),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo guardar tarifas.');
      setFeedback('Tarifas, límites y promociones actualizados globalmente.');
      await loadOverview(page, search);
      await refreshLicenseStatus().catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error guardando configuración');
    }
  };

  const handleRevokeRestaurantDevice = async (restaurantId: string, deviceId: string, status: 'active' | 'revoked') => {
    if (!firebaseUser) return;
    setError('');
    try {
      const idToken = await firebaseUser.getIdToken();
      const res = await fetch('/api/licensing/devices/revoke', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ restaurantId, deviceId, status }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || 'Error actualizando dispositivo');
      setFeedback(`Dispositivo ${deviceId} actualizado.`);
      await loadOverview(page, search);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el dispositivo');
    }
  };

  const totalForCurrentTab = overview
    ? subTab === 'restaurants'
      ? overview.pagination.totalRestaurants
      : subTab === 'codes'
      ? overview.pagination.totalCodes
      : overview.pagination.totalPayments
    : 0;
  const totalPages = overview?.cursorMode ? page + (overview.nextCursor ? 1 : 0) : Math.max(1, Math.ceil(totalForCurrentTab / 15));

  return (
    <div className="space-y-6">
      <KpiHeaderRow
        title="Consola de Plataforma Comandero"
        subtitle="Gestión privada de licencias, códigos criptográficos, dispositivos autorizados y tarifas (sin acceso a pedidos ni ventas de restaurantes)."
        onNavigate={onNavigate}
        onOpenConflicts={onOpenConflicts}
        showKpis={false}
      />

      {overview?.totals && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-[#FFFBEB] dark:bg-[#2B2518] border border-[#F2E2BA] dark:border-[#493D22] p-4">
            <div className="text-[11px] font-semibold text-[#78530A] dark:text-amber-200">Restaurantes</div>
            <div className="text-2xl font-bold tabular-nums mt-1">{overview.totals.restaurants}</div>
          </div>
          <div className="rounded-2xl bg-[#DCEAD8] dark:bg-[#1E3325] border border-[#B7E1C4] dark:border-emerald-900 p-4">
            <div className="text-[11px] font-semibold text-[#166534] dark:text-emerald-200">Pro Activos</div>
            <div className="text-2xl font-bold tabular-nums mt-1">{overview.totals.proActive}</div>
          </div>
          <div className="rounded-2xl bg-[#E7DEFA] dark:bg-[#2B233D] border border-[#D4C5F5] dark:border-purple-900 p-4">
            <div className="text-[11px] font-semibold text-[#312847] dark:text-purple-200">Sin Anuncios Perm.</div>
            <div className="text-2xl font-bold tabular-nums mt-1">{overview.totals.adFreePermanent}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-4">
            <div className="text-[11px] font-semibold text-[#6E675F] dark:text-[#A8A095]">Códigos disponibles</div>
            <div className="text-2xl font-bold tabular-nums mt-1">{overview.totals.unusedCodes}</div>
          </div>
        </div>
      )}

      {overview?.cursorMode && <p className="text-xs text-[#6E675F]">Consulta paginada por registro. La búsqueda filtra la página actual; los totales globales no se calculan para evitar lecturas masivas. En pagos, la auditoría se muestra junto a la página de pagos.</p>}
      {/* Navigation & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'restaurants' as const, label: 'Restaurantes y dispositivos', icon: Building2 },
            { id: 'codes' as const, label: 'Códigos de licencia', icon: KeyRound },
            { id: 'pricing' as const, label: 'Tarifas y promociones', icon: Settings2 },
            { id: 'payments' as const, label: 'Pagos y auditoría', icon: Coins },
          ].map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSubTab(t.id);
                  setCursors({1:{cursor:'',auditCursor:''}});
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#1C1917] text-white dark:bg-[#FFD768] dark:text-[#1C1917]'
                    : 'bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-[#575049] dark:text-[#BFB7AC]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#78716C]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setPage(1);
                  setAppliedSearch(search);
                  setCursors({1:{cursor:'',auditCursor:''}});
                }
              }}
              placeholder={overview?.cursorMode ? 'Filtrar esta página...' : 'Buscar restaurante, código o ref...'}
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-white dark:bg-[#201D1A] text-xs"
            />
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => loadOverview(page, search)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#FFD768] text-[#1C1917] text-xs font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-[#FDECEC] dark:bg-rose-950/40 border border-[#FCA5A5] px-4 py-2.5 text-xs text-[#991B1B] dark:text-rose-200 font-medium">
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-xl bg-[#EBF7EE] dark:bg-emerald-950/40 border border-[#B7E1C4] px-4 py-2.5 text-xs text-[#166534] dark:text-emerald-200 font-medium">
          {feedback}
        </div>
      )}

      {/* 1. RESTAURANTES Y DISPOSITIVOS */}
      {subTab === 'restaurants' && overview && (
        <div className="space-y-3">
          {overview.restaurants.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-8 text-center text-xs text-[#6E675F]">
              No hay restaurantes registrados con el criterio actual.
            </div>
          ) : (
            overview.restaurants.map((rest) => (
              <div
                key={rest.restaurantId}
                className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-3 text-xs"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold">{rest.name}</span>
                      <span className="px-2 py-0.5 rounded-lg bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] font-mono text-[11px]">
                        {rest.restaurantId}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-[#6E675F] dark:text-[#A8A095]" title="Correo electrónico verificado del propietario">
                        <span aria-hidden="true">✉</span>
                        {rest.ownerEmail || 'Correo no registrado'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg font-semibold ${
                          rest.effectiveTier === 'pro'
                            ? 'bg-[#DCEAD8] text-[#166534]'
                            : rest.effectiveTier === 'local_ad_free'
                            ? 'bg-[#FFFBEB] text-[#92400E]'
                            : rest.effectiveTier === 'basic'
                            ? 'bg-[#E7DEFA] text-[#312847]'
                            : 'bg-[#F3EDE2] text-[#575049]'
                        }`}
                      >
                        {rest.effectiveTier === 'pro'
                          ? 'Plan Pro'
                          : rest.effectiveTier === 'local_ad_free'
                          ? 'Local Sin Anuncios'
                          : rest.effectiveTier === 'basic'
                          ? 'Plan Básico'
                          : 'Legado sin licencia'}
                      </span>
                      {rest.adFreePermanent && (
                        <span className="px-2 py-0.5 rounded-lg bg-[#EBF7EE] text-[#166534] font-semibold">
                          Sin anuncios permanente
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#6E675F] dark:text-[#A8A095] mt-1 flex flex-wrap gap-3">
                      <span>
                        Vence Pro:{' '}
                        <strong>
                          {rest.proExpiresAtMs ? formatDateTimeCO(rest.proExpiresAtMs) : 'Sin suscripción'}
                        </strong>
                      </span>
                      <span>
                        Dispositivos:{' '}
                        <strong>
                          {rest.activeDeviceCount} / {rest.maxDevices}
                        </strong>
                      </span>
                      {rest.legacyMigrated && <span>Migrado legado</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {rest.accountStatus === 'active' ? (
                      <>
                        <button type="button" onClick={() => handleAccountLifecycle(rest.restaurantId, rest.name, 'revoke_access')} className="px-2.5 py-1.5 rounded-xl bg-[#FDECEC] text-[#991B1B] font-semibold">Revocar acceso</button>
                        <button type="button" onClick={() => handleAccountLifecycle(rest.restaurantId, rest.name, 'delete')} className="px-2.5 py-1.5 rounded-xl border border-[#D6A5A5] text-[#991B1B] font-semibold">Eliminar cliente</button>
                      </>
                    ) : rest.accountStatus === 'deleted' ? (
                      <button type="button" onClick={() => handleAccountLifecycle(rest.restaurantId, rest.name, 'restore')} className="px-2.5 py-1.5 rounded-xl bg-[#DCEAD8] text-[#166534] font-semibold">Restaurar cliente</button>
                    ) : (
                      <button type="button" onClick={() => handleAccountLifecycle(rest.restaurantId, rest.name, 'reactivate')} className="px-2.5 py-1.5 rounded-xl bg-[#DCEAD8] text-[#166534] font-semibold">Reactivar acceso</button>
                    )}
                    {rest.accountStatus === 'active' && <>
                    <button type="button" onClick={() => { setGenTargetRest(rest.restaurantId); setSubTab('codes'); }} className="rounded-xl border px-3 py-2 font-semibold">Generar licencia</button>
                    <button
                      type="button"
                      onClick={() => handleRestaurantAction(rest.restaurantId, rest.name, 'extend_pro', { days: 30 })}
                      className="px-2.5 py-1.5 rounded-xl bg-[#FFD768] text-[#1C1917] font-semibold"
                    >
                      Pro +30d
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRestaurantAction(rest.restaurantId, rest.name, 'extend_pro', { days: 90 })}
                      className="px-2.5 py-1.5 rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] font-semibold"
                    >
                      Pro +90d
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRestaurantAction(rest.restaurantId, rest.name, 'assign_trial')}
                      className="px-2.5 py-1.5 rounded-xl bg-[#E7DEFA] text-[#312847] font-semibold"
                    >
                      Prueba gratuita
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleRestaurantAction(
                          rest.restaurantId,
                          rest.name,
                          rest.adFreePermanent ? 'revoke_ad_free' : 'grant_ad_free'
                        )
                      }
                      className="px-2.5 py-1.5 rounded-xl bg-[#DCEAD8] text-[#166534] font-semibold"
                    >
                      {rest.adFreePermanent ? 'Quitar Sin Anuncios' : 'Dar Sin Anuncios'}
                    </button>
                    {rest.proExpiresAtMs && !rest.proRevoked && (
                      <button
                        type="button"
                        onClick={() => handleRestaurantAction(rest.restaurantId, rest.name, 'revoke_pro')}
                        className="px-2.5 py-1.5 rounded-xl bg-[#FDECEC] text-[#991B1B] font-semibold"
                      >
                        Revocar Pro
                      </button>
                    )}
                    </>}
                  </div>
                </div>
                {rest.accountStatus !== 'active' && <div className="text-[11px] font-semibold text-[#991B1B]">{rest.accountStatus === 'deleted' ? 'Cliente eliminado lógicamente; datos conservados.' : 'Acceso revocado; el cliente no puede iniciar sesión.'}</div>}

                {rest.devices.length > 0 && (
                  <div className="pt-2 border-t border-[#F1ECE2] dark:border-[#2F2A25] grid grid-cols-1 md:grid-cols-2 gap-2">
                    {rest.devices.map((dev) => (
                      <div
                        key={dev.id}
                        className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate flex items-center gap-1.5">
                            <Laptop className="w-3.5 h-3.5 text-[#D99B16] shrink-0" />
                            <span>{dev.userName}</span>
                            {dev.role && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A]">
                                {dev.role}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#6E675F] truncate">
                            {dev.deviceLabel} · {dev.status === 'active' ? 'Activo' : 'Revocado'}
                          </div>
                        </div>
                        {rest.accountStatus === 'active' ? (
                          <button
                            type="button"
                            onClick={() =>
                              handleRevokeRestaurantDevice(
                                rest.restaurantId,
                                dev.id,
                                dev.status === 'active' ? 'revoked' : 'active'
                              )
                            }
                            className="px-2 py-1 rounded-lg bg-[#FDECEC] text-[#991B1B] text-[11px] font-semibold shrink-0"
                          >
                            {dev.status === 'active' ? 'Revocar' : 'Reactivar'}
                          </button>
                        ) : (
                          <span className="text-[10px] text-[#991B1B] shrink-0">Bloqueado por cliente</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* 2. CÓDIGOS DE LICENCIA CSPRNG */}
      {subTab === 'codes' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleGenerateCodes}
            className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-3 text-xs h-fit"
          >
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#D99B16]" />
              <span>Generar códigos seguros (CSPRNG)</span>
            </h3>

            <div>
              <label className="font-semibold block mb-1">Modalidad</label>
              <select
                value={genPlanTier}
                onChange={(e) => setGenPlanTier(e.target.value as 'basic' | 'pro' | 'local_ad_free')}
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              >
                <option value="basic">Plan Básico (mensual · 1 dispositivo)</option>
                <option value="pro">Plan Pro (sincronización + hasta 5 dispositivos)</option>
                <option value="local_ad_free">Plan Local Sin Anuncios (pago único)</option>
              </select>
            </div>

            {genPlanTier === 'pro' && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold block mb-1">Ciclo</label>
                  <select
                    value={genCycle}
                    onChange={(e) => setGenCycle(e.target.value as LicenseCycle)}
                    className="w-full px-2.5 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                  >
                    <option value="monthly">Mensual</option>
                    <option value="quarterly">Trimestral</option>
                    <option value="semiannual">Semestral</option>
                    <option value="annual">Anual</option>
                    <option value="promo">Promoción / Prueba</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold block mb-1">Días exactos (opc.)</label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={genDurationDays}
                    onChange={(e) => setGenDurationDays(e.target.value)}
                    placeholder="Auto"
                    className="w-full px-2.5 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="font-semibold block mb-1">Restaurante destino</label>
                <input
                  type="text"
                  value={genTargetRest}
                  onChange={(e) => setGenTargetRest(e.target.value)}
                  placeholder="* o rest_id"
                  className="w-full px-2.5 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] font-mono"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Vence para canje (días)</label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={genExpiryDays}
                  onChange={(e) => setGenExpiryDays(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="font-semibold block mb-1">Cantidad</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={genQuantity}
                  onChange={(e) => setGenQuantity(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Max disp.</label>
                <input
                  type="number"
                  min={1}
                  max={25}
                  value={genMaxDevices}
                  onChange={(e) => setGenMaxDevices(e.target.value)}
                  placeholder="Auto"
                  className="w-full px-2.5 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Valor COP</label>
                <input
                  type="number"
                  min={0}
                  value={genAmountCop}
                  onChange={(e) => setGenAmountCop(e.target.value)}
                  placeholder="Auto"
                  className="w-full px-2.5 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                />
              </div>
            </div>

            {genPlanTier === 'pro' && (
              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={genGrantAdFree}
                  onChange={(e) => setGenGrantAdFree(e.target.checked)}
                />
                <span>Incluir eliminación permanente de anuncios adicional</span>
              </label>
            )}

            <div>
              <label className="font-semibold block mb-1">Notas internas</label>
              <input
                type="text"
                maxLength={160}
                value={genNotes}
                onChange={(e) => setGenNotes(e.target.value)}
                placeholder="Ej: Pago Nequi restaurante El Roble"
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              />
            </div>

            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] font-bold"
            >
              Generar código(s)
            </button>

            {generatedBatch.length > 0 && (
              <div className="rounded-xl bg-[#FFFBEB] dark:bg-[#2B2518] border border-[#F2E2BA] p-3 space-y-2">
                <div className="font-bold text-[#92400E] dark:text-amber-200">
                  Códigos recién emitidos (copiar ahora, el servidor solo guarda el hash):
                </div>
                {generatedBatch.map((item, idx) => (
                  <div
                    key={item.summary.id}
                    className="flex items-center justify-between gap-2 bg-white dark:bg-[#201D1A] rounded-lg px-2.5 py-1.5 border border-[#E7DFD1] dark:border-[#35302A]"
                  >
                    <code className="font-mono font-bold text-[11px] break-all">{item.rawCode}</code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(item.rawCode);
                        setCopiedCodeIdx(idx);
                        window.setTimeout(() => setCopiedCodeIdx(null), 1800);
                      }}
                      className="px-2 py-1 rounded bg-[#FFD768] text-[#1C1917] text-[10px] font-bold shrink-0 inline-flex items-center gap-1"
                    >
                      {copiedCodeIdx === idx ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedCodeIdx === idx ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </form>

          <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold">Historial de códigos emitidos</h3>
            <div className="divide-y divide-[#F1ECE2] dark:divide-[#2F2A25]">
              {overview.licenseCodes.length === 0 ? (
                <p className="py-6 text-center text-[#6E675F]">Aún no hay códigos generados.</p>
              ) : (
                overview.licenseCodes.map((c) => (
                  <div key={c.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="font-mono font-bold">{c.codePreview}</code>
                        <span className="px-2 py-0.5 rounded bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] font-semibold">
                          {c.planTier === 'local_ad_free' ? 'Local Sin Anuncios' : c.planTier === 'basic' ? `Básico · ${c.cycle}` : `Pro · ${c.cycle}`}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded font-semibold ${
                            c.status === 'unused'
                              ? 'bg-[#DCEAD8] text-[#166534]'
                              : c.status === 'redeemed'
                              ? 'bg-[#E7DEFA] text-[#312847]'
                              : 'bg-[#FDECEC] text-[#991B1B]'
                          }`}
                        >
                          {c.status === 'unused'
                            ? 'Disponible'
                            : c.status === 'redeemed'
                            ? 'Canjeado'
                            : c.status === 'expired'
                            ? 'Vencido'
                            : 'Revocado'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#6E675F] mt-0.5">
                        Destino: <strong>{c.targetRestaurantId}</strong> · {formatCOP(c.amountCop)}
                        {c.redeemedRestaurantId ? ` · Usado por: ${c.redeemedRestaurantId}` : ''}
                        {c.notes ? ` · ${c.notes}` : ''}
                      </div>
                    </div>
                    {c.status === 'unused' && (
                      <button
                        type="button"
                        onClick={() => handleRevokeCode(c.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FDECEC] text-[#991B1B] font-semibold shrink-0"
                      >
                        <Ban className="w-3 h-3" />
                        <span>Revocar</span>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. TARIFAS Y PROMOCIONES */}
      {subTab === 'pricing' && cfgDraft && (
        <form
          onSubmit={handleSaveConfig}
          className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-5 text-xs"
        >
          <div>
            <h3 className="text-sm font-bold">Tarifas dinámicas y políticas de licencia</h3>
            <p className="text-[#6E675F] dark:text-[#A8A095]">
              Los cambios se reflejan automáticamente en los clientes sin valores rígidos en componentes.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="font-semibold block mb-1">Plan Básico Mensual (COP)</label>
              <input
                type="number"
                min={0}
                value={cfgDraft.basicPlan.monthlyPriceCop}
                onChange={(e) => setCfgDraft({
                  ...cfgDraft,
                  basicPlan: { ...cfgDraft.basicPlan, monthlyPriceCop: Number(e.target.value) },
                })}
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              />
              <p className="mt-1 text-[10px] text-[#6E675F]">1 dispositivo · cobro mensual · las compras anteriores conservan su precio.</p>
            </div>

            <div>
              <label className="font-semibold block mb-1">Local Sin Anuncios (COP único)</label>
              <input
                type="number"
                value={cfgDraft.localAdFreePlan.priceCop}
                onChange={(e) =>
                  setCfgDraft({
                    ...cfgDraft,
                    localAdFreePlan: { ...cfgDraft.localAdFreePlan, priceCop: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Plan Pro Mensual (COP)</label>
              <input
                type="number"
                value={cfgDraft.proPlan.monthlyPriceCop}
                onChange={(e) =>
                  setCfgDraft({
                    ...cfgDraft,
                    proPlan: { ...cfgDraft.proPlan, monthlyPriceCop: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Plan Pro Trimestral (COP)</label>
              <input
                type="number"
                value={cfgDraft.proPlan.quarterlyPriceCop}
                onChange={(e) =>
                  setCfgDraft({
                    ...cfgDraft,
                    proPlan: { ...cfgDraft.proPlan, quarterlyPriceCop: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Plan Pro Semestral (COP)</label>
              <input
                type="number"
                value={cfgDraft.proPlan.semiannualPriceCop}
                onChange={(e) =>
                  setCfgDraft({
                    ...cfgDraft,
                    proPlan: { ...cfgDraft.proPlan, semiannualPriceCop: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Plan Pro Anual (COP)</label>
              <input
                type="number"
                value={cfgDraft.proPlan.annualPriceCop}
                onChange={(e) =>
                  setCfgDraft({
                    ...cfgDraft,
                    proPlan: { ...cfgDraft.proPlan, annualPriceCop: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Máx. dispositivos Pro</label>
              <input
                type="number"
                min={1}
                max={25}
                value={cfgDraft.proPlan.maxDevices}
                onChange={(e) =>
                  setCfgDraft({
                    ...cfgDraft,
                    proPlan: { ...cfgDraft.proPlan, maxDevices: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Período de gracia (horas)</label>
              <input
                type="number"
                min={0}
                max={720}
                value={cfgDraft.gracePeriodHours}
                onChange={(e) =>
                  setCfgDraft({ ...cfgDraft, gracePeriodHours: Number(e.target.value) })
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Límite offline antes de revalidar (h)</label>
              <input
                type="number"
                min={24}
                max={2160}
                value={cfgDraft.offlineCheckMaxHours}
                onChange={(e) =>
                  setCfgDraft({ ...cfgDraft, offlineCheckMaxHours: Number(e.target.value) })
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              />
            </div>

            <div>
              <label className="font-semibold block mb-1">Días de prueba gratuita</label>
              <input
                type="number"
                min={1}
                max={90}
                value={cfgDraft.defaultTrialDays}
                onChange={(e) =>
                  setCfgDraft({ ...cfgDraft, defaultTrialDays: Number(e.target.value) })
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
              />
            </div>
          </div>

          <section className="pt-3 border-t border-[#EFE9DF] dark:border-[#35302A] space-y-3">
            <h3 className="font-bold">Seguridad de sesiones</h3>
            <p className="text-xs text-[#625B53] dark:text-[#A8A095]">Una sesión por usuario en todos los planes. Los cambios de equipo requieren confirmación y conservan los datos locales. Los ajustes se aplican a nuevas autorizaciones.</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {([
                ['sessionFreeOfflineHours','Horas offline · Gratuito',24,24],
                ['sessionPaidOfflineHours','Horas offline · Planes de pago',72,72],
                ['sessionTransfersPerDay','Transferencias cada 24 horas',2,2],
              ] as const).map(([key,label,fallback,max])=>(
                <div key={key}>
                  <label htmlFor={key} className="font-semibold block mb-1">{label}</label>
                  <input id={key} type="number" min={1} max={max} step={1} value={cfgDraft[key]??fallback} onChange={e=>setCfgDraft({...cfgDraft,[key]:Math.max(1,Math.min(max,Math.round(Number(e.target.value)||1)))})} className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"/>
                </div>
              ))}
            </div>
          </section>

          <div className="pt-3 border-t border-[#EFE9DF] dark:border-[#35302A] space-y-2.5">
            <div className="font-bold flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-[#D99B16]" />
              <span>Promociones visibles en planes</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {cfgDraft.promotions.map((promo, i) => (
                <div
                  key={promo.id}
                  className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">{promo.title}</span>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={promo.active}
                        onChange={(e) => {
                          const next = [...cfgDraft.promotions];
                          next[i] = { ...promo, active: e.target.checked };
                          setCfgDraft({ ...cfgDraft, promotions: next });
                        }}
                      />
                      <span>Activa</span>
                    </label>
                  </div>
                  <input
                    type="text"
                    value={promo.description}
                    onChange={(e) => {
                      const next = [...cfgDraft.promotions];
                      next[i] = { ...promo, description: e.target.value };
                      setCfgDraft({ ...cfgDraft, promotions: next });
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-white dark:bg-[#201D1A]"
                  />
                </div>
              ))}
            </div>
          </div>

          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] font-bold"
          >
            Guardar tarifas y configuración
          </button>
        </form>
      )}

      {/* 4. PAGOS Y AUDITORÍA */}
      {subTab === 'payments' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-3">
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#166534]" />
              <span>Pagos manuales Nequi / transferencia</span>
            </h3>
            <div className="divide-y divide-[#F1ECE2] dark:divide-[#2F2A25]">
              {overview.payments.length === 0 ? (
                <p className="py-6 text-center text-[#6E675F]">Sin pagos registrados aún.</p>
              ) : (
                overview.payments.map((p) => (
                  <div key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold truncate">
                        {p.restaurantId} · {p.planTier === 'local_ad_free' ? 'Local Sin Anuncios' : `Pro (${p.cycle})`}
                      </div>
                      <div className="text-[11px] text-[#6E675F]">
                        Ref: {p.nequiReference} {p.codePreview ? `· Cód: ${p.codePreview}` : ''} ·{' '}
                        {formatDateTimeCO(p.createdAtMs)}
                      </div>
                    </div>
                    <span className="font-bold tabular-nums shrink-0">{formatCOP(p.amountCop)}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-3">
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#D99B16]" />
              <span>Registro de auditoría</span>
            </h3>
            <div className="divide-y divide-[#F1ECE2] dark:divide-[#2F2A25]">
              {overview.auditLog.length === 0 ? (
                <p className="py-6 text-center text-[#6E675F]">Sin eventos recientes.</p>
              ) : (
                overview.auditLog.map((a) => (
                  <div key={a.id} className="py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{a.action.startsWith('legal_request_')?'Solicitud · '+({legal_request_refund:'Reembolso',legal_request_cancel:'Cancelación',legal_request_privacy:'Datos y soporte'}[a.action as 'legal_request_refund'|'legal_request_cancel'|'legal_request_privacy']||a.action):a.action}</span>
                      <span className="text-[11px] text-[#6E675F]">{formatDateTimeCO(a.createdAtMs)}</span>
                    </div>
                    <div className="text-[11px] text-[#575049] dark:text-[#BFB7AC]">{a.summary}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Pagination */}
      {subTab !== 'pricing' && overview && totalPages > 1 && (
        <div className="flex items-center justify-between text-xs pt-2">
          <span className="text-[#6E675F]">
            Página {page}{overview.cursorMode ? '' : ' de '+totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] disabled:opacity-40"
            >
              Anterior
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => { if (overview.cursorMode && overview.nextCursor) setCursors(old=>({...old,[page+1]:{cursor:overview.nextCursor!,auditCursor:overview.nextAuditCursor||''}})); setPage(p=>Math.min(totalPages,p+1)); }}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] disabled:opacity-40"
            >
              Siguiente
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
