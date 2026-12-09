import { BrandIcon } from '../BrandIcon';
import React, { useState, useSyncExternalStore } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Copy,
  Info,
  KeyRound,
  Laptop,
  LogOut,
  PauseCircle,
  PlayCircle,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { useComandero } from '../../context/ComanderoContext';
import {
  getFirebaseMetricsSnapshot,
  resetFirebaseMetrics,
  subscribeFirebaseMetrics,
} from '../../services/firebaseMetrics';
import { friendlyError } from '../../utils/userFeedback';
import type { DeviceLinkRecord, RestaurantInvitation, UserRole } from '../../types/models';
import { formatDateTimeCO, formatCOP } from '../../utils/currency';

interface CloudSyncSectionProps {
  mode?: 'all' | 'team' | 'sync';
  onOpenSignOutWarning: () => void;
  onFeedback: (msg: string) => void;
  onOpenPlans: () => void;
}

export const CloudSyncSection: React.FC<CloudSyncSectionProps> = ({
  mode = 'all',
  onOpenSignOutWarning,
  onFeedback,
  onOpenPlans,
}) => {
  const {
    restaurant,
    role,
    isOnline,
    isCloudLinked,
    cloudSyncPaused,
    hasCloudRestaurantRecord,
    firebaseUser,
    outbox,
    failedOutboxOps,
    members,
    invitations,
    devices,
    entitlement,
    commercialConfig,
    deviceLimitError,
    syncBlockedByPlanReason,
    toggleCloudSyncPause,
    checkCloudLinkNow,
    retryPermanentOutbox,
    createAndMigrateCloudRestaurant,
    joinRestaurantWithInvite,
    createDeviceLinkQr,
    joinWithDeviceLinkCode,
    createInvite,
    revokeInvite,
    updateMemberRole,
    revokeDevice,
    syncNow,
  } = useComandero();

  const metrics = useSyncExternalStore(subscribeFirebaseMetrics, getFirebaseMetricsSnapshot);

  const [showAdvancedTech, setShowAdvancedTech] = useState(false);
  const [showCostDocs, setShowCostDocs] = useState(false);
  const [joinMode, setJoinMode] = useState<'qr' | 'manual'>('qr');
  const [joinLinkPayload, setJoinLinkPayload] = useState('');
  const [joinRestId, setJoinRestId] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('mesero');
  const [createdInvite, setCreatedInvite] = useState<RestaurantInvitation | null>(null);
  const [createdDeviceLink, setCreatedDeviceLink] = useState<DeviceLinkRecord | null>(null);
  const [deviceLinkQrDataUrl, setDeviceLinkQrDataUrl] = useState('');
  const [generatingQr, setGeneratingQr] = useState(false);
  const [checkingLink, setCheckingLink] = useState(false);
  const [retryingFailed, setRetryingFailed] = useState(false);
  const [deviceActionError, setDeviceActionError] = useState('');

  const isOwner=role==='admin'&&!!firebaseUser&&(restaurant.id.startsWith('local_')||restaurant.ownerId===firebaseUser.uid);
  const proAvailable = entitlement.proSyncActive && !entitlement.proExpired;
  const [showPremium, setShowPremium] = useState(false);
  const avgSyncMs =
    metrics.syncRunsCount > 0 ? Math.round(metrics.totalSyncDurationMs / metrics.syncRunsCount) : 0;

  const activeDevicesCount = devices.filter((d) => d.status === 'active').length;
  const showTeamBlock = mode === 'all' || mode === 'team';
  const showSyncBlock = mode === 'all' || mode === 'sync';

  return (
    <div className="space-y-6">
      {showPremium && isOwner && <div role="dialog" aria-modal="true" aria-label="Función premium" className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-2xl bg-[#FAF7F2] dark:bg-[#201D1A] p-5 space-y-3 shadow-xl">
          <h3 className="font-bold">Función exclusiva de Plan Pro</h3>
          <p className="text-sm">Vincula hasta {commercialConfig.proPlan.maxDevices} dispositivos, invita empleados y sincroniza tus pedidos.</p>
          <div className="rounded-xl border p-3 text-sm"><strong>{commercialConfig.proPlan.name} · {formatCOP(commercialConfig.proPlan.monthlyPriceCop)}/mes</strong><p>El plan Local Sin Anuncios ({formatCOP(commercialConfig.localAdFreePlan.priceCop)}, pago único) no incluye sincronización.</p></div>
          <button type="button" onClick={() => {setShowPremium(false); onOpenPlans();}} className="w-full rounded-xl bg-[#FFD768] text-[#1C1917] py-2 font-bold">Ver planes y activar</button>
          <button type="button" onClick={() => setShowPremium(false)} className="w-full rounded-xl border py-2 text-sm">Seguir usando mi plan</button>
        </div>
      </div>}
      {showTeamBlock && (
        <div className="comandero-settings-panel rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-5">
          <div>
            <h2 className="text-base font-bold comandero-section-heading"><BrandIcon kind="team" active/>{hasCloudRestaurantRecord && role !== 'admin' ? 'Mi equipo' : 'Dispositivos y equipo'}</h2>
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
              {hasCloudRestaurantRecord && role !== 'admin' ? `Perteneces al equipo de ${restaurant.name}. Tu perfil es ${role === 'mesero' ? 'Mesero' : role === 'cocina' ? 'Cocina' : 'Cajero'}. El administrador gestiona la suscripción y los dispositivos.` : 'Administra tu cuenta, invita meseros, cocina o cajeros y controla qué equipos tienen acceso.'}
            </p>
          </div>

          {firebaseUser ? (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] p-3.5 border border-[#E7DFD1] dark:border-[#35302A]">
                <div className="text-xs">
                  <div className="font-semibold text-sm">
                    {firebaseUser.displayName || firebaseUser.email}
                  </div>
                  <div className="text-[#6E675F] dark:text-[#A8A095]">
                    {firebaseUser.email} ·{' '}
                    {firebaseUser.emailVerified
                      ? 'Correo verificado'
                      : 'Pendiente verificación de correo'}
                  </div>
                  {firebaseUser.emailVerified && isOwner && (
                    <div className="text-[11px] font-mono mt-0.5 break-all">
                      Código del negocio: {restaurant.id.startsWith('local_') ? `acct_${firebaseUser.uid}` : restaurant.id}
                      <button type="button" className="ml-2 underline" onClick={async () => {try {await navigator.clipboard.writeText(restaurant.id.startsWith('local_') ? `acct_${firebaseUser.uid}` : restaurant.id); onFeedback('Código copiado.');} catch {onFeedback('No se pudo copiar el código.');}}}>Copiar</button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!hasCloudRestaurantRecord && firebaseUser.emailVerified && (
                    <button
                      type="button"
                      disabled={checkingLink || !isOnline}
                      onClick={async () => {
                        setCheckingLink(true);
                        try {
                          const found = await checkCloudLinkNow();
                          onFeedback(
                            found
                              ? 'Vínculo con tu negocio encontrado y activado.'
                              : 'Todavía no hay un negocio vinculado a tu cuenta. Puedes crear uno o usar un código de invitación.'
                          );
                        } finally {
                          setCheckingLink(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-xs font-medium disabled:opacity-50"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>{checkingLink ? 'Buscando...' : 'Buscar mi negocio'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onOpenSignOutWarning}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FDECEC] text-[#991B1B] text-xs font-semibold"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Cerrar sesión</span>
                  </button>
                </div>
              </div>

              {!hasCloudRestaurantRecord && firebaseUser.emailVerified && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-3">
                    <div className="font-semibold text-sm flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#D99B16]" />
                      <span>Activar respaldo en la nube</span>
                    </div>
                    <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                      Sube tus mesas, carta y pedidos guardados en este equipo para compartirlos con tu equipo.
                    </p>
                    <button
                      type="button"
                      onClick={async () => { if (!proAvailable) {setShowPremium(true); return;} try {await createAndMigrateCloudRestaurant();} catch (err) {onFeedback(friendlyError(err, 'No pudimos subir tu restaurante a la nube. Tus datos locales se conservan. Inténtalo nuevamente.'));} }}
                      className="w-full py-2.5 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] text-xs font-semibold"
                    >
                      Subir "{restaurant.name}" a la nube
                    </button>
                  </div>

                  <div className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-sm flex items-center gap-2">
                        <KeyRound className="w-4 h-4 text-[#D99B16]" />
                        <span>Unirme a un restaurante existente</span>
                      </div>
                      <div className="inline-flex rounded-lg bg-[#FAF7F2] dark:bg-[#26221E] p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setJoinMode('qr')}
                          className={`px-2 py-1 rounded-md font-semibold ${
                            joinMode === 'qr' ? 'bg-[#FFD768] text-[#1C1917]' : 'text-[#6E675F]'
                          }`}
                        >
                          Código QR / LNK
                        </button>
                        <button
                          type="button"
                          onClick={() => setJoinMode('manual')}
                          className={`px-2 py-1 rounded-md font-semibold ${
                            joinMode === 'manual' ? 'bg-[#FFD768] text-[#1C1917]' : 'text-[#6E675F]'
                          }`}
                        >
                          Manual (INV)
                        </button>
                      </div>
                    </div>

                    {joinMode === 'qr' ? (
                      <div className="space-y-2">
                        <p className="text-[11px] text-[#6E675F] dark:text-[#A8A095]">
                          Ingresa el código temporal de vinculación (<code>LNK-...</code>) o el texto del QR generado en el dispositivo principal (distinto al código de licencia comercial).
                        </p>
                        <input
                          type="text"
                          value={joinLinkPayload}
                          onChange={(e) => setJoinLinkPayload(e.target.value)}
                          placeholder="Código temporal LNK-... o contenido QR"
                          className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            setJoinError('');
                            try {
                              await joinWithDeviceLinkCode(joinLinkPayload);
                              onFeedback('Dispositivo vinculado correctamente al restaurante.');
                            } catch (err) {
                              setJoinError(friendlyError(err, 'No pudimos vincular este dispositivo. Revisa el código de invitación.'));
                            }
                          }}
                          className="w-full py-2.5 rounded-xl bg-[#1E1B18] text-white text-xs font-semibold"
                        >
                          Vincular este dispositivo
                        </button>
                        {joinError && <p className="text-xs text-rose-700">{joinError}</p>}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={joinRestId}
                          onChange={(e) => setJoinRestId(e.target.value)}
                          placeholder="Código del restaurante (ej: rest_abc123)"
                          className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
                        />
                        <input
                          type="text"
                          value={joinCode}
                          onChange={(e) => setJoinCode(e.target.value)}
                          placeholder="Código de invitación (ej: INV_XYZ123)"
                          className="w-full px-3 py-2 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            setJoinError('');
                            try {
                              await joinRestaurantWithInvite(joinRestId, joinCode);
                            } catch (err) {
                              setJoinError(friendlyError(err, 'No pudimos unirte al restaurante. Verifica la invitación.'));
                            }
                          }}
                          className="w-full py-2.5 rounded-xl bg-[#1E1B18] text-white text-xs font-semibold"
                        >
                          Vincular dispositivo
                        </button>
                        {joinError && <p className="text-xs text-rose-700">{joinError}</p>}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {deviceLimitError && (
                <div className="rounded-xl bg-[#FDECEC] dark:bg-rose-950/35 border border-[#FCA5A5] p-3.5 text-xs text-[#991B1B] dark:text-rose-200 space-y-1">
                  <div className="font-bold">Límite de dispositivos alcanzado ({deviceLimitError.activeCount} / {deviceLimitError.maxDevices})</div>
                  <div>Solicita al administrador liberar un dispositivo que ya no se utilice.</div>
                </div>
              )}

              {!proAvailable && isOwner && <button type="button" onClick={() => setShowPremium(true)} className="w-full rounded-xl border border-[#E7DFD1] p-3 text-sm font-semibold text-left">Invitar empleados o vincular otro dispositivo · Plan Pro</button>}
              {/* Team Invitations & Role Management (Admin) */}
              {isCloudLinked && role==='admin' && proAvailable && (
                <div className="rounded-xl border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="font-semibold text-sm flex items-center gap-2">
                      <Users className="w-4 h-4 text-[#D99B16]" />
                      <span>Equipo e invitaciones</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Rol para la invitación"
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.target.value as UserRole)}
                        className="px-2.5 py-1.5 rounded-xl border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412] text-xs"
                      >
                        <option value="mesero">Mesero</option>
                        <option value="cocina">Cocina</option>
                        <option value="cajero">Cajero</option>
                        
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          try { const inv = await createInvite(inviteRole); setCreatedInvite(inv); } catch (err) {setDeviceActionError(friendlyError(err, 'No pudimos crear la invitación. Inténtalo nuevamente.'));}
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F5B82E] text-[#1E1B18] text-xs font-semibold shrink-0"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Generar invitación</span>
                      </button>
                      <button
                        type="button"
                        disabled={generatingQr}
                        onClick={async () => {
                          setDeviceActionError('');
                          setGeneratingQr(true);
                          try {
                            const link = await createDeviceLinkQr(inviteRole);
                            const qrUrl = await QRCode.toDataURL(link.qrPayload, {
                              margin: 1,
                              width: 220,
                            });
                            setCreatedDeviceLink(link);
                            setDeviceLinkQrDataUrl(qrUrl);
                          } catch (err) {
                            setDeviceActionError(
                              friendlyError(err, 'No pudimos crear el código para vincular el dispositivo.')
                            );
                          } finally {
                            setGeneratingQr(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1C1917] text-white dark:bg-[#FFD768] dark:text-[#1C1917] text-xs font-semibold shrink-0 disabled:opacity-50"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>{generatingQr ? 'Generando QR...' : 'Vincular con QR (15 min)'}</span>
                      </button>
                    </div>
                  </div>

                  {createdDeviceLink && (
                    <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E6E0D4] dark:border-[#35302A] p-4 flex flex-col sm:flex-row items-center gap-4 text-xs">
                      {deviceLinkQrDataUrl && (
                        <div className="p-2 rounded-xl bg-white border border-[#E6E0D4] shrink-0">
                          <img
                            src={deviceLinkQrDataUrl}
                            alt="Código QR temporal para vincular dispositivo"
                            className="w-36 h-36 object-contain"
                          />
                        </div>
                      )}
                      <div className="space-y-2 min-w-0 flex-1">
                        <div className="font-bold text-[#1C1917] dark:text-[#F4EFE6]">
                          Código temporal de vinculación de dispositivo (un solo uso · 15 min)
                        </div>
                        <p className="text-[11px] text-[#6E675F] dark:text-[#A8A095]">
                          Rol asignado: <strong>{createdDeviceLink.role}</strong> · Código:{' '}
                          <code className="font-mono font-bold">{createdDeviceLink.linkCode}</code> · Vence:{' '}
                          {formatDateTimeCO(createdDeviceLink.expiresAtMs)}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(createdDeviceLink.linkCode);
                              onFeedback('Código temporal LNK copiado.');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FFD768] text-[#1C1917] font-semibold"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Copiar código LNK</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(createdDeviceLink.qrPayload);
                              onFeedback('Contenido QR copiado.');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E6E0D4] dark:border-[#35302A] font-medium"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Copiar JSON QR</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {createdInvite && (
                    <div className="rounded-xl bg-[#FDF6E7] dark:bg-[#2B2518] border border-[#F2E2BA] p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="break-all">
                        Invitación para <strong>{createdInvite.role}</strong> · Código del negocio:{' '}
                        <code className="font-mono font-bold">{restaurant.id}</code> · Invitación:{' '}
                        <code className="font-mono font-bold">{createdInvite.code}</code>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          navigator.clipboard?.writeText(
                            `Restaurante: ${restaurant.id}\nCódigo: ${createdInvite.code}`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white text-[#1E1B18] font-medium shrink-0 self-start sm:self-auto"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copiar datos</span>
                      </button>
                    </div>
                  )}

                  {isOwner&&members.some(m=>m.uid!==restaurant.ownerId&&m.role==='admin')&&(
                    <p className="text-xs text-[#6E675F] dark:text-[#BFB7AC]">Si tenías administradores antes de esta actualización, conserva solo uno y confirma su asignación. No se eliminan sus cuentas ni sus datos.</p>
                  )}
                  {members.length>0&&<p className="text-xs font-semibold">Cuentas activas: {members.filter(m=>m.status==='active').length} / 5 (incluye al propietario)</p>}
                  {members.length > 0 && (
                    <div className="divide-y divide-[#F1ECE2] dark:divide-[#2F2A25] text-xs">
                      {members.map((m) => (
                        <div key={m.uid} className="py-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{m.displayName}</div>
                            <div className="text-[11px] text-[#6E675F]">
                              {m.uid===restaurant.ownerId?'Propietario · ':m.role==='admin'?'Administrador delegado · ':''}Estado: {m.status === 'active' ? 'Activo' : 'Revocado'}
                            </div>
                          </div>
                          {m.uid !== firebaseUser.uid && m.uid !== restaurant.ownerId && (isOwner||m.role!=='admin') && (
                            <div className="flex items-center gap-2">
                              <select
                                aria-label={`Rol de ${m.displayName}`}
                                value={m.role}
                                onChange={(e) =>
                                  updateMemberRole(m.uid, e.target.value as UserRole, m.status)
                                }
                                className="px-2 py-1 rounded-lg border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]"
                              >
                                <option value="mesero">Mesero</option>
                                <option value="cocina">Cocina</option>
                                <option value="cajero">Cajero</option>
                                {isOwner&&(m.role==='admin'||!members.some(other=>other.uid!==restaurant.ownerId&&other.uid!==m.uid&&other.role==='admin'))&&<option value="admin">Administrador delegado</option>}
                              </select>
                              {isOwner&&m.role==='admin'&&m.status==='active'&&!members.some(other=>other.uid!==restaurant.ownerId&&other.uid!==m.uid&&other.role==='admin')&&(
                                <button type="button" className="px-2.5 py-1 rounded-lg bg-[#FAF7F2] dark:bg-[#35302A] font-medium" onClick={async()=>{setDeviceActionError('');try{await updateMemberRole(m.uid,'admin','active');}catch(err){setDeviceActionError(friendlyError(err,'No pudimos confirmar la asignación.'));}}}>Confirmar delegado</button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  updateMemberRole(
                                    m.uid,
                                    m.role,
                                    m.status === 'active' ? 'revoked' : 'active'
                                  )
                                }
                                className="px-2.5 py-1 rounded-lg bg-[#FDECEC] text-[#991B1B] font-medium"
                              >
                                {m.status === 'active' ? 'Revocar' : 'Reactivar'}
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {invitations.filter((i) => i.status === 'pending').length > 0 && (
                    <div className="pt-3 border-t border-[#F1ECE2] dark:border-[#2F2A25] space-y-2 text-xs">
                      <div className="font-semibold text-[#575049] dark:text-[#BFB7AC]">
                        Invitaciones activas (vencen en 48 horas, un solo uso)
                      </div>
                      <div className="divide-y divide-[#F1ECE2] dark:divide-[#2F2A25]">
                        {invitations
                          .filter((i) => i.status === 'pending')
                          .map((inv) => {
                            const expired = Boolean(inv.expiresAtMs && inv.expiresAtMs <= Date.now());
                            return (
                              <div key={inv.code} className="py-2 flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <code className="font-mono font-bold">{inv.code}</code>
                                  <div className="text-[11px] text-[#6E675F]">
                                    Rol: {inv.role} ·{' '}
                                    {expired
                                      ? 'Vencida'
                                      : inv.expiresAtMs
                                      ? `Vence: ${formatDateTimeCO(inv.expiresAtMs)}`
                                      : 'Vigente'}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => revokeInvite(inv.code)}
                                  className="px-2.5 py-1 rounded-lg bg-[#FDECEC] text-[#991B1B] font-medium shrink-0"
                                >
                                  Revocar
                                </button>
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  )}

                  <div className="pt-3 border-t border-[#F1ECE2] dark:border-[#2F2A25] space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-[#575049] dark:text-[#BFB7AC] flex items-center gap-1.5">
                        <Laptop className="w-3.5 h-3.5 text-[#D99B16]" />
                        <span>Dispositivos vinculados</span>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-lg bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] font-bold tabular-nums">
                        {activeDevicesCount} / {entitlement.maxDevices} autorizados
                      </span>
                    </div>

                    {deviceActionError && (
                      <div className="rounded-lg bg-[#FDECEC] text-[#991B1B] px-3 py-2 text-[11px] font-medium">
                        {deviceActionError}
                      </div>
                    )}

                    {devices.length > 0 && (
                      <div className="divide-y divide-[#F1ECE2] dark:divide-[#2F2A25]">
                        {devices.map((dev) => (
                          <div key={dev.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold truncate flex items-center gap-1.5">
                                <span>{dev.userName} · {dev.deviceLabel}</span>
                                {dev.role && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] text-[10px]">
                                    {dev.role}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[#6E675F]">
                                Estado: {dev.status === 'active' ? 'Activo' : 'Revocado'} · Última actividad:{' '}
                                {formatDateTimeCO(dev.lastSeenAtMs)}
                              </div>
                            </div>
                            {(isOwner||(dev.uid!==restaurant.ownerId&&dev.uid!==firebaseUser.uid&&dev.role!=='admin'&&!members.some(m=>m.uid===dev.uid&&m.role==='admin')))&&<button
                              type="button"
                              onClick={async () => {
                                setDeviceActionError('');
                                try {
                                  await revokeDevice(
                                    dev.id,
                                    dev.status === 'active' ? 'revoked' : 'active'
                                  );
                                } catch (err) {
                                  setDeviceActionError(
                                    friendlyError(err, 'No pudimos actualizar el dispositivo. Inténtalo nuevamente.')
                                  );
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#FDECEC] text-[#991B1B] font-medium shrink-0"
                            >
                              {dev.status === 'active' ? 'Revocar dispositivo' : 'Reactivar'}
                            </button>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
              Estás operando únicamente en este dispositivo. Inicia sesión en la nube si deseas conectar varios dispositivos.
            </p>
          )}
        </div>
      )}

      {showSyncBlock && (
        <div className="comandero-settings-panel rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <img src="/assets/comandero-sync-detail.png" alt="" width={56} height={56} className="w-14 h-14 shrink-0 object-contain" decoding="async" />
              <div>
                <h2 className="text-base font-bold">Sincronización</h2>
                <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">
                  {cloudSyncPaused
                    ? 'Pausada: todo funciona en este dispositivo sin gastar conexión ni nube.'
                    : hasCloudRestaurantRecord
                    ? 'Activa: comparte mesas, comandas y cobros entre los dispositivos de tu equipo.'
                    : 'Funcionando en este dispositivo: cuando quieras puedes conectar varios equipos.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hasCloudRestaurantRecord && (
                <button
                  type="button"
                  onClick={toggleCloudSyncPause}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium ${
                    cloudSyncPaused
                      ? 'bg-[#EBF7EE] border-[#86EFAC] text-[#166534]'
                      : 'bg-white dark:bg-[#201D1A] border-[#E7DFD1] dark:border-[#35302A]'
                  }`}
                >
                  {cloudSyncPaused ? (
                    <>
                      <PlayCircle className="w-3.5 h-3.5" />
                      <span>Reanudar conexión</span>
                    </>
                  ) : (
                    <>
                      <PauseCircle className="w-3.5 h-3.5" />
                      <span>Pausar conexión</span>
                    </>
                  )}
                </button>
              )}

              {isCloudLinked && (
                <button
                  type="button"
                  onClick={syncNow}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FFD768] hover:bg-[#F5C64A] text-[#1C1917] text-xs font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Guardar cambios ahora</span>
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="text-[#575049] dark:text-[#BFB7AC]">
              {syncBlockedByPlanReason
                ? syncBlockedByPlanReason
                : !isOnline
                ? 'Sin internet en este momento: tus pedidos y cobros siguen guardándose aquí y se subirán al volver la señal.'
                : outbox.length > 0
                ? `Tienes ${outbox.length} cambio(s) esperando para guardarse en la nube.`
                : isCloudLinked
                ? 'Todo está guardado y al día entre tus dispositivos.'
                : 'Todos tus datos están guardados en este dispositivo.'}
            </span>
          </div>

          {failedOutboxOps.length > 0 && (
            <div className="rounded-xl bg-[#FDECEC] dark:bg-rose-950/30 border border-[#FCA5A5] dark:border-rose-900 p-3.5 text-xs space-y-2 text-[#991B1B] dark:text-rose-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {failedOutboxOps.length}{' '}
                    {failedOutboxOps.length === 1
                      ? 'cambio pendiente no pudo enviarse'
                      : 'cambios pendientes no pudieron enviarse'}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={retryingFailed || !isOnline || !isCloudLinked}
                  onClick={async () => {
                    setRetryingFailed(true);
                    try {
                      await retryPermanentOutbox();
                      onFeedback('Cambios reenviados para guardarse en la nube.');
                    } finally {
                      setRetryingFailed(false);
                    }
                  }}
                  className="px-3 py-1 rounded-lg bg-[#991B1B] text-white font-semibold disabled:opacity-40"
                >
                  {retryingFailed ? 'Reintentando...' : 'Reintentar ahora'}
                </button>
              </div>
              <div className="space-y-1 text-[11px]">
                {failedOutboxOps.slice(0, 4).map((op) => (
                  <div key={op.id} className="truncate">
                    • {friendlyError(op.permanentReason || op.lastError, 'No pudimos guardar un cambio. Reintenta el envío.')}
                  </div>
                ))}
              </div>
            </div>
          )}

          {showAdvancedTech && failedOutboxOps.length > 0 && (
            <div className="rounded-xl border p-3 text-xs space-y-2">
              <strong>Diagnóstico de cambios pendientes</strong>
              {failedOutboxOps.map(op => <div key={op.id} className="break-words">{op.entityType} · {op.meta?.kind || op.action} · {op.diagnosticStage || 'sin diagnóstico previo'} · {op.diagnosticCode || 'pendiente de reintento'} · {op.entityId}</div>)}
            </div>
          )}
          {/* Collapsible Advanced Technical Details */}
          <div className="pt-1 border-t border-[#EFE9DF] dark:border-[#35302A]">
            <button
              type="button"
              onClick={() => setShowAdvancedTech(!showAdvancedTech)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6E675F] dark:text-[#A8A095] hover:text-[#1C1917] dark:hover:text-[#F4EFE6]"
            >
              {showAdvancedTech ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
              <span>Detalles técnicos avanzados</span>
            </button>

            {showAdvancedTech && (
              <div className="mt-3 space-y-3">
                <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-[#1E1B18] dark:text-[#F4EFE6] flex items-center gap-1.5">
                        <Activity className="w-3.5 h-3.5 text-[#166534] dark:text-emerald-400" />
                        <span>Telemetría de sesión en Firestore (0 escrituras extra)</span>
                      </div>
                      <div className="text-[11px] text-[#6E675F] dark:text-[#A8A095]">
                        Estado:{' '}
                        <strong>{metrics.cloudEnabled ? 'Nube activa' : 'Solo local'}</strong>
                        {metrics.activeRole ? ` · Rol: ${metrics.activeRole}` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCostDocs(!showCostDocs)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-[11px] font-medium"
                      >
                        <Info className="w-3 h-3 text-[#D99B16]" />
                        <span>{showCostDocs ? 'Ocultar arquitectura' : 'Ver arquitectura'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={resetFirebaseMetrics}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] text-[11px] font-medium"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reiniciar</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 tabular-nums">
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-2.5">
                      <div className="text-[10px] text-[#78716C] dark:text-[#A8A095]">Consultas / Snapshots</div>
                      <div className="text-sm font-bold">{metrics.queriesExecuted}</div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-2.5">
                      <div className="text-[10px] text-[#78716C] dark:text-[#A8A095]">Docs recibidos</div>
                      <div className="text-sm font-bold">{metrics.docsReceived}</div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-2.5">
                      <div className="text-[10px] text-[#78716C] dark:text-[#A8A095]">Omitidos (sin cambios)</div>
                      <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                        {metrics.docsSkippedUnchanged}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-2.5">
                      <div className="text-[10px] text-[#78716C] dark:text-[#A8A095]">Escrituras Firestore</div>
                      <div className="text-sm font-bold">{metrics.writesExecuted}</div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-2.5">
                      <div className="text-[10px] text-[#78716C] dark:text-[#A8A095]">Pre-lecturas evitadas</div>
                      <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                        {metrics.skippedPreReads}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-2.5">
                      <div className="text-[10px] text-[#78716C] dark:text-[#A8A095]">Ops agrupadas</div>
                      <div className="text-sm font-bold">{metrics.coalescedOpsCount}</div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-2.5">
                      <div className="text-[10px] text-[#78716C] dark:text-[#A8A095]">Consultas históricas</div>
                      <div className="text-sm font-bold">{metrics.historyQueriesCount}</div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-2.5">
                      <div className="text-[10px] text-[#78716C] dark:text-[#A8A095]">Reintentos cola</div>
                      <div className="text-sm font-bold">{metrics.retriesCount}</div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-2.5">
                      <div className="text-[10px] text-[#78716C] dark:text-[#A8A095]">Errores permanentes</div>
                      <div className="text-sm font-bold text-[#991B1B] dark:text-rose-400">
                        {metrics.permanentErrorsCount}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-2.5">
                      <div className="text-[10px] text-[#78716C] dark:text-[#A8A095]">Duración (últ./prom.)</div>
                      <div className="text-sm font-bold">
                        {metrics.lastSyncDurationMs}ms / {avgSyncMs}ms
                      </div>
                    </div>
                  </div>

                  <div className="text-[11px] text-[#6E675F] dark:text-[#A8A095]">
                    Listeners activos por rol:{' '}
                    {metrics.activeListeners.length > 0
                      ? metrics.activeListeners.join(', ')
                      : 'Ninguno (modo local)'}
                  </div>
                </div>

                {showCostDocs && (
                  <div className="rounded-xl bg-[#FAF7F2] dark:bg-[#26221E] border border-[#E7DFD1] dark:border-[#35302A] p-4 text-xs space-y-2 text-[#575049] dark:text-[#BFB7AC]">
                    <div className="font-bold text-[#1E1B18] dark:text-[#F4EFE6]">
                      Arquitectura de optimización en Firestore (Fase 3)
                    </div>
                    <ul className="list-disc pl-4 space-y-1">
                      <li>
                        <strong>Auth separado de Firestore:</strong> un usuario sin restaurante vinculado o con sincronización pausada opera en IndexedDB con 0 lecturas y 0 escrituras operativas.
                      </li>
                      <li>
                        <strong>Listeners centralizados por rol:</strong> Cocina solo escucha comandas activas; Mesero no suscribe a turnos de caja; todos procesan únicamente <code>docChanges()</code> con omisión por versión.
                      </li>
                      <li>
                        <strong>Caché persistente local y debounce:</strong> borradores de pedido se agrupan cada 1.5s y se fusionan en cola <code>outbox</code>; el plano no sincroniza durante arrastre/rotación.
                      </li>
                      <li>
                        <strong>Histórico paginado y sin Base64:</strong> reportes consultan bajo demanda con cursor (<code>startAfter</code>); logotipos e imágenes nunca viajan a Firestore.
                      </li>
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

