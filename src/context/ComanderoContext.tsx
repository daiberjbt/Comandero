import {authorizeCheckoutAttempt,submitCheckoutSettlement,inspectCheckoutRecovery,releaseCheckoutRecovery,submitCheckoutRecovery,fetchOwnerRecoverySnapshots,matchesCheckoutRecovery,type CheckoutRecoveryInspection,type CheckoutClaim} from '../services/checkoutClaimClient';
import {clearPurchaseOperation,type PurchaseJournalDb} from '../db/purchaseJournal';
import { canKeepAppliedMenuOffer,promotionalPaymentTotals,canApplyPromotionAtCheckout,canRequestOrderOfferChange,type OrderOfferQuote } from '../utils/menuOffers';
import { authorizeSession, checkOfflineSession, checkRemoteSession, observeAccountSession, clearSessionLease, type SessionResult } from '../services/sessionClient';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { nextOutboxDelayMs, sameSessionState, createScopedRequestGate } from '../utils/realtimeSync';
import { APP_CONFIG } from '../config/appConfig';
import {
  cloudKnownUnlinkedMetaKey,
  cloudSyncPausedMetaKey,
  commitLocalMutation,
  reconcileLocalOrderOffer,
  completePromotionRecovery,
  completeCheckoutSettlement,
  completeCheckoutRelease,
  completeCheckoutRecovery,
  completeOriginCheckout,
  readCheckoutAttempt,
  readCheckoutRecovery,
  reserveCheckoutRelease,
  readCheckoutRelease,
  readCheckoutSettlement,
  type CheckoutSettlementPayment,
  reserveOrderPromotion,
  promotionJournalKey,
  assertNoPendingPromotion,
  ensureSeededAndLoad,
  exportFullBackupJson,
  getDb,
  getMeta,
  getOrCreateDeviceId,
  getOutboxForTenant,
  makeTenantKey,
  onboardingCompletedMetaKey,
  orderSeqMetaKey,
  requestPersistentStorage,
  retryPermanentOutboxOpsForTenant,
  setMeta,
  switchActiveTenantContext,
  type LocalDeltaPayload,
} from '../db/indexedDb';
import {
  createDefaultProducts,
  createDefaultRestaurant,
  createDefaultTables,
  createStarterRestaurantConfig,
  createStarterTables,
  LOCAL_RESTAURANT_ID,
} from '../db/seedData';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { auth } from '../services/firebaseClient';
import { boundAccountScope, verifiedAccountScope, localRestaurantIdForUser } from '../db/accountScope';
import { setActiveListenerSummary } from '../services/firebaseMetrics';
import { DEFAULT_COMMERCIAL_CONFIG } from '../config/pricingConfig';
import {
  authorizeDeviceOnServer,
  createDeviceLinkOnServer,
  DeviceLimitReachedError,
  evaluateOfflineEntitlementForRestaurant,
  fetchAndCachePublicConfig,
  getCachedPublicConfig,
  redeemDeviceLinkOnServer,
  redeemLicenseCodeOnServer,
  refreshEntitlementStatusFromServer,
  revokeDeviceOnServer,
  releaseMemberDevicesOnServer,
} from '../services/licensingClient';
import {
  acceptCloudInvitation,
  attachActiveRestaurantListeners,
  createCashSessionAdjustment,
  createCloudInvitation,
  createCloudRestaurantAndMigrate,
  createOrderAdjustment,
  fetchCashSessionAdjustments,
  fetchHistoricalOrdersFromCloud,
  fetchPromotionRecoveryOrder,
  fetchCheckoutReconciliation,
  mapFirestoreOrder,
  mapFirestoreTable,
  mapFirestoreCashSession,
  fetchIsPlatformAdmin,
  fetchOrderAdjustments,
  fetchRestaurantDevices,
  fetchRestaurantInvitations,
  fetchRestaurantMembers,
  fetchUserCloudLink,
  getDefaultDeviceLabel,
  processOutboxQueue,
  registerOrHeartbeatDevice,
  resolveVerifiedMembership,
  revokeCloudDevice,
  revokeCloudInvitation,
  updateCloudMemberRole,
  type HistoricalOrdersPageResult,
} from '../services/syncEngine';
import type {
  CashMovement,
  CashSession,
  CashSessionAdjustment,
  CashSessionAdjustmentType,
  CategoryDefinition,
  CommercialConfig,
  DeviceLinkRecord,
  DeviceSession,
  EffectiveEntitlementState,
  MenuProduct,
  OrderAdjustment,
  OrderAdjustmentType,
  OrderItem,
  OrderPayment,
  OrderRecord,
  OrderStatus,
  OrderType,
  OutboxOp,
  RestaurantConfig,
  RestaurantInvitation,
  RestaurantMember,
  SyncConflict,
  SyncStatus,
  TableNode,
  TableStatus,
  ThemeMode,
  UserRole,
  ZoneDefinition,
} from '../types/models';
import { buildDefaultFreeEntitlementState } from '../utils/licenseCrypto';
import { parseAndSanitizeBackup } from '../utils/backupSanitizer';
import { restoreCatalog,restoreTableLayout } from '../utils/backupRestore';
import {
  allocateUniqueOrderNumber,
  calculateOrderTotals,
  deriveDeviceSlot,
  generateLocalId,
  isSafeHttpUrl,
  isSafeLocalImageDataUrl,
  roundCOP,
} from '../utils/currency';
import {
  canRoleAdvanceKitchenOrder,
  canRoleApplyDiscountOrTip,
  canRoleCreateAdjustment,
  canRoleEditOrderItems,
  canRoleEditRestaurantConfig,
  canRoleImportBackup,
  canRoleManageCashRegister,
  canRoleManageFloorPlan,
  canRoleManageMenu,
  canRoleRecordPayment,
  canRoleSendToKitchen,
  canRoleUpdateTableStatus,
  isTerminalOrderStatus,
} from '../utils/rbac';
import {
  applyMovementToCashSessionIdempotent,
  applyPaymentsToCashSessionIdempotent,
  mergeOrderItemsConcurrent,
  mergeOrderPaymentsIdempotent,
} from '../utils/syncMerge';

interface ComanderoContextValue {
  ready: boolean;
  authReady: boolean;
  emailVerified: boolean;
  isOnline: boolean;
  syncStatus: SyncStatus;
  firebaseUser: User | null;
  cloudRestaurantId: string;
  cloudSyncPaused: boolean;
  hasCloudRestaurantRecord: boolean;
  role: UserRole;
  userName: string;
  theme: ThemeMode;
  kitchenSoundEnabled: boolean;
  restaurant: RestaurantConfig;
  tables: TableNode[];
  products: MenuProduct[];
  orders: OrderRecord[];
  cashSessions: CashSession[];
  activeCashSession: CashSession | null;
  members: RestaurantMember[];
  invitations: RestaurantInvitation[];
  devices: DeviceSession[];
  outbox: OutboxOp[];
  failedOutboxOps: OutboxOp[];
  pendingEntityIds: Set<string>;
  conflicts: SyncConflict[];
  isCloudLinked: boolean;
  effectiveCloudSyncEnabled: boolean;
  adFreeVerified: boolean;
  commercialConfig: CommercialConfig;
  entitlement: EffectiveEntitlementState;
  isPlatformAdmin: boolean;
  deviceLimitError: { activeCount: number; maxDevices: number; message: string } | null;
  syncBlockedByPlanReason: string;
  revocationNotice: string;
  accountSession: SessionResult;
  transferAccountSession: () => Promise<void>;
  needsOnboarding: boolean;

  dismissRevocationNotice: () => void;
  completeOnboardingFresh: (options: {
    name: string;
    taxRate: number;
    incRate: number;
    tableCount: number;
  }) => Promise<void>;
  completeOnboardingDemo: () => Promise<void>;
  reopenOnboarding: () => void;
  dismissOnboarding: () => void;
  canDismissOnboarding: boolean;
  setTheme: (theme: ThemeMode) => Promise<void>;
  setLocalRole: (role: UserRole) => Promise<void>;
  setLocalUserName: (name: string) => Promise<void>;
  setKitchenSoundEnabled: (enabled: boolean) => Promise<void>;
  updateRestaurantConfig: (patch: Partial<RestaurantConfig>) => Promise<void>;

  saveFloorPlan: (nextTables: TableNode[], nextZones: ZoneDefinition[]) => Promise<void>;
  updateTableStatus: (tableId: string, status: TableStatus, patch?: Partial<TableNode>) => Promise<void>;
  transferTableOrder: (fromTableId: string, toTableId: string) => Promise<void>;
  mergeTableOrders: (sourceTableId: string, targetTableId: string) => Promise<void>;

  saveProduct: (product: MenuProduct) => Promise<void>;
  deleteProduct: (productId: string) => Promise<void>;
  saveCategories: (categories: CategoryDefinition[]) => Promise<void>;

  openOrGetTableOrder: (tableId: string, guestCount?: number) => Promise<OrderRecord>;
  createDirectOrder: (orderType: Extract<OrderType, 'takeaway' | 'direct'>, label?: string) => Promise<OrderRecord>;
  updateOrderDraft: (orderId: string, items: OrderItem[], discount?: number, tip?: number) => Promise<void>;
  authorizePromotionalCheckout: (orderId:string)=>Promise<CheckoutClaim>;
  inspectPromotionalCheckout: (orderId:string)=>Promise<CheckoutRecoveryInspection>;
  releasePromotionalCheckout: (orderId:string,inspection:Extract<CheckoutRecoveryInspection,{outcome:'pending_review'}>,reason:string,noMoneyReceived:true)=>Promise<OrderRecord>;
  reconcileOriginCheckout: (orderId:string)=>Promise<OrderRecord>;
  reconcilePromotionalCheckout: (orderId:string,inspection:Extract<CheckoutRecoveryInspection,{outcome:'pending_review'}>,reason:string,payment:{tip:number;payments:CheckoutSettlementPayment[]},moneyReceived:true)=>Promise<OrderRecord>;
  settlePromotionalCheckout: (claim:CheckoutClaim,payment:{tip:number;payments:CheckoutSettlementPayment[]})=>Promise<OrderRecord>;
  recoverOrderPromotion: (orderId:string)=>Promise<string>;
  changeOrderPromotion: (orderId:string,operation:{kind:'apply';quote:OrderOfferQuote}|{kind:'remove';expectedVersion:number})=>Promise<void>;
  sendOrderToKitchen: (orderId: string) => Promise<void>;
  cancelOrderItem: (orderId: string, itemId: string, reason: string) => Promise<void>;
  cancelDraftOrder: (orderId: string) => Promise<void>;
  requestTableBill: (tableId: string) => Promise<void>;
  splitOrderByItems: (sourceOrderId: string, itemIds: string[]) => Promise<OrderRecord | null>;
  recordOrderPayment: (
    orderId: string,
    payments: Omit<OrderPayment, 'paidAtMs' | 'cashierId' | 'cashierName'>[],
    tipAmount: number,
    discountAmount: number
  ) => Promise<OrderRecord>;

  advanceKitchenOrder: (orderId: string, nextStatus: OrderStatus) => Promise<void>;
  playKitchenBell: () => void;

  openCashSession: (initialBase: number) => Promise<void>;
  addCashMovement: (type: CashMovement['type'], amount: number, reason: string) => Promise<void>;
  closeCashSession: (countedCash: number) => Promise<void>;

  createOrderAdjustmentAction: (
    orderId: string,
    type: OrderAdjustmentType,
    amountDelta: number,
    reason: string
  ) => Promise<OrderAdjustment>;
  fetchOrderAdjustmentsAction: (orderId: string) => Promise<OrderAdjustment[]>;
  createCashSessionAdjustmentAction: (
    cashSessionId: string,
    type: CashSessionAdjustmentType,
    amountDelta: number,
    reason: string
  ) => Promise<CashSessionAdjustment>;
  fetchCashSessionAdjustmentsAction: (cashSessionId: string) => Promise<CashSessionAdjustment[]>;

  signInWithGoogle: () => Promise<void>;
  registerWithEmail: (name: string, email: string, password: string) => Promise<{ needsVerification: boolean }>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshEmailVerification: () => Promise<boolean>;
  signOutCloud: () => Promise<void>;
  toggleCloudSyncPause: () => Promise<void>;
  checkCloudLinkNow: () => Promise<boolean>;
  retryPermanentOutbox: () => Promise<void>;
  createAndMigrateCloudRestaurant: (name?: string) => Promise<void>;
  joinRestaurantWithInvite: (restaurantId: string, inviteCode: string) => Promise<void>;
  createInvite: (role: UserRole) => Promise<RestaurantInvitation>;
  loadInvitations: () => Promise<void>;
  revokeInvite: (inviteCode: string) => Promise<void>;
  loadMembers: () => Promise<void>;
  updateMemberRole: (memberId: string, role: UserRole, status: 'active' | 'revoked') => Promise<void>;
  loadDevices: () => Promise<void>;
  revokeDevice: (deviceId: string, status: 'active' | 'revoked') => Promise<void>;
  verifyRemoveAdsCode: (code: string, nequiReference: string) => Promise<void>;
  redeemLicenseCode: (code: string, nequiReference?: string) => Promise<EffectiveEntitlementState>;
  refreshLicenseStatus: () => Promise<void>;
  createDeviceLinkQr: (inviteRole: UserRole) => Promise<DeviceLinkRecord>;
  joinWithDeviceLinkCode: (payloadOrCode: string) => Promise<void>;
  syncNow: () => Promise<void>;
  pullHistoricalOrders: (
    startMs: number,
    endMs: number,
    cursorOpenedAtMs?: number | null
  ) => Promise<HistoricalOrdersPageResult>;
  resolveConflict: (conflictId: string, resolution: 'keep_remote' | 'keep_local') => Promise<void>;
  exportBackup: () => Promise<string>;
  importBackup: (jsonString: string) => Promise<{ tables: number; products: number; orders: number; cashSessions: number }>;
}

const ComanderoContext = createContext<ComanderoContextValue | null>(null);

function upsertById<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of current) map.set(item.id, item);
  for (const item of incoming) map.set(item.id, item);
  return Array.from(map.values());
}

export const ComanderoProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isOnline = useOnlineStatus();
  const [ready, setReady] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [cloudRestaurantId, setCloudRestaurantId] = useState('');
  const [cloudRole, setCloudRole] = useState<UserRole | null>(null);
  const [cloudSyncPaused, setCloudSyncPaused] = useState(false);
  const [localRole, setLocalRoleState] = useState<UserRole>('admin');
  const [localUserName, setLocalUserNameState] = useState('Administrador');
  const [theme, setThemeState] = useState<ThemeMode>('light');
  const [kitchenSoundEnabled, setKitchenSoundState] = useState(true);
  const [deviceId, setDeviceId] = useState('');
  const [adFreeVerified, setAdFreeVerified] = useState(false);
  const [commercialConfig, setCommercialConfig] = useState<CommercialConfig>(DEFAULT_COMMERCIAL_CONFIG);
  const [entitlement, setEntitlement] = useState<EffectiveEntitlementState>(() =>
    buildDefaultFreeEntitlementState()
  );
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [deviceLimitError, setDeviceLimitError] = useState<{
    activeCount: number;
    maxDevices: number;
    message: string;
  } | null>(null);
  const [revocationNotice, setRevocationNotice] = useState('');
  const [accountSession, setAccountSession] = useState<SessionResult>({mode:'blocked'});
  const accountSessionRef = useRef<SessionResult>({mode:'blocked'});
  const sessionBusyRef = useRef(false);
  const sessionEpochRef=useRef(0);
  const setSession = useCallback((next:SessionResult) => {if(sameSessionState(accountSessionRef.current,next))return;if(['member_revoked','subscription_suspended','replaced'].includes(next.mode))sessionEpochRef.current++;accountSessionRef.current=next;setAccountSession(next);},[]);
  const assertNewOrderSession = useCallback(() => {const s=accountSessionRef.current;if(s.mode!=='active'||!s.expiresAtMs||Date.now()>=s.expiresAtMs)throw new Error('Conéctate a internet para validar tu sesión antes de crear nuevos pedidos.');},[]);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [canDismissOnboarding, setCanDismissOnboarding] = useState(false);

  const [restaurant, setRestaurant] = useState<RestaurantConfig>(() => createDefaultRestaurant());
  const [tables, setTables] = useState<TableNode[]>([]);
  const [products, setProducts] = useState<MenuProduct[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [cashSessions, setCashSessions] = useState<CashSession[]>([]);
  const [members, setMembers] = useState<RestaurantMember[]>([]);
  const [invitations, setInvitations] = useState<RestaurantInvitation[]>([]);
  const [devices, setDevices] = useState<DeviceSession[]>([]);
  const [outbox, setOutbox] = useState<OutboxOp[]>([]);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const syncingRef = useRef(false);
  const activeSyncScopeRef = useRef('');

  const nextOrderNumberRef = useRef<number>(1);
  const configDebounceRef = useRef<number | null>(null);
  const draftDebounceTimersRef = useRef<Map<string, number>>(new Map());
  const draftBaseVersionRef = useRef<Map<string, number>>(new Map());
  const ordersRef = useRef<OrderRecord[]>(orders);
  ordersRef.current = orders;
  const restaurantIdRef = useRef<string>(restaurant.id);
  restaurantIdRef.current = restaurant.id;
  const activeUidRef = useRef<string>('local');
  const prevPendingKitchenCountRef = useRef<number>(0);
  const inFlightOpsRef = useRef<Set<string>>(new Set());
  const commercialConfigRef = useRef<CommercialConfig>(commercialConfig);
  commercialConfigRef.current = commercialConfig;
  const restaurantNameRef = useRef<string>(restaurant.name);
  restaurantNameRef.current = restaurant.name;
  const lastServerLicenseCheckRef = useRef<{ key: string; atMs: number }>({ key: '', atMs: 0 });
  const deniedLicenseGate=useRef(createScopedRequestGate(60_000));

  const runWithOpLock = useCallback(async <T,>(lockKey: string, fn: () => Promise<T>): Promise<T> => {
    if (inFlightOpsRef.current.has(lockKey)) {
      throw new Error('Operación en curso, espera un momento.');
    }
    inFlightOpsRef.current.add(lockKey);
    try {
      return await fn();
    } finally {
      inFlightOpsRef.current.delete(lockKey);
    }
  }, []);

  const hasCloudRestaurantRecord = Boolean(
    restaurant.id && !restaurant.id.startsWith('local_') && cloudRole !== null
  );

  const isCloudLinked = Boolean(
    firebaseUser &&
      emailVerified &&
      !cloudSyncPaused &&
      hasCloudRestaurantRecord
  );

  const syncBlockedByPlanReason = useMemo(() => {
    if (!hasCloudRestaurantRecord) return '';
    if (deviceLimitError) return deviceLimitError.message;
    if (entitlement.clockTampered) {
      return entitlement.reason || 'Detectamos un cambio en el reloj del dispositivo. Conéctate a internet para validar tu licencia.';
    }
    if (entitlement.offlineExpired) {
      return entitlement.reason || 'Tu licencia Pro requiere validación breve en línea.';
    }
    if (entitlement.proExpired) {
      return entitlement.reason || 'Tu Plan Pro venció. Tus datos locales siguen intactos; renueva Pro para sincronizar entre dispositivos.';
    }
    return '';
  }, [hasCloudRestaurantRecord, deviceLimitError, entitlement]);

  const effectiveCloudSyncEnabled = Boolean(isCloudLinked && entitlement.proSyncActive && !syncBlockedByPlanReason && accountSession.mode==='active');

  // Strict RBAC: once linked to cloud or signed in to a non-local restaurant, NEVER allow localRole escalation
  const role: UserRole =
    restaurant.id && !restaurant.id.startsWith('local_')
      ? cloudRole || 'mesero'
      : localRole;
  const userName = firebaseUser?.displayName || localUserName;
  const activeUid = firebaseUser?.uid || 'local';
  activeUidRef.current = activeUid;
  const activeTenantKey = makeTenantKey(restaurant.id, activeUid);
  activeSyncScopeRef.current = effectiveCloudSyncEnabled && isOnline ? `${activeTenantKey}:${role}:${accountSession.generation??0}` : '';

  const activePendingOutbox = useMemo(
    () => outbox.filter((op) => !op.failedPermanent),
    [outbox]
  );

  const failedOutboxOps = useMemo(
    () => outbox.filter((op) => Boolean(op.failedPermanent)),
    [outbox]
  );

  const pendingEntityIds = useMemo(() => {
    const ids = new Set<string>();
    for (const op of outbox) {
      ids.add(op.entityId);
      if (op.meta?.cashSessionId) ids.add(op.meta.cashSessionId);
      if (op.meta?.tableId) ids.add(op.meta.tableId);
      if (op.meta?.relatedOrderId) ids.add(op.meta.relatedOrderId);
    }
    return ids;
  }, [outbox]);

  /**
   * Surgical state update from IndexedDB delta — avoids reloading all stores and re-rendering the entire app.
   */
  const applyLocalDelta = useCallback(async (delta: LocalDeltaPayload) => {
    if (delta.restaurant) {
      setRestaurant(delta.restaurant);
      restaurantIdRef.current = delta.restaurant.id;
    }
    if (delta.tables && delta.tables.length > 0) {
      const incoming = delta.tables;
      setTables((prev) => upsertById(prev, incoming).filter((t) => !t.deleted));
    }
    if (delta.products && delta.products.length > 0) {
      const incoming = delta.products;
      setProducts((prev) => upsertById(prev, incoming).filter((p) => !p.deleted));
    }
    if (delta.orders && delta.orders.length > 0) {
      const incoming = delta.orders;
      // Use the persisted order when a delayed remote delta was rejected by IndexedDB.
      const idb=await getDb();
      const accepted=await Promise.all(incoming.map(async o=>{
        const current=await idb.get('orders',o.id);
        return current&&current.restaurantId===o.restaurantId&&current.version>o.version?current:o;
      }));
      setOrders((prev) => {
        const next = upsertById(prev, accepted).sort((a, b) => b.openedAtMs - a.openedAtMs);
        ordersRef.current = next;
        return next;
      });
    }
    if (delta.cashSessions && delta.cashSessions.length > 0) {
      const incoming = delta.cashSessions;
      setCashSessions((prev) =>
        upsertById(prev, incoming).sort((a, b) => b.openedAtMs - a.openedAtMs)
      );
    }
    if ((delta.conflicts && delta.conflicts.length > 0) || (delta.removeConflictIds && delta.removeConflictIds.length > 0)) {
      const removeSet = new Set(delta.removeConflictIds || []);
      const incoming = delta.conflicts || [];
      setConflicts((prev) =>
        upsertById(prev.filter((c) => !removeSet.has(c.id)), incoming).sort(
          (a, b) => b.createdAtMs - a.createdAtMs
        )
      );
    }
    if (delta.outbox) {
      setOutbox(delta.outbox);
    } else if (delta.outboxUpdatedForTenant) {
      const freshOutbox = await getOutboxForTenant(
        restaurantIdRef.current,
        activeUidRef.current
      );
      setOutbox(freshOutbox);
    }
    if (typeof delta.nextOrderNumber === 'number') {
      nextOrderNumberRef.current = delta.nextOrderNumber;
    }
  }, []);

  const reloadFromIndexedDb = useCallback(
    async (explicitRestaurantId?: string, explicitUid?: string | null) => {
      const resolvedUid =
        explicitUid !== undefined ? explicitUid : auth.currentUser?.uid || null;
      const snap = await ensureSeededAndLoad(explicitRestaurantId, resolvedUid);
      if (verifiedAccountScope(auth.currentUser) !== boundAccountScope()) return snap;
      setRestaurant(snap.restaurant);
      restaurantIdRef.current = snap.restaurant.id;
      setTables(snap.tables);
      setProducts(snap.products);
      setOrders(snap.orders);
      ordersRef.current = snap.orders;
      setCashSessions(snap.cashSessions);
      setMembers(snap.members);
      setInvitations(snap.invitations);
      setOutbox(snap.outbox);
      setConflicts(snap.conflicts);
      setLocalRoleState(snap.localRole);
      setLocalUserNameState(snap.localUserName);
      setThemeState(snap.theme);
      setKitchenSoundState(snap.kitchenSoundEnabled);
      nextOrderNumberRef.current = snap.nextOrderNumber;
      if (snap.theme === 'dark') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
      setReady(true);
      return snap;
    },
    []
  );

  const handleAccessRevoked = useCallback(
    async (revokedRestId: string, uid: string | undefined, reason: string) => {
      if(!uid||auth.currentUser?.uid!==uid)return;
      activeSyncScopeRef.current='';
      setSession({mode:'member_revoked'});
      await setMeta(cloudKnownUnlinkedMetaKey(uid),false);
      await setMeta(cloudSyncPausedMetaKey(uid),false);
      await clearSessionLease(uid);
      if(auth.currentUser?.uid===uid){
        try{window.sessionStorage.setItem('comandero-session-notice',reason);}catch{/* storage unavailable */}
        await signOut(auth);
      }
    },
    [setSession]
  );

  // Boot: load IndexedDB + stable device ID + persistent storage + cached commercial config
  useEffect(() => {
    // Only the authenticated observer may hydrate operational data.
    getOrCreateDeviceId().then(setDeviceId).catch(() => {});
    requestPersistentStorage();
    getCachedPublicConfig()
      .then((pub) => setCommercialConfig(pub.commercialConfig))
      .catch(() => {});
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      fetchAndCachePublicConfig(true)
        .then((pub) => setCommercialConfig(pub.commercialConfig))
        .catch(() => {});
    }
  }, [reloadFromIndexedDb]);

  useEffect(() => {
    if (!isOnline) return;
    const refresh = () => { void fetchAndCachePublicConfig(true).then(p => setCommercialConfig(p.commercialConfig)).catch(() => {}); };
    window.addEventListener('focus', refresh);
    refresh();
    const timer = window.setInterval(refresh, 300000);
    return () => { window.removeEventListener('focus', refresh); window.clearInterval(timer); };
  }, [isOnline]);

  // Clear pending draft timers on unmount
  useEffect(() => {
    const timers = draftDebounceTimersRef.current;
    return () => {
      for (const id of timers.values()) {
        window.clearTimeout(id);
      }
      timers.clear();
    };
  }, []);

  const hydrateCloudSessionForUser = useCallback(
    async (user: User, forceLookup = false, certifiedRestaurantId?:string): Promise<boolean> => {
      if (boundAccountScope() !== user.uid) return false;
      const currentDeviceId = await getOrCreateDeviceId();
      setDeviceId(currentDeviceId);

      const paused = await getMeta<boolean>(cloudSyncPausedMetaKey(user.uid), false);
      setCloudSyncPaused(paused);
      setDeviceLimitError(null);

      // Check platform admin role independently of any tenant restaurant link
      fetchIsPlatformAdmin(user.uid)
        .then((isAdmin) => {
          if (auth.currentUser?.uid === user.uid) setIsPlatformAdmin(isAdmin);
        })
        .catch(() => {});

      const cachedPub = await getCachedPublicConfig();
      setCommercialConfig(cachedPub.commercialConfig);

      // If user explicitly paused sync or is already known local-only without an active cloud link, skip Firestore completely
      const cachedRestId = await getMeta<string>('activeRestaurantId', localRestaurantIdForUser(user.uid));
      const knownUnlinked = await getMeta<boolean>(cloudKnownUnlinkedMetaKey(user.uid), false);

      if (!forceLookup && knownUnlinked && cachedRestId.startsWith('local_') && !navigator.onLine) {
        setCloudRestaurantId('');
        setCloudRole(null);
        setEntitlement(buildDefaultFreeEntitlementState());
        await reloadFromIndexedDb(LOCAL_RESTAURANT_ID, user.uid);
        return false;
      }

      if (paused && !forceLookup) {
        if (cachedRestId && !cachedRestId.startsWith('local_')) {
          const cachedRole = await getMeta<UserRole>(`cachedCloudRole::${user.uid}`, 'mesero');
          const offlineEnt = await evaluateOfflineEntitlementForRestaurant(
            cachedRestId,
            cachedPub.commercialConfig
          );
          setEntitlement(offlineEnt);
          setAdFreeVerified(offlineEnt.adFreeActive);
          setCloudRestaurantId(cachedRestId);
          setCloudRole(cachedRole);
          await reloadFromIndexedDb(cachedRestId, user.uid);
          return true;
        }
        setCloudRestaurantId('');
        setCloudRole(null);
        setEntitlement(buildDefaultFreeEntitlementState());
        await reloadFromIndexedDb(LOCAL_RESTAURANT_ID, user.uid);
        return false;
      }

      // Read-only lookup: creates ZERO Firestore documents for local-only users
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        // A new account cannot read another account's cache; only this account's previously verified cloud link is eligible.
        if (!cachedRestId.startsWith('local_')) {
          const cachedRole = await getMeta<UserRole | null>(`cachedCloudRole::${user.uid}`, null);
          if (cachedRole) {
            const offlineEnt = await evaluateOfflineEntitlementForRestaurant(cachedRestId, cachedPub.commercialConfig);
            setCloudRestaurantId(cachedRestId); setCloudRole(cachedRole); setEntitlement(offlineEnt); setAdFreeVerified(offlineEnt.adFreeActive);
            await reloadFromIndexedDb(cachedRestId, user.uid); return true;
          }
        }
        await reloadFromIndexedDb(localRestaurantIdForUser(user.uid), user.uid); return false;
      }
      const info = await fetchUserCloudLink(user.uid);
      if(certifiedRestaurantId&&certifiedRestaurantId!=='acct_'+user.uid&&!info.restaurantId){info.restaurantId=certifiedRestaurantId;}
      if (info.restaurantId && !info.restaurantId.startsWith('local_')) {
        await setMeta(cloudKnownUnlinkedMetaKey(user.uid), false);
        const verified = await resolveVerifiedMembership(
          user.uid,
          info.restaurantId,
          currentDeviceId
        );
        if (verified.active && verified.role) {
          // Immediately apply cryptographic offline license state before/during server checks
          const offlineEnt = await evaluateOfflineEntitlementForRestaurant(
            info.restaurantId,
            cachedPub.commercialConfig
          );
          setEntitlement(offlineEnt);
          setAdFreeVerified(offlineEnt.adFreeActive);

          await setMeta(`cachedCloudRole::${user.uid}`, verified.role);
          setCloudRestaurantId(info.restaurantId);
          setCloudRole(verified.role);
          await switchActiveTenantContext(info.restaurantId);
          const loadedSnap = await reloadFromIndexedDb(info.restaurantId, user.uid);
          const resolvedRestName = loadedSnap.restaurant.name || 'Mi Restaurante';

          // Online cryptographic status + atomic device-slot check
          if (typeof navigator === 'undefined' || navigator.onLine) {
            try {
              const idToken = await user.getIdToken();
              const statusRes = await refreshEntitlementStatusFromServer({
                restaurantId: info.restaurantId,
                restaurantName: resolvedRestName,
                deviceId: currentDeviceId,
                idToken,
              });
              lastServerLicenseCheckRef.current = {
                key: `${user.uid}:${info.restaurantId}`,
                atMs: Date.now(),
              };
              setCommercialConfig(statusRes.commercialConfig);
              setEntitlement(statusRes.entitlement);
              setAdFreeVerified(statusRes.entitlement.adFreeActive);
              if (statusRes.isPlatformAdmin) setIsPlatformAdmin(true);

              if (statusRes.deviceStatus === 'revoked') {
                await handleAccessRevoked(
                  info.restaurantId,
                  user.uid,
                  'Este dispositivo fue revocado por un administrador.'
                );
                return false;
              }

              try {
                const authDev = await authorizeDeviceOnServer({
                  restaurantId: info.restaurantId,
                  restaurantName: resolvedRestName,
                  deviceId: currentDeviceId,
                  deviceLabel: getDefaultDeviceLabel(),
                  userName: user.displayName || 'Usuario',
                  idToken,
                });
                setEntitlement(authDev.entitlement);
                setAdFreeVerified(authDev.entitlement.adFreeActive);
                setDevices(authDev.devices);
                setDeviceLimitError(null);
                if(await registerOrHeartbeatDevice({restaurantId:info.restaurantId,deviceId:currentDeviceId,uid:user.uid,userName:user.displayName || 'Usuario',role:verified.role}) !== 'active') throw new Error('No pudimos registrar este dispositivo.');
              } catch (err) {
                if (err instanceof DeviceLimitReachedError) {
                  setDeviceLimitError({
                    activeCount: err.activeCount,
                    maxDevices: err.maxDevices,
                    message: err.message,
                  });
                }
              }
            } catch {
              // Offline or transient server outage: keep offline verified ECDSA state
            }
          }
          return true;
        }
        if(verified.reason==='access_unverified'){
          // A replaced/expired session is not a membership revocation. Preserve IndexedDB and the cloud link.
          const cachedRole=await getMeta<UserRole|null>(`cachedCloudRole::${user.uid}`,null);
          setCloudRestaurantId(info.restaurantId);
          setCloudRole(cachedRole);
          await switchActiveTenantContext(info.restaurantId);
          await reloadFromIndexedDb(info.restaurantId,user.uid);
          return true;
        }
        await handleAccessRevoked(
          info.restaurantId,
          user.uid,
          verified.reason === 'device_revoked'
            ? 'Este dispositivo fue revocado por un administrador.'
            : 'Tu acceso al restaurante fue revocado o expiró.'
        );
        return true;
      }

      await setMeta(cloudKnownUnlinkedMetaKey(user.uid), true);
      setCloudRestaurantId('');
      setCloudRole(null);
      setEntitlement(buildDefaultFreeEntitlementState());
      await reloadFromIndexedDb(LOCAL_RESTAURANT_ID, user.uid);
      return false;
    },
    [handleAccessRevoked, reloadFromIndexedDb]
  );

  // Listen to Firebase Auth state & separate Auth from operational Firestore usage
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (verifiedAccountScope(user) !== boundAccountScope()) {
        setAuthReady(false); setReady(false);
        return; // Bootstrap reloads into a new immutable account database.
      }
      setFirebaseUser(user);
      setEmailVerified(Boolean(user?.emailVerified));
      if (user && user.emailVerified) {
        try {
          const linked = await hydrateCloudSessionForUser(user, false);
          if (linked) {
            setNeedsOnboarding(false);
          } else {
            const done = await getMeta<boolean>(onboardingCompletedMetaKey(user.uid), false);
            setNeedsOnboarding(!done);
          }
        } catch {
          console.error('Error verificando sesión de usuario.');
          await reloadFromIndexedDb(localRestaurantIdForUser(user.uid), user.uid);
        }
      } else {
        setCloudRestaurantId('');
        setCloudRole(null);
        setCloudSyncPaused(false);
        setAdFreeVerified(false);
        setIsPlatformAdmin(false);
        setDeviceLimitError(null);
        setEntitlement(buildDefaultFreeEntitlementState());
        setNeedsOnboarding(false);
        setActiveListenerSummary(false, null, []);
        await reloadFromIndexedDb(undefined, user?.uid || null);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, [hydrateCloudSessionForUser, reloadFromIndexedDb]);

  const suspendStaffSession=useCallback(async(user:User)=>{
    activeSyncScopeRef.current='';
    setSession({mode:'subscription_suspended'});
    try{await clearSessionLease(user.uid);}finally{
      if(auth.currentUser?.uid===user.uid){
        try{window.sessionStorage.setItem('comandero-session-notice',"Tu acceso está suspendido. Para ingresar con esta cuenta, el administrador de tu restaurante debe renovar su licencia Pro. Tu cuenta y tu rol se conservan.");}catch{/* storage unavailable */}
        await signOut(auth);
      }
    }
  },[setSession]);
  const refreshAccountSession = useCallback(async (confirmGeneration?:number) => {
    const user=auth.currentUser;
    if(!user?.emailVerified||sessionBusyRef.current)return;
    sessionBusyRef.current=true;
    const epoch=sessionEpochRef.current;
    const stillCurrent=()=>auth.currentUser?.uid===user.uid&&sessionEpochRef.current===epoch;
    try {
      const dev=await getOrCreateDeviceId();
      const rest=restaurantIdRef.current;
      const result=await authorizeSession(user,dev,rest&&!rest.startsWith('local_')?rest:'acct_'+user.uid,confirmGeneration,stillCurrent);
      if(!stillCurrent())return;
      // Rehydrate verified membership and license after explicit transfer before enabling sync.
      if((result.mode==='active'||result.mode==='access_restored')&&(confirmGeneration!==undefined||result.mode==='access_restored'||(result.restaurantId&&result.restaurantId!=='acct_'+user.uid&&result.restaurantId!==rest))){
        activeSyncScopeRef.current='';
        setSession({mode:'blocked'});
        try{
          await hydrateCloudSessionForUser(user,true,result.restaurantId);
        }catch{
          if(stillCurrent())setSession({mode:'unavailable'});
          return;
        }
        if(!stillCurrent())return;
      }
      setSession(result);
      if(result.mode==='subscription_suspended'){await suspendStaffSession(user);return;}
      if(result.mode==='member_revoked'){await handleAccessRevoked(rest,user.uid,'El administrador de tu restaurante retiró tus permisos de acceso. Contacta con él para reactivarlos.');return;}
      if(result.mode==='replaced'){
        activeSyncScopeRef.current='';
        window.sessionStorage.setItem('comandero-session-notice','Tu sesión se cerró porque abriste Comandero en otro dispositivo.');
        await signOut(auth);
      }
    } finally {sessionBusyRef.current=false;}
  },[setSession,hydrateCloudSessionForUser,suspendStaffSession,handleAccessRevoked]);
  const transferAccountSession=useCallback(async()=>{const current=accountSessionRef.current;if(current.mode==='access_restored'){setSession({...current,mode:'active'});return;}const generation=current.generation;if(generation!==undefined)await refreshAccountSession(generation);},[refreshAccountSession,setSession]);
  // The local expiry timer never reads Firestore. Renew only when a lease is nearly expired.
  useEffect(()=>{
    if(!firebaseUser?.emailVerified||!authReady){setSession({mode:'blocked'});return;}
    const user=firebaseUser;
    void refreshAccountSession();
    const reconnect=()=>{const s=accountSessionRef.current;if(!['conflict','limit','reauthenticate','slot_unavailable','replaced'].includes(s.mode))void refreshAccountSession();};
    const tick=async()=>{
      if(sessionBusyRef.current||auth.currentUser?.uid!==user.uid)return;
      const current=accountSessionRef.current;
      if(current.mode!=='active'&&current.mode!=='finish_only')return;
      try{
        const id=await getOrCreateDeviceId();
        const local=await checkOfflineSession(user.uid,id);
        if(auth.currentUser?.uid!==user.uid||sessionBusyRef.current||accountSessionRef.current.generation!==current.generation)return;
        if(local.mode==='subscription_suspended'){await suspendStaffSession(user);return;}
        setSession(local);
        if(navigator.onLine&&local.expiresAtMs!==undefined&&local.expiresAtMs-Date.now()<=15*60000)void refreshAccountSession();
      }catch{/* preserve verified local state during transient storage failures */}
    };
    const timer=window.setInterval(()=>void tick(),30000);
    window.addEventListener('online',reconnect);
    const focus=()=>void tick();
    window.addEventListener('focus',focus);
    return()=>{window.clearInterval(timer);window.removeEventListener('online',reconnect);window.removeEventListener('focus',focus);};
  },[firebaseUser,authReady,restaurant.id,refreshAccountSession,setSession,suspendStaffSession]);

  // A single owner-only listener replaces periodic server reads. If unavailable,
  // use a bounded five-minute status fallback, not a lease renewal.
  useEffect(()=>{
    const user=firebaseUser;
    const generation=accountSession.generation;
    if(!user?.emailVerified||!authReady||!isOnline||generation===undefined||!['active','finish_only'].includes(accountSession.mode))return;
    let disposed=false;
    let fallback:number|undefined;
    let replacing=false;
    const replaced=async()=>{
      if(disposed||replacing||auth.currentUser?.uid!==user.uid||accountSessionRef.current.generation!==generation)return;
      replacing=true;
      activeSyncScopeRef.current='';
      setSession({mode:'replaced'});
      try{await clearSessionLease(user.uid);}finally{
        if(auth.currentUser?.uid===user.uid){
          try{window.sessionStorage.setItem('comandero-session-notice','Tu sesión se cerró porque abriste Comandero en otro dispositivo.');}catch{/* storage unavailable */}
          await signOut(auth);
        }
      }
    };
    const check=async()=>{
      if(disposed||replacing||auth.currentUser?.uid!==user.uid)return;
      const id=await getOrCreateDeviceId();
      const status=await checkRemoteSession(user,id,generation);
      if(disposed||auth.currentUser?.uid!==user.uid)return;
      if(status==='subscription_suspended'){await suspendStaffSession(user);return;}
      if(status==='member_revoked'){await handleAccessRevoked(restaurant.id,user.uid,'El administrador de tu restaurante retiró tus permisos de acceso.');return;}
      if(status==='replaced')await replaced();
    };
    const unavailable=()=>{
      if(disposed||fallback!==undefined)return;
      void check().catch(()=>{});
      fallback=window.setInterval(()=>void check().catch(()=>{}),300000);
    };
    const stop=observeAccountSession(user.uid,generation,()=>void check().catch(()=>{}),unavailable);
    // Check plan revocations even when the account-generation listener is healthy.
    if(role!=='admin'||restaurant.id!=='acct_'+user.uid){void check().catch(()=>{});if(fallback===undefined)fallback=window.setInterval(()=>void check().catch(()=>{}),300000);}
    return()=>{disposed=true;stop();if(fallback!==undefined)window.clearInterval(fallback);};
  },[firebaseUser,authReady,isOnline,accountSession.generation,accountSession.mode,setSession,role,restaurant.id,suspendStaffSession,handleAccessRevoked]);

  // Attach role-scoped real-time listeners ONLY when cloud-linked, allowed by plan, & online
  useEffect(() => {
    if (!effectiveCloudSyncEnabled || !isOnline || !firebaseUser) {
      setActiveListenerSummary(false, null, []);
      return;
    }
    const activeRole = cloudRole || 'mesero';
    const unsub = attachActiveRestaurantListeners({
      restaurantId: restaurant.id,
      uid: firebaseUser.uid,
      deviceId,
      activeRole,
      onLocalDelta: applyLocalDelta,
      onMembersChanged: (list) => setMembers(list),
      onOperationalAccessDenied: () => {
        const key=firebaseUser.uid+':'+restaurant.id+':'+deviceId;
        const release=deniedLicenseGate.current.enter(key,Date.now());
        if(!release)return;
        lastServerLicenseCheckRef.current = {key:firebaseUser.uid+':'+restaurant.id,atMs:Date.now()};
        void firebaseUser.getIdToken().then(idToken => refreshEntitlementStatusFromServer({restaurantId:restaurant.id,restaurantName:restaurantNameRef.current,deviceId,idToken})).then(result => {
          if(restaurantIdRef.current === restaurant.id && activeUidRef.current === firebaseUser.uid) {setEntitlement(result.entitlement);setAdFreeVerified(result.entitlement.adFreeActive);}
        }).catch(() => {}).finally(release);
      },
      onMembershipRoleChanged: (nextRole) => {
        setCloudRole(nextRole);
        void setMeta(`cachedCloudRole::${firebaseUser.uid}`, nextRole);
      },
      onAccessRevoked: (reason) => {
        void handleAccessRevoked(restaurant.id, firebaseUser.uid, reason);
      },
    });
    return () => unsub();
  }, [
    effectiveCloudSyncEnabled,
    isOnline,
    firebaseUser,
    restaurant.id,
    deviceId,
    cloudRole,
    applyLocalDelta,
    handleAccessRevoked,
  ]);

  // Evaluate offline cryptographic entitlement on mount / reconnect / restaurant change
  useEffect(() => {
    let cancelled = false;
    const syncEntitlementState = async () => {
      if (!restaurant.id || !firebaseUser?.emailVerified) {
        if (!cancelled) {
          setEntitlement(buildDefaultFreeEntitlementState());
          setAdFreeVerified(false);
        }
        return;
      }

      const billingId = restaurant.id.startsWith('local_') ? `acct_${firebaseUser.uid}` : restaurant.id;
      const offlineEnt = await evaluateOfflineEntitlementForRestaurant(
        billingId,
        commercialConfigRef.current
      );
      if (!cancelled) {
        setEntitlement(offlineEnt);
        setAdFreeVerified(offlineEnt.adFreeActive);
      }

      if (!isOnline || !firebaseUser) return;
      const checkKey = `${firebaseUser.uid}:${restaurant.id}`;
      if (
        lastServerLicenseCheckRef.current.key === checkKey &&
        Date.now() - lastServerLicenseCheckRef.current.atMs < 60_000
      ) {
        return;
      }
      lastServerLicenseCheckRef.current = { key: checkKey, atMs: Date.now() };
      try {
        const idToken = await firebaseUser.getIdToken();
        const statusRes = await refreshEntitlementStatusFromServer({
          restaurantId: billingId,
          restaurantName: restaurantNameRef.current,
          deviceId: deviceId || (await getOrCreateDeviceId()),
          idToken,
        });
        if (!cancelled) {
          setCommercialConfig(statusRes.commercialConfig);
          setEntitlement(statusRes.entitlement);
          setAdFreeVerified(statusRes.entitlement.adFreeActive);
          if (statusRes.isPlatformAdmin) setIsPlatformAdmin(true);
        }
      } catch {
        // Offline or unreachable backend: preserve evaluated offline ECDSA state
      }
    };
    syncEntitlementState();
    return () => {
      cancelled = true;
    };
  }, [isCloudLinked, isOnline, firebaseUser, restaurant.id, deviceId]);

  const cashMethodIds = useMemo(
    () => new Set(restaurant.paymentMethods.filter((m) => m.isCash).map((m) => m.id)),
    [restaurant.paymentMethods]
  );

  // Automatic Outbox sync when online, linked, & permitted by active license
  const syncNow = useCallback(async () => {
    if (!effectiveCloudSyncEnabled || !isOnline || !firebaseUser || syncingRef.current) return;
    syncingRef.current = true;
    const scope = activeSyncScopeRef.current;
    const epoch=sessionEpochRef.current;
    const stillCurrent=()=>Boolean(scope)&&activeSyncScopeRef.current===scope&&sessionEpochRef.current===epoch&&auth.currentUser?.uid===firebaseUser.uid;
    setIsSyncing(true);
    try {
      await processOutboxQueue(
        restaurant.id,
        firebaseUser.uid,
        restaurant.taxRate,
        restaurant.incRate,
        cashMethodIds,
        role,
        async delta=>{if(stillCurrent())await applyLocalDelta(delta);},
        stillCurrent
      );
    } finally {
      syncingRef.current = false;
      setIsSyncing(false);
    }
  }, [
    effectiveCloudSyncEnabled,
    isOnline,
    firebaseUser,
    restaurant.id,
    restaurant.taxRate,
    restaurant.incRate,
    cashMethodIds,
    role,
    applyLocalDelta,
  ]);

  useEffect(() => {
    if (!effectiveCloudSyncEnabled || !isOnline || isSyncing) return;
    const delay = nextOutboxDelayMs(outbox, Date.now());
    if (delay === null) return;
    const timer = window.setTimeout(() => { void syncNow(); }, delay);
    return () => window.clearTimeout(timer);
  }, [effectiveCloudSyncEnabled, isOnline, isSyncing, outbox, syncNow]);

  const syncStatus: SyncStatus = useMemo(() => {
    if (conflicts.length > 0) return 'conflict';
    if (!effectiveCloudSyncEnabled) return 'local_only';
    if (!isOnline) return 'offline';
    if (isSyncing) return 'syncing';
    if (activePendingOutbox.length > 0 || failedOutboxOps.length > 0) return 'pending';
    return 'synced';
  }, [
    conflicts.length,
    effectiveCloudSyncEnabled,
    isOnline,
    isSyncing,
    activePendingOutbox.length,
    failedOutboxOps.length,
  ]);

  const playKitchenBell = useCallback(() => {
    if (!kitchenSoundEnabled) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.46);
    } catch {
      // Browser autoplay restriction before user interaction
    }
  }, [kitchenSoundEnabled]);

  useEffect(() => {
    const pendingCount = orders.filter((o) => o.status === 'pending').length;
    if (ready && pendingCount > prevPendingKitchenCountRef.current) {
      playKitchenBell();
    }
    prevPendingKitchenCountRef.current = pendingCount;
  }, [orders, ready, playKitchenBell]);

  const activeCashSession = useMemo(
    () => cashSessions.find((s) => s.status === 'open') || null,
    [cashSessions]
  );

  // ==========================================================
  // MUTATIONS (ATOMIC INDEXEDDB + DEBOUNCED DRAFTS + SURGICAL DELTAS)
  // ==========================================================
  const dismissRevocationNotice = useCallback(() => setRevocationNotice(''), []);

  const cancelPendingDraftTimer = useCallback((orderId: string) => {
    const existingTimer = draftDebounceTimersRef.current.get(orderId);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      draftDebounceTimersRef.current.delete(orderId);
    }
    draftBaseVersionRef.current.delete(orderId);
  }, []);

  const setTheme = useCallback(async (next: ThemeMode) => {
    setThemeState(next);
    if (next === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    await setMeta('theme', next);
  }, []);

  const setLocalRole = useCallback(
    async (r: UserRole) => {
      if (hasCloudRestaurantRecord) {
        throw new Error('En modo nube tu rol es asignado únicamente por un administrador.');
      }
      setLocalRoleState(r);
      await setMeta('localRole', r);
    },
    [hasCloudRestaurantRecord]
  );

  const setLocalUserName = useCallback(async (name: string) => {
    const clean = name.trim().slice(0, 80) || 'Usuario';
    setLocalUserNameState(clean);
    await setMeta('localUserName', clean);
  }, []);

  const setKitchenSoundEnabled = useCallback(async (enabled: boolean) => {
    setKitchenSoundState(enabled);
    await setMeta('kitchenSoundEnabled', enabled);
  }, []);

  const updateRestaurantConfig = useCallback(
    async (patch: Partial<RestaurantConfig>) => {
      if (!canRoleEditRestaurantConfig(role)) {
        throw new Error('Solo un administrador puede modificar la configuración del restaurante.');
      }
      const {
        plan: _ignoredPlan,
        ownerId: _ignoredOwner,
        id: _ignoredId,
        ...safePatch
      } = patch;

      const safeLogo =
        safePatch.logoDataUrl !== undefined
          ? isSafeLocalImageDataUrl(safePatch.logoDataUrl)
            ? safePatch.logoDataUrl
            : restaurant.logoDataUrl
          : restaurant.logoDataUrl;

      const updated: RestaurantConfig = {
        ...restaurant,
        ...safePatch,
        logoDataUrl: safeLogo,
        taxRate:
          safePatch.taxRate !== undefined
            ? Math.max(0, Math.min(100, Number(safePatch.taxRate) || 0))
            : restaurant.taxRate,
        incRate:
          safePatch.incRate !== undefined
            ? Math.max(0, Math.min(100, Number(safePatch.incRate) || 0))
            : restaurant.incRate,
        suggestedTipRate:
          safePatch.suggestedTipRate !== undefined
            ? Math.max(0, Math.min(100, Number(safePatch.suggestedTipRate) || 0))
            : restaurant.suggestedTipRate,
        plan: restaurant.plan,
        version: restaurant.version + 1,
        updatedAtMs: Date.now(),
      };
      const res = await commitLocalMutation({
        restaurant: updated,
        ...(isCloudLinked ? {outboxOps:[{
          restaurantId:updated.id, uid:activeUid, tenantKey:activeTenantKey,
          entityType:'restaurant' as const, entityId:updated.id, action:'upsert' as const,
          baseVersion:restaurant.version, payload:updated, priority:'normal' as const,
        }]} : {}),
      });
      await applyLocalDelta({restaurant:updated, ...(res.tenantOutbox ? {outbox:res.tenantOutbox} : {})});
    },
    [role, restaurant, isCloudLinked, activeUid, activeTenantKey, applyLocalDelta]
  );

  const saveFloorPlan = useCallback(
    async (nextTables: TableNode[], nextZones: ZoneDefinition[]) => {
      if (!canRoleManageFloorPlan(role)) {
        throw new Error('Solo un administrador puede editar la distribución de mesas.');
      }
      const prevMap = new Map(tables.map((t) => [t.id, t]));
      const nextMap = new Map(nextTables.map((t) => [t.id, t]));
      const changedTables: TableNode[] = [];

      for (const nt of nextTables) {
        const prev = prevMap.get(nt.id);
        const hasChanged =
          !prev ||
          prev.x !== nt.x ||
          prev.y !== nt.y ||
          prev.width !== nt.width ||
          prev.height !== nt.height ||
          prev.rotation !== nt.rotation ||
          prev.name !== nt.name ||
          prev.number !== nt.number ||
          prev.capacity !== nt.capacity ||
          prev.shape !== nt.shape ||
          prev.kind !== nt.kind ||
          prev.zoneId !== nt.zoneId;

        if (hasChanged) {
          changedTables.push({
            ...nt,
            restaurantId: restaurant.id,
            version: (prev?.version || 0) + 1,
            updatedAtMs: Date.now(),
          });
        }
      }

      for (const prev of tables) {
        if (!nextMap.has(prev.id)) {
          changedTables.push({
            ...prev,
            deleted: true,
            version: prev.version + 1,
            updatedAtMs: Date.now(),
          });
        }
      }

      const zonesChanged = JSON.stringify(restaurant.zones) !== JSON.stringify(nextZones);
      const updatedRest: RestaurantConfig | undefined = zonesChanged
        ? {
            ...restaurant,
            zones: nextZones,
            version: restaurant.version + 1,
            updatedAtMs: Date.now(),
          }
        : undefined;

      const outboxOps: Parameters<typeof commitLocalMutation>[0]['outboxOps'] = [];
      if (isCloudLinked) {
        for (const ct of changedTables) {
          outboxOps.push({
            restaurantId: restaurant.id,
            uid: activeUid,
            tenantKey: activeTenantKey,
            entityType: 'table',
            entityId: ct.id,
            action: 'upsert',
            baseVersion: ct.version - 1,
            payload: ct,
            priority: 'normal',
          });
        }
        if (updatedRest) {
          outboxOps.push({
            restaurantId: restaurant.id,
            uid: activeUid,
            tenantKey: activeTenantKey,
            entityType: 'restaurant',
            entityId: updatedRest.id,
            action: 'upsert',
            baseVersion: restaurant.version,
            payload: updatedRest,
            priority: 'normal',
          });
        }
      }

      if (changedTables.length > 0 || updatedRest) {
        const res = await commitLocalMutation({
          ...(updatedRest ? { restaurant: updatedRest } : {}),
          ...(changedTables.length > 0 ? { tables: changedTables } : {}),
          ...(outboxOps.length > 0 ? { outboxOps } : {}),
        });
        await applyLocalDelta({
          ...(updatedRest ? { restaurant: updatedRest } : {}),
          ...(changedTables.length > 0 ? { tables: changedTables } : {}),
          ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
        });
      }
    },
    [role, tables, restaurant, isCloudLinked, activeUid, activeTenantKey, applyLocalDelta]
  );

  const updateTableStatus = useCallback(
    async (tableId: string, status: TableStatus, patch?: Partial<TableNode>) => {
      if (!canRoleUpdateTableStatus(role, status)) {
        throw new Error('No tienes permisos para cambiar la mesa a este estado.');
      }
      const target = tables.find((t) => t.id === tableId);
      if (!target) return;
      const updated: TableNode = {
        ...target,
        ...(role === 'cocina' ? {} : patch),
        status,
        version: target.version + 1,
        updatedAtMs: Date.now(),
      };
      const res = await commitLocalMutation({
        tables: [updated],
        ...(isCloudLinked
          ? {
              outboxOps: [
                {
                  restaurantId: restaurant.id,
                  uid: activeUid,
                  tenantKey: activeTenantKey,
                  entityType: 'table',
                  entityId: updated.id,
                  action: 'upsert',
                  baseVersion: target.version,
                  payload: updated,
                  priority: 'high',
                },
              ],
            }
          : {}),
      });
      await applyLocalDelta({
        tables: [updated],
        ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
      });
    },
    [role, tables, isCloudLinked, restaurant.id, activeUid, activeTenantKey, applyLocalDelta]
  );

  const transferTableOrder = useCallback(
    async (fromTableId: string, toTableId: string) =>
      runWithOpLock(`transfer:${fromTableId}`, async () => {
        if (!canRoleEditOrderItems(role)) {
          throw new Error('Tu rol no tiene permiso para transferir mesas.');
        }
        const fromTable = tables.find((t) => t.id === fromTableId);
        const toTable = tables.find((t) => t.id === toTableId);
        if (!fromTable || !toTable || !fromTable.currentOrderId) return;
        if (toTable.currentOrderId) throw new Error('La mesa destino ya tiene un pedido activo.');

        const order = ordersRef.current.find((o) => o.id === fromTable.currentOrderId);
        if (!order || isTerminalOrderStatus(order.status)) return;

        cancelPendingDraftTimer(order.id);
        const now = Date.now();
        const updatedOrder: OrderRecord = {
          ...order,
          tableId: toTable.id,
          tableName: toTable.name,
          version: order.version + 1,
          updatedAtMs: now,
        };
        const updatedTo: TableNode = {
          ...toTable,
          status: fromTable.status === 'available' ? 'occupied' : fromTable.status,
          currentOrderId: order.id,
          guestCount: fromTable.guestCount || order.guestCount,
          occupiedAt: fromTable.occupiedAt || now,
          version: toTable.version + 1,
          updatedAtMs: now,
        };
        const updatedFrom: TableNode = {
          ...fromTable,
          status: 'available',
          currentOrderId: undefined,
          guestCount: undefined,
          occupiedAt: undefined,
          version: fromTable.version + 1,
          updatedAtMs: now,
        };

        const res = await commitLocalMutation({
          orders: [updatedOrder],
          tables: [updatedFrom, updatedTo],
          ...(isCloudLinked
            ? {
                outboxOps: [
                  {
                    restaurantId: restaurant.id,
                    uid: activeUid,
                    tenantKey: activeTenantKey,
                    operationId: generateLocalId('op_trf'),
                    entityType: 'order',
                    entityId: updatedOrder.id,
                    action: 'upsert',
                    baseVersion: order.version,
                    payload: updatedOrder,
                    meta: {
                      kind: 'table_transfer',
                      tableId: fromTable.id,
                      targetTableId: toTable.id,
                    },
                    priority: 'high',
                  },
                ],
              }
            : {}),
        });
        await applyLocalDelta({
          orders: [updatedOrder],
          tables: [updatedFrom, updatedTo],
          ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
        });
      }),
    [
      runWithOpLock,
      role,
      tables,
      cancelPendingDraftTimer,
      isCloudLinked,
      restaurant.id,
      activeUid,
      activeTenantKey,
      applyLocalDelta,
    ]
  );

  const mergeTableOrders = useCallback(
    async (sourceTableId: string, targetTableId: string) =>
      runWithOpLock(`merge:${sourceTableId}:${targetTableId}`, async () => {
        if (!canRoleEditOrderItems(role)) {
          throw new Error('Tu rol no tiene permiso para unir mesas.');
        }
        const srcTable = tables.find((t) => t.id === sourceTableId);
        const dstTable = tables.find((t) => t.id === targetTableId);
        if (!srcTable?.currentOrderId || !dstTable?.currentOrderId) return;

        const srcOrder = ordersRef.current.find((o) => o.id === srcTable.currentOrderId);
        const dstOrder = ordersRef.current.find((o) => o.id === dstTable.currentOrderId);
        if (!srcOrder || !dstOrder) return;
        if(srcOrder.appliedMenuOffer||dstOrder.appliedMenuOffer)throw new Error('Retira la promoción antes de unir cuentas.');
        await assertNoPendingPromotion(srcOrder.restaurantId,srcOrder.id);await assertNoPendingPromotion(dstOrder.restaurantId,dstOrder.id);
        if (isTerminalOrderStatus(srcOrder.status) || isTerminalOrderStatus(dstOrder.status)) {
          throw new Error('No se pueden fusionar pedidos ya pagados o cancelados.');
        }
        if (
          role === 'mesero' &&
          (srcOrder.payments.length > 0 || dstOrder.payments.length > 0)
        ) {
          throw new Error('Solo Cajero o Administrador pueden unir cuentas con pagos registrados.');
        }

        cancelPendingDraftTimer(srcOrder.id);
        cancelPendingDraftTimer(dstOrder.id);

        const now = Date.now();
        const combinedItems = mergeOrderItemsConcurrent(srcOrder.items, dstOrder.items);
        const { payments: combinedPayments, paidAmount } = mergeOrderPaymentsIdempotent(
          dstOrder.payments,
          srcOrder.payments
        );
        const totals = calculateOrderTotals({
          items: combinedItems,
          discount: roundCOP(dstOrder.discount + srcOrder.discount),
          taxRate: restaurant.taxRate,
          incRate: restaurant.incRate,
          tipAmount: roundCOP(dstOrder.tip + srcOrder.tip),
        });

        const updatedDstOrder: OrderRecord = {
          ...dstOrder,
          items: combinedItems,
          payments: combinedPayments,
          paidAmount,
          guestCount: (dstOrder.guestCount || 0) + (srcOrder.guestCount || 0),
          ...totals,
          version: dstOrder.version + 1,
          updatedAtMs: now,
        };
        const cancelledSrcOrder: OrderRecord = {
          ...srcOrder,
          status: 'cancelled',
          closedAtMs: now,
          version: srcOrder.version + 1,
          updatedAtMs: now,
        };
        const freedSrcTable: TableNode = {
          ...srcTable,
          status: 'available',
          currentOrderId: undefined,
          guestCount: undefined,
          occupiedAt: undefined,
          version: srcTable.version + 1,
          updatedAtMs: now,
        };

        const res = await commitLocalMutation({
          orders: [updatedDstOrder, cancelledSrcOrder],
          tables: [freedSrcTable],
          ...(isCloudLinked
            ? {
                outboxOps: [
                  {
                    restaurantId: restaurant.id,
                    uid: activeUid,
                    tenantKey: activeTenantKey,
                    operationId: generateLocalId('op_mrg'),
                    entityType: 'order',
                    entityId: updatedDstOrder.id,
                    action: 'upsert',
                    baseVersion: dstOrder.version,
                    payload: updatedDstOrder,
                    meta: {
                      kind: 'table_merge',
                      tableId: srcTable.id,
                      targetTableId: dstTable.id,
                      relatedOrderId: srcOrder.id,
                    },
                    priority: 'high',
                  },
                ],
              }
            : {}),
        });
        await applyLocalDelta({
          orders: [updatedDstOrder, cancelledSrcOrder],
          tables: [freedSrcTable],
          ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
        });
      }),
    [
      runWithOpLock,
      role,
      tables,
      cancelPendingDraftTimer,
      restaurant.taxRate,
      restaurant.incRate,
      restaurant.id,
      isCloudLinked,
      activeUid,
      activeTenantKey,
      applyLocalDelta,
    ]
  );

  const saveProduct = useCallback(
    async (product: MenuProduct) => {
      if (!canRoleManageMenu(role)) {
        throw new Error('Solo un administrador puede modificar productos del menú.');
      }
      const existing = products.find((p) => p.id === product.id);
      const cleanImageUrl =
        product.imageUrl && product.imageUrl.trim()
          ? isSafeHttpUrl(product.imageUrl)
            ? product.imageUrl.trim().slice(0, 400)
            : (() => {
                throw new Error('La URL de imagen debe iniciar por https:// y ser válida.');
              })()
          : undefined;
      const cleanLocalImg =
        product.localImageDataUrl && isSafeLocalImageDataUrl(product.localImageDataUrl)
          ? product.localImageDataUrl
          : undefined;

      const updated: MenuProduct = {
        ...product,
        restaurantId: restaurant.id,
        price: Math.max(0, Math.min(100_000_000, roundCOP(product.price))),
        imageUrl: cleanImageUrl,
        localImageDataUrl: cleanLocalImg,
        deleted: false,
        version: (existing?.version || 0) + 1,
        updatedAtMs: Date.now(),
      };
      const res = await commitLocalMutation({
        products: [updated],
        ...(isCloudLinked
          ? {
              outboxOps: [
                {
                  restaurantId: restaurant.id,
                  uid: activeUid,
                  tenantKey: activeTenantKey,
                  entityType: 'product',
                  entityId: updated.id,
                  action: 'upsert',
                  baseVersion: existing?.version || 0,
                  payload: updated,
                  priority: 'normal',
                },
              ],
            }
          : {}),
      });
      await applyLocalDelta({
        products: [updated],
        ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
      });
    },
    [role, products, restaurant.id, isCloudLinked, activeUid, activeTenantKey, applyLocalDelta]
  );

  const deleteProduct = useCallback(
    async (productId: string) => {
      if (!canRoleManageMenu(role)) {
        throw new Error('Solo un administrador puede eliminar productos del menú.');
      }
      const existing = products.find((p) => p.id === productId);
      if (!existing) return;
      const tombstone: MenuProduct = {
        ...existing,
        deleted: true,
        version: existing.version + 1,
        updatedAtMs: Date.now(),
      };
      const res = await commitLocalMutation({
        products: [tombstone],
        ...(isCloudLinked
          ? {
              outboxOps: [
                {
                  restaurantId: restaurant.id,
                  uid: activeUid,
                  tenantKey: activeTenantKey,
                  entityType: 'product',
                  entityId: tombstone.id,
                  action: 'upsert',
                  baseVersion: existing.version,
                  payload: tombstone,
                  priority: 'normal',
                },
              ],
            }
          : {}),
      });
      await applyLocalDelta({
        products: [tombstone],
        ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
      });
    },
    [role, products, isCloudLinked, restaurant.id, activeUid, activeTenantKey, applyLocalDelta]
  );

  const saveCategories = useCallback(
    async (categories: CategoryDefinition[]) => {
      if (!canRoleManageMenu(role)) {
        throw new Error('Solo un administrador puede modificar categorías.');
      }
      await updateRestaurantConfig({ categories });
    },
    [role, updateRestaurantConfig]
  );

  const computeNextDistributedOrderNumber = useCallback((): {
    orderNumber: number;
    nextSeq: number;
  } => {
    const seq = Math.max(1, nextOrderNumberRef.current);
    nextOrderNumberRef.current = seq + 1;
    const slot = deriveDeviceSlot(deviceId || activeUid);
    return {
      orderNumber: allocateUniqueOrderNumber(seq, slot),
      nextSeq: seq + 1,
    };
  }, [deviceId, activeUid]);

  const openOrGetTableOrder = useCallback(
    async (tableId: string, guestCount = 2): Promise<OrderRecord> =>
      runWithOpLock(`openTable:${tableId}`, async () => {
        if (!canRoleEditOrderItems(role)) {
          throw new Error('Tu rol no puede abrir pedidos en mesa.');
        }
        const table = tables.find((t) => t.id === tableId);
        if (!table) throw new Error('Mesa no encontrada');

        if (table.currentOrderId) {
          const existingOrder = ordersRef.current.find((o) => o.id === table.currentOrderId);
          if (existingOrder && !isTerminalOrderStatus(existingOrder.status)) {
            return existingOrder;
          }
        }

        const fallbackActiveOrder = ordersRef.current.find(
          (o) => o.tableId === tableId && !isTerminalOrderStatus(o.status)
        );
        if (fallbackActiveOrder) {
          return fallbackActiveOrder;
        }

        assertNewOrderSession();
        const now = Date.now();
        const { orderNumber, nextSeq } = computeNextDistributedOrderNumber();
        const cleanGuests = Math.max(1, Math.min(50, Math.round(guestCount || 2)));
        const newOrder: OrderRecord = {
          id: generateLocalId('ord'),
          restaurantId: restaurant.id,
          orderNumber,
          tableId: table.id,
          tableName: table.name,
          orderType: 'dine_in',
          status: 'open',
          items: [],
          subtotal: 0,
          discount: 0,
          ivaTax: 0,
          incTax: 0,
          tax: 0,
          tip: 0,
          total: 0,
          paidAmount: 0,
          payments: [],
          waiterId: firebaseUser?.uid || 'local_user',
          waiterName: userName,
          guestCount: cleanGuests,
          openedAtMs: now,
          version: 1,
          updatedAtMs: now,
        };

        const updatedTable: TableNode = {
          ...table,
          status: 'occupied',
          currentOrderId: newOrder.id,
          guestCount: cleanGuests,
          occupiedAt: now,
          version: table.version + 1,
          updatedAtMs: now,
        };

        const res = await commitLocalMutation({
          orders: [newOrder],
          tables: [updatedTable],
          meta: [{ key: orderSeqMetaKey(activeTenantKey), value: nextSeq }],
          ...(isCloudLinked
            ? {
                outboxOps: [
                  {
                    restaurantId: restaurant.id,
                    uid: activeUid,
                    tenantKey: activeTenantKey,
                    operationId: generateLocalId('op_open'),
                    entityType: 'order',
                    entityId: newOrder.id,
                    action: 'upsert',
                    baseVersion: 0,
                    payload: newOrder,
                    meta: {
                      kind: 'open_table_order',
                      tableId: table.id,
                    },
                    priority: 'high',
                  },
                ],
              }
            : {}),
        });
        await applyLocalDelta({
          orders: [newOrder],
          tables: [updatedTable],
          nextOrderNumber: nextSeq,
          ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
        });
        return newOrder;
      }),
    [
      runWithOpLock,
      role,
      tables,
      computeNextDistributedOrderNumber,
      restaurant.id,
      firebaseUser,
      userName,
      activeTenantKey,
      isCloudLinked,
      activeUid,
      applyLocalDelta,
    ]
  );

  const createDirectOrder = useCallback(
    async (
      orderType: Extract<OrderType, 'takeaway' | 'direct'>,
      label?: string
    ): Promise<OrderRecord> =>
      runWithOpLock('createDirectOrder', async () => {
        if (!canRoleEditOrderItems(role)) {
          throw new Error('Tu rol no puede crear pedidos.');
        }
        assertNewOrderSession();
        const now = Date.now();
        const { orderNumber, nextSeq } = computeNextDistributedOrderNumber();
        const newOrder: OrderRecord = {
          id: generateLocalId('ord'),
          restaurantId: restaurant.id,
          orderNumber,
          tableName:
            label || (orderType === 'takeaway' ? `Para llevar #${orderNumber}` : `Directo #${orderNumber}`),
          orderType,
          status: 'open',
          items: [],
          subtotal: 0,
          discount: 0,
          ivaTax: 0,
          incTax: 0,
          tax: 0,
          tip: 0,
          total: 0,
          paidAmount: 0,
          payments: [],
          waiterId: firebaseUser?.uid || 'local_user',
          waiterName: userName,
          openedAtMs: now,
          version: 1,
          updatedAtMs: now,
        };
        const res = await commitLocalMutation({
          orders: [newOrder],
          meta: [{ key: orderSeqMetaKey(activeTenantKey), value: nextSeq }],
          ...(isCloudLinked
            ? {
                outboxOps: [
                  {
                    restaurantId: restaurant.id,
                    uid: activeUid,
                    tenantKey: activeTenantKey,
                    entityType: 'order',
                    entityId: newOrder.id,
                    action: 'upsert',
                    baseVersion: 0,
                    payload: newOrder,
                    priority: 'high',
                  },
                ],
              }
            : {}),
        });
        await applyLocalDelta({
          orders: [newOrder],
          nextOrderNumber: nextSeq,
          ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
        });
        return newOrder;
      }),
    [
      runWithOpLock,
      role,
      computeNextDistributedOrderNumber,
      restaurant.id,
      firebaseUser,
      userName,
      activeTenantKey,
      isCloudLinked,
      activeUid,
      applyLocalDelta,
    ]
  );

  /**
   * Commits draft edits locally in IndexedDB + React immediately, and debounces outbox enqueuing
   * to coalesce rapid item taps/notes without delaying kitchen send or checkout.
   */
  const updateOrderDraft = useCallback(
    async (orderId: string, items: OrderItem[], discount?: number, tip?: number) => {
      if (!canRoleEditOrderItems(role)) {
        throw new Error('Tu rol no puede modificar productos de un pedido.');
      }
      const existing = ordersRef.current.find((o) => o.id === orderId);
      if (!existing) return;
      await assertNoPendingPromotion(existing.restaurantId,existing.id);
      if (isTerminalOrderStatus(existing.status)) {
        throw new Error('Los pedidos pagados o cancelados son inmutables.');
      }

      const sanitizedItems = items.slice(0, 100).map((it) => ({
        ...it,
        unitPrice: Math.max(0, roundCOP(it.unitPrice)),
        variantPrice: Math.max(0, roundCOP(it.variantPrice || 0)),
        quantity: Math.max(1, Math.min(200, Math.round(it.quantity || 1))),
        addons: (it.addons || []).map((a) => ({
          ...a,
          extraPrice: Math.max(0, roundCOP(a.extraPrice)),
        })),
      }));

      const canDiscountOrTip = canRoleApplyDiscountOrTip(role);
      const requestedDiscount = canDiscountOrTip ? discount ?? existing.discount : existing.discount;
      const requestedTip = canDiscountOrTip ? tip ?? existing.tip : existing.tip;
      if(!canKeepAppliedMenuOffer(existing.appliedMenuOffer,sanitizedItems,requestedDiscount))throw new Error('Retira la promoción antes de modificar los productos o el descuento.');

      const totals = calculateOrderTotals({
        items: sanitizedItems,
        discount: requestedDiscount,
        taxRate: restaurant.taxRate,
        incRate: restaurant.incRate,
        tipAmount: requestedTip,
      });

      const updated: OrderRecord = {
        ...existing,
        items: sanitizedItems,
        ...totals,
        version: existing.version + 1,
        updatedAtMs: Date.now(),
      };

      const baseVer = draftBaseVersionRef.current.get(orderId) ?? existing.version;
      cancelPendingDraftTimer(orderId);
      const res = await commitLocalMutation({
        orders: [updated],
        ...(isCloudLinked ? {outboxOps:[{
          restaurantId:restaurant.id, uid:activeUid, tenantKey:activeTenantKey,
          entityType:'order' as const, entityId:updated.id, action:'upsert' as const,
          baseVersion:baseVer, payload:updated, priority:'normal' as const,
        }]} : {}),
      });
      await applyLocalDelta({orders:[updated], ...(res.tenantOutbox ? {outbox:res.tenantOutbox} : {})});
    },
    [
      role,
      restaurant.taxRate,
      restaurant.incRate,
      restaurant.id,
      isCloudLinked,
      activeUid,
      activeTenantKey,
      applyLocalDelta,
    ]
  );

  // Staged context action. Not exposed by checkout UI until settlement and recovery are ready.
  const authorizePromotionalCheckout=useCallback(async(orderId:string):Promise<CheckoutClaim>=>{
    const order=ordersRef.current.find(o=>o.id===orderId),user=firebaseUser,session=accountSessionRef.current;
    const cash=activeCashSession,scope=activeSyncScopeRef.current,epoch=sessionEpochRef.current;
    const generation=session.generation;
    if(!user||!order?.appliedMenuOffer||!cloudRestaurantId||order.restaurantId!==cloudRestaurantId||!cash||cash.restaurantId!==cloudRestaurantId||cash.status!=='open'||!scope||!isOnline||!effectiveCloudSyncEnabled||syncingRef.current||!entitlement.proSyncActive||!entitlement.verified||entitlement.proExpired||entitlement.clockTampered||entitlement.offlineExpired||!['admin','cajero'].includes(role)||session.mode!=='active'||typeof generation!=='number'||!Number.isSafeInteger(generation)||generation<1)throw new Error('Conecta y sincroniza la cuenta y caja antes de solicitar autorización.');
    const current=()=>!!scope&&activeSyncScopeRef.current===scope&&sessionEpochRef.current===epoch&&auth.currentUser?.uid===user.uid&&boundAccountScope()===user.uid&&accountSessionRef.current.mode==='active'&&accountSessionRef.current.generation===generation&&Number(accountSessionRef.current.expiresAtMs)>Date.now()&&ordersRef.current.find(o=>o.id===orderId)?.version===order.version;
    if(!current())throw new Error('La sesión o cuenta cambió.');
    const tokenResult=await user.getIdTokenResult(),deviceId=await getOrCreateDeviceId();
    const authTimeSec=tokenResult.claims.auth_time;
    if(!current()||typeof authTimeSec!=='number'||!Number.isSafeInteger(authTimeSec)||authTimeSec<1)throw new Error('Valida nuevamente la sesión.');
    return authorizeCheckoutAttempt({uid:user.uid,restaurantId:cloudRestaurantId,orderId,orderVersion:order.version,cashSessionId:cash.id,deviceId,generation},tokenResult.token,current,fetch,authTimeSec);
  },[firebaseUser,cloudRestaurantId,activeCashSession,isOnline,effectiveCloudSyncEnabled,entitlement,role]);

  // Staged action: a verified claim must be obtained before money is received.
  const settlePromotionalCheckout=useCallback(async(claim:CheckoutClaim,payment:{tip:number;payments:CheckoutSettlementPayment[]}):Promise<OrderRecord>=>{
    const user=firebaseUser,session=accountSessionRef.current,scope=activeSyncScopeRef.current,epoch=sessionEpochRef.current;
    if(!user||!scope||!isOnline||!effectiveCloudSyncEnabled||!entitlement.proSyncActive||!entitlement.verified||entitlement.proExpired||entitlement.clockTampered||entitlement.offlineExpired||!['admin','cajero'].includes(role)||claim.uid!==user.uid||claim.restaurantId!==cloudRestaurantId||session.mode!=='active'||session.generation!==claim.generation)throw new Error('No se puede confirmar el cobro. Conserva el intento y solicita revisión.');
    const current=()=>activeSyncScopeRef.current===scope&&sessionEpochRef.current===epoch&&auth.currentUser?.uid===user.uid&&boundAccountScope()===user.uid&&accountSessionRef.current.mode==='active'&&accountSessionRef.current.generation===claim.generation&&Number(accountSessionRef.current.expiresAtMs)>Date.now();
    const token=await user.getIdTokenResult(),deviceId=await getOrCreateDeviceId();
    const authTimeSec:unknown=token.claims.auth_time;
    if(!current()||typeof authTimeSec!=='number'||authTimeSec!==claim.authTimeSec||deviceId!==claim.deviceId)throw new Error('La sesión cambió. No repitas el cobro.');
    const receipt=await submitCheckoutSettlement(claim,payment,token.token,current,claim.authTimeSec);
    const journal=await readCheckoutSettlement(user.uid,claim.restaurantId,claim.orderId);
    if(!journal||!current())throw new Error('El cobro requiere conciliación. No recibas dinero nuevamente.');
    const snapshots=await fetchCheckoutReconciliation(claim.restaurantId,claim.orderId,claim.cashSessionId);
    if(!current()||!await completeCheckoutSettlement({journal,receipt,...snapshots})||!current())throw new Error('El cobro fue enviado, pero requiere conciliación. No lo repitas.');
    await applyLocalDelta({orders:[snapshots.order],cashSessions:[snapshots.cash],...(snapshots.table?{tables:[snapshots.table]}:{})});
    return snapshots.order;
  },[firebaseUser,cloudRestaurantId,isOnline,effectiveCloudSyncEnabled,entitlement,role,applyLocalDelta]);

  // Read-only owner recovery must remain available after Pro expiry.
  const inspectPromotionalCheckout=useCallback(async(orderId:string):Promise<CheckoutRecoveryInspection>=>{
    const user=firebaseUser,session=accountSessionRef.current,epoch=sessionEpochRef.current,generation=session.generation;
    if(!user||!cloudRestaurantId||restaurant.id!==cloudRestaurantId||restaurant.ownerId!==user.uid||role!=='admin'||!isOnline||session.mode!=='active'||typeof generation!=='number'||!Number.isSafeInteger(generation)||generation<1)throw new Error('Solo el propietario con sesión vigente puede revisar este cobro.');
    const current=()=>sessionEpochRef.current===epoch&&auth.currentUser?.uid===user.uid&&boundAccountScope()===user.uid&&restaurantIdRef.current===cloudRestaurantId&&accountSessionRef.current.mode==='active'&&accountSessionRef.current.generation===generation&&Number(accountSessionRef.current.expiresAtMs)>Date.now();
    const token=await user.getIdToken(),deviceId=await getOrCreateDeviceId();
    if(!current())throw new Error('La sesión cambió.');
    return inspectCheckoutRecovery({restaurantId:cloudRestaurantId,orderId,deviceId,generation},token,current);
  },[firebaseUser,cloudRestaurantId,restaurant.id,restaurant.ownerId,role,isOnline]);

  const releasePromotionalCheckout=useCallback(async(orderId:string,inspection:Extract<CheckoutRecoveryInspection,{outcome:'pending_review'}>,reason:string,noMoneyReceived:true):Promise<OrderRecord>=>{
    const user=firebaseUser,session=accountSessionRef.current,epoch=sessionEpochRef.current,generation=session.generation;
    if(!user||!cloudRestaurantId||restaurant.id!==cloudRestaurantId||restaurant.ownerId!==user.uid||role!=='admin'||!isOnline||session.mode!=='active'||typeof generation!=='number'||!Number.isSafeInteger(generation)||generation<1||noMoneyReceived!==true)throw new Error('Solo el propietario con sesión vigente puede liberar la reserva.');
    const current=()=>sessionEpochRef.current===epoch&&auth.currentUser?.uid===user.uid&&boundAccountScope()===user.uid&&restaurantIdRef.current===cloudRestaurantId&&accountSessionRef.current.mode==='active'&&accountSessionRef.current.generation===generation&&Number(accountSessionRef.current.expiresAtMs)>Date.now();
    const [token,deviceId,pending]=await Promise.all([user.getIdToken(),getOrCreateDeviceId(),readCheckoutSettlement(user.uid,cloudRestaurantId,orderId)]);
    if(!current()||pending)throw new Error('Existe un registro financiero pendiente o la sesión cambió. Revisa los pagos antes de liberar.');
    if(!await reserveCheckoutRelease({uid:user.uid,restaurantId:cloudRestaurantId,orderId,inspection,reason,noMoneyReceived})||!current())throw new Error('No se pudo conservar la solicitud exacta de liberación. Revisa la reserva.');
    const journal=await readCheckoutRelease(user.uid,cloudRestaurantId,orderId);
    if(!journal||!current())throw new Error('La liberación requiere revisión.');
    const audit=await releaseCheckoutRecovery({restaurantId:cloudRestaurantId,orderId,deviceId,generation,ownerUid:user.uid,inspection:journal.inspection,reason:journal.reason,noMoneyReceived:journal.noMoneyReceived},token,current);
    const remote=await fetchOwnerRecoverySnapshots({restaurantId:cloudRestaurantId,orderId,deviceId,generation,attemptId:audit.attemptId,kind:'released'},token,current);
    if(remote.kind!=='released'||remote.audit.attemptId!==audit.attemptId||remote.audit.originalVersion!==audit.originalVersion||remote.audit.resolvedVersion!==audit.resolvedVersion||remote.audit.ownerUid!==audit.ownerUid||remote.audit.reason!==audit.reason||remote.audit.resolvedAtMs!==audit.resolvedAtMs||remote.audit.previousPaidAmount!==audit.previousPaidAmount||remote.audit.cashSessionId!==audit.cashSessionId||remote.audit.claimedBy!==audit.claimedBy)throw new Error('La auditoría remota no coincide.');
    const order=mapFirestoreOrder(remote.order);
    if(!current()||!await completeCheckoutRelease({uid:user.uid,audit,order})||!current())throw new Error('La liberación requiere conciliación local. No recibas dinero hasta verificar el estado.');
    await applyLocalDelta({orders:[order]});
    return order;
  },[firebaseUser,cloudRestaurantId,restaurant.id,restaurant.ownerId,role,isOnline,applyLocalDelta]);

  const reconcilePromotionalCheckout=useCallback(async(orderId:string,inspection:Extract<CheckoutRecoveryInspection,{outcome:'pending_review'}>,reason:string,payment:{tip:number;payments:CheckoutSettlementPayment[]},moneyReceived:true):Promise<OrderRecord>=>{
    const user=firebaseUser,session=accountSessionRef.current,epoch=sessionEpochRef.current,generation=session.generation;
    if(!user||!cloudRestaurantId||restaurant.id!==cloudRestaurantId||restaurant.ownerId!==user.uid||role!=='admin'||!isOnline||session.mode!=='active'||typeof generation!=='number'||!Number.isSafeInteger(generation)||generation<1||moneyReceived!==true)throw new Error('Solo el propietario con sesión vigente puede conciliar el dinero recibido.');
    const current=()=>sessionEpochRef.current===epoch&&auth.currentUser?.uid===user.uid&&boundAccountScope()===user.uid&&restaurantIdRef.current===cloudRestaurantId&&accountSessionRef.current.mode==='active'&&accountSessionRef.current.generation===generation&&Number(accountSessionRef.current.expiresAtMs)>Date.now();
    const [token,deviceId]=await Promise.all([user.getIdTokenResult(),getOrCreateDeviceId()]);
    const authTimeSec:unknown=token.claims.auth_time;
    if(!current()||typeof authTimeSec!=='number'||!Number.isSafeInteger(authTimeSec)||authTimeSec<1)throw new Error('La sesión cambió. No repitas el cobro.');
    const receipt=await submitCheckoutRecovery({uid:user.uid,restaurantId:cloudRestaurantId,orderId,inspection,reason,moneyReceived,tip:payment.tip,payments:payment.payments},{deviceId,generation,authTimeSec},token.token,current);
    const journal=await readCheckoutRecovery(user.uid,cloudRestaurantId,orderId);
    if(!journal||!current())throw new Error('El cobro requiere conciliación. No recibas dinero nuevamente.');
    const remote=await fetchOwnerRecoverySnapshots({restaurantId:cloudRestaurantId,orderId,deviceId,generation,attemptId:receipt.attemptId,kind:'settled'},token.token,current);
    if(remote.kind!=='settled'||!await matchesCheckoutRecovery(journal,remote.receipt)||remote.receipt.digest!==receipt.digest||remote.receipt.settledAtMs!==receipt.settledAtMs||remote.receipt.authTimeSec!==receipt.authTimeSec||remote.receipt.deviceId!==receipt.deviceId||remote.receipt.generation!==receipt.generation)throw new Error('El comprobante remoto no coincide.');
    const snapshots={order:mapFirestoreOrder(remote.order),cash:mapFirestoreCashSession(remote.cash),table:remote.table?mapFirestoreTable(remote.table):null};
    if(!current()||!await completeCheckoutRecovery({journal,receipt,...snapshots})||!current())throw new Error('La recuperación requiere conciliación local. No repitas el cobro.');
    await applyLocalDelta({orders:[snapshots.order],cashSessions:[snapshots.cash],...(snapshots.table?{tables:[snapshots.table]}:{})});
    return snapshots.order;
  },[firebaseUser,cloudRestaurantId,restaurant.id,restaurant.ownerId,role,isOnline,applyLocalDelta]);

  const reconcileOriginCheckout=useCallback(async(orderId:string):Promise<OrderRecord>=>{
    const user=firebaseUser,session=accountSessionRef.current,epoch=sessionEpochRef.current,generation=session.generation;
    if(!user||!cloudRestaurantId||restaurant.id!==cloudRestaurantId||!isOnline||!effectiveCloudSyncEnabled||!entitlement.proSyncActive||!entitlement.verified||entitlement.proExpired||entitlement.clockTampered||entitlement.offlineExpired||!['admin','cajero'].includes(role)||session.mode!=='active'||typeof generation!=='number'||!Number.isSafeInteger(generation)||generation<1)throw new Error('Valida la conexión y autorización de este dispositivo antes de consultar la resolución.');
    const current=()=>sessionEpochRef.current===epoch&&auth.currentUser?.uid===user.uid&&boundAccountScope()===user.uid&&restaurantIdRef.current===cloudRestaurantId&&accountSessionRef.current.mode==='active'&&accountSessionRef.current.generation===generation&&Number(accountSessionRef.current.expiresAtMs)>Date.now();
    const [token,deviceId,attempt]=await Promise.all([user.getIdToken(),getOrCreateDeviceId(),readCheckoutAttempt(user.uid,cloudRestaurantId,orderId)]);
    if(!current()||!attempt||attempt.deviceId!==deviceId)throw new Error('No existe un intento verificable de este dispositivo.');
    const remote=await fetchOwnerRecoverySnapshots({restaurantId:cloudRestaurantId,orderId,deviceId,generation,attemptId:attempt.attemptId,kind:'resolved',origin:true},token,current);
    const order=mapFirestoreOrder(remote.order);
    const resolution=remote.kind==='released'?{kind:'released' as const,audit:remote.audit,order}:{kind:'settled' as const,receipt:remote.receipt,order,cash:mapFirestoreCashSession(remote.cash),table:remote.table?mapFirestoreTable(remote.table):null};
    if(!current()||!await completeOriginCheckout({attempt,resolution})||!current())throw new Error('La resolución no coincide con el registro local. No recibas dinero; solicita revisión.');
    await applyLocalDelta({orders:[order],...(resolution.kind==='settled'?{cashSessions:[resolution.cash],...(resolution.table?{tables:[resolution.table]}:{})}:{})});
    return order;
  },[firebaseUser,cloudRestaurantId,restaurant.id,isOnline,effectiveCloudSyncEnabled,entitlement,role,applyLocalDelta]);

  const changeOrderPromotion=useCallback(async(orderId:string,operation:{kind:'apply';quote:OrderOfferQuote}|{kind:'remove';expectedVersion:number})=>
    runWithOpLock('promotion:'+orderId,async()=>{
      const order=ordersRef.current.find(o=>o.id===orderId),user=firebaseUser,session=accountSessionRef.current;
      const eligible=entitlement.verified&&entitlement.proConfigured&&!entitlement.proExpired&&!entitlement.clockTampered&&!entitlement.offlineExpired&&typeof entitlement.proExpiresAtMs==='number'&&entitlement.proExpiresAtMs>Date.now();
      if(!order||!user||!cloudRestaurantId||!canRequestOrderOfferChange({order,restaurantId:cloudRestaurantId,online:isOnline,syncEnabled:effectiveCloudSyncEnabled,syncing:syncingRef.current,sessionActive:session.mode==='active',eligible,role,pendingEntityIds,conflicts}))throw new Error('Sincroniza la cuenta y valida la sesión antes de cambiar la promoción.');
      if(operation.kind==='apply'&&!canApplyPromotionAtCheckout(order))throw new Error('Entrega el pedido y finaliza la comanda antes de aplicar la promoción.');
      const expectedVersion=operation.kind==='apply'?operation.quote.orderVersion:operation.expectedVersion;
      if(expectedVersion!==order.version)throw new Error('La cuenta cambió. Consulta nuevamente.');
      const scope=activeSyncScopeRef.current,epoch=sessionEpochRef.current;
      const stillCurrent=()=>!!scope&&activeSyncScopeRef.current===scope&&sessionEpochRef.current===epoch&&auth.currentUser?.uid===user.uid&&boundAccountScope()===user.uid&&accountSessionRef.current.generation===session.generation;
      const db=await getDb(),tenantKey=makeTenantKey(cloudRestaurantId,user.uid);
      const [stored,ops,issues]=await Promise.all([db.get('orders',orderId),db.getAllFromIndex('outbox','by-tenant',tenantKey),db.getAllFromIndex('conflicts','by-tenant',tenantKey)]);
      if(!stillCurrent()||!stored||stored.restaurantId!==cloudRestaurantId||stored.version!==expectedVersion||ops.some(op=>op.entityId===orderId||op.meta?.relatedOrderId===orderId||!!order.tableId&&(op.entityId===order.tableId||op.meta?.tableId===order.tableId||op.meta?.targetTableId===order.tableId))||issues.some(c=>c.entityId===orderId||c.entityId===order.tableId))throw new Error('La cuenta tiene cambios pendientes. Sincroniza antes de continuar.');
      const token=await user.getIdToken(),deviceId=await getOrCreateDeviceId();
      if(!stillCurrent())throw new Error('La sesión cambió.');
      const journalKey=promotionJournalKey(cloudRestaurantId,orderId),journalDb=db as unknown as PurchaseJournalDb;
      const permission=await fetch('/api/pro/menu-offers/permit',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:cloudRestaurantId,deviceId,generation:session.generation,orderId,operation}),signal:AbortSignal.timeout(20000)});
      const authorization=await permission.json();
      if(!stillCurrent())return;
      if(!permission.ok||!authorization.ok||typeof authorization.permit!=='string')throw new Error(authorization.error||'No se autorizó la promoción.');
      const pending={orderId,expectedVersion,operation,permit:authorization.permit};
      const reservation=await reserveOrderPromotion({uid:user.uid,restaurantId:cloudRestaurantId,orderId,expectedVersion,pending});
      if(!reservation)throw new Error('La cuenta cambió o tiene una operación pendiente. Actualiza antes de continuar.');
      if(!stillCurrent())return;
      let response:Response;
      try{response=await fetch('/api/pro/menu-offers/change',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:cloudRestaurantId,deviceId,generation:session.generation,orderId,operation,permit:pending.permit}),signal:AbortSignal.timeout(20000)});}catch{throw new Error('No se confirmó la operación. No repitas el cobro: actualiza la cuenta desde la nube.');}
      let data;
      try{data=await response.json();}catch{throw new Error('No se confirmó la respuesta. Actualiza la cuenta desde la nube antes de cobrar.');}
      if(!stillCurrent())return;
      if(!response.ok||!data.ok)throw new Error((data.error||'No se confirmó la promoción.')+' Recupera la cuenta antes de modificarla.');
      const updated=await reconcileLocalOrderOffer({uid:user.uid,restaurantId:cloudRestaurantId,orderId,expectedVersion,response:data});
      if(!stillCurrent())return;
      if(!updated)throw new Error('El servidor confirmó la promoción, pero la cuenta local cambió. Revisa la sincronización antes de cobrar.');
      await clearPurchaseOperation(journalDb,journalKey,pending);
      if(!stillCurrent())return;
      // Listener may already have advanced the local snapshot; never regress the visible version.
      setOrders(prev=>{const current=prev.find(o=>o.id===orderId);if(!current||current.version>updated.version)return prev;const next=upsertById(prev,[updated]);ordersRef.current=next;return next;});
    }),[runWithOpLock,firebaseUser,cloudRestaurantId,entitlement,isOnline,effectiveCloudSyncEnabled,role,pendingEntityIds,conflicts]);

  const recoverOrderPromotion=useCallback(async(orderId:string)=>
    runWithOpLock('promotion:'+orderId,async()=>{
      const user=firebaseUser,session=accountSessionRef.current,epoch=sessionEpochRef.current;
      if(!user||!cloudRestaurantId||!isOnline||restaurantIdRef.current!==cloudRestaurantId||(!effectiveCloudSyncEnabled&&restaurant.ownerId!==user.uid)||session.mode!=='active'||!['admin','cajero'].includes(role))throw new Error('Conecta y valida tu sesión para recuperar la promoción.');
      const current=()=>restaurantIdRef.current===cloudRestaurantId&&accountSessionRef.current.mode==='active'&&epoch===sessionEpochRef.current&&auth.currentUser?.uid===user.uid&&boundAccountScope()===user.uid&&accountSessionRef.current.generation===session.generation;
      const db=await getDb(),key=promotionJournalKey(cloudRestaurantId,orderId);
      const pending=(await db.get('meta',key))?.value as {orderId:string;expectedVersion:number;operation:{kind:'apply';quote:OrderOfferQuote}|{kind:'remove';expectedVersion:number};permit:string}|undefined;
      if(!pending||pending.orderId!==orderId||!Number.isSafeInteger(pending.expectedVersion)||!pending.operation||typeof pending.permit!=='string')throw new Error('No se encontró una operación válida para recuperar.');
      const token=await user.getIdToken(),deviceId=await getOrCreateDeviceId();if(!current())throw new Error('La sesión cambió.');
      const response=await fetch('/api/pro/menu-offers/recover',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:cloudRestaurantId,deviceId,generation:session.generation,orderId,operation:pending.operation,permit:pending.permit}),signal:AbortSignal.timeout(20000)});
      const data=await response.json();
      if(!current())throw new Error('La sesión cambió.');
      if(!response.ok||!data.ok||!Number.isSafeInteger(data.version)||data.version<=pending.expectedVersion||!['applied','removed','fenced','superseded'].includes(data.outcome))throw new Error(data.error||'No se pudo confirmar la operación.');
      const remote=effectiveCloudSyncEnabled?await fetchPromotionRecoveryOrder(cloudRestaurantId,orderId):mapFirestoreOrder({...data.order,updatedAt:data.order?.updatedAtMs});if(!current())throw new Error('La sesión cambió.');
      if(remote.id!==orderId||remote.restaurantId!==cloudRestaurantId||!Number.isSafeInteger(remote.version)||!Array.isArray(remote.items)||!Array.isArray(remote.payments))throw new Error('Respuesta de recuperación inválida.');
      const updated=await completePromotionRecovery({uid:user.uid,restaurantId:cloudRestaurantId,order:remote,minimumVersion:data.version,pending});
      if(!updated||!current())throw new Error('La cuenta, mesa o pagos requieren conciliación. Se conserva el registro pendiente; sincroniza antes de volver a recuperar.');
      setOrders(prev=>{const existing=prev.find(o=>o.id===orderId);if(!existing||existing.version>updated.version)return prev;const next=upsertById(prev,[updated]);ordersRef.current=next;return next;});
      return 'Cuenta actualizada desde el servidor. Revisa el total antes de cobrar.';
    }),[runWithOpLock,firebaseUser,cloudRestaurantId,isOnline,effectiveCloudSyncEnabled,role,restaurant.ownerId]);

  const sendOrderToKitchen = useCallback(
    async (orderId: string) =>
      runWithOpLock(`sendKitchen:${orderId}`, async () => {
        if (!canRoleSendToKitchen(role)) {
          throw new Error('Tu rol no puede enviar pedidos a cocina.');
        }
        const existing = ordersRef.current.find((o) => o.id === orderId);
        if (!existing || isTerminalOrderStatus(existing.status)) return;

        await assertNoPendingPromotion(existing.restaurantId,existing.id);
        if(existing.appliedMenuOffer)throw new Error('Retira la promoción antes de enviar nuevos productos a cocina.');
        const baseVer = draftBaseVersionRef.current.get(orderId) ?? existing.version;
        cancelPendingDraftTimer(orderId);

        const now = Date.now();
        const maxBatch = existing.items.reduce((m, i) => Math.max(m, i.batchNumber || 0), 0);
        const nextBatch = maxBatch + 1;
        let hasNewItems = false;

        const nextItems: OrderItem[] = existing.items.map((item) => {
          if (item.kitchenStatus === 'draft') {
            hasNewItems = true;
            return {
              ...item,
              batchNumber: nextBatch,
              kitchenStatus: 'pending',
              sentAtMs: now,
            };
          }
          return item;
        });

        if (!hasNewItems) return;
        if (!Number.isFinite(existing.total) || existing.total <= 0 || nextItems.some(i => i.kitchenStatus === 'pending' && (!Number.isFinite(i.quantity) || i.quantity <= 0 || !Number.isFinite(i.unitPrice) || i.unitPrice < 0))) throw new Error('Agrega productos válidos con un total mayor a $0 antes de enviar a cocina.');

        const updated: OrderRecord = {
          ...existing,
          status: 'pending',
          items: nextItems,
          version: existing.version + 1,
          updatedAtMs: now,
        };

        const outboxOps: Parameters<typeof commitLocalMutation>[0]['outboxOps'] = [];
        let updatedTable: TableNode | undefined;

        if (isCloudLinked) {
          outboxOps.push({
            restaurantId: restaurant.id,
            uid: activeUid,
            tenantKey: activeTenantKey,
            entityType: 'order',
            entityId: updated.id,
            action: 'upsert',
            baseVersion: baseVer,
            payload: updated,
            priority: 'high',
          });
        }

        if (existing.tableId) {
          const table = tables.find((t) => t.id === existing.tableId);
          if (table && table.status === 'available') {
            updatedTable = {
              ...table,
              status: 'occupied',
              currentOrderId: updated.id,
              occupiedAt: table.occupiedAt || now,
              version: table.version + 1,
              updatedAtMs: now,
            };
            if (isCloudLinked) {
              outboxOps.push({
                restaurantId: restaurant.id,
                uid: activeUid,
                tenantKey: activeTenantKey,
                entityType: 'table',
                entityId: updatedTable.id,
                action: 'upsert',
                baseVersion: table.version,
                payload: updatedTable,
                priority: 'high',
              });
            }
          }
        }

        const res = await commitLocalMutation({
          orders: [updated],
          ...(updatedTable ? { tables: [updatedTable] } : {}),
          ...(outboxOps.length > 0 ? { outboxOps } : {}),
        });
        await applyLocalDelta({
          orders: [updated],
          ...(updatedTable ? { tables: [updatedTable] } : {}),
          ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
        });
      }),
    [
      runWithOpLock,
      role,
      cancelPendingDraftTimer,
      isCloudLinked,
      restaurant.id,
      activeUid,
      activeTenantKey,
      tables,
      applyLocalDelta,
    ]
  );

  const cancelOrderItem = useCallback(
    async (orderId: string, itemId: string, reason: string) => {
      if (!canRoleEditOrderItems(role)) {
        throw new Error('Tu rol no puede cancelar ítems de pedidos.');
      }
      const existing = ordersRef.current.find((o) => o.id === orderId);
      if (!existing || isTerminalOrderStatus(existing.status)) {
        throw new Error('No se pueden modificar ítems de un pedido cerrado.');
      }

      const baseVer = draftBaseVersionRef.current.get(orderId) ?? existing.version;
      await assertNoPendingPromotion(existing.restaurantId,existing.id);
      cancelPendingDraftTimer(orderId);

      const now = Date.now();
      const nextItems = existing.items
        .map((item) => {
          if (item.itemId !== itemId) return item;
          if (item.kitchenStatus === 'draft') return null;
          return {
            ...item,
            kitchenStatus: 'cancelled' as const,
            cancelReason: reason.trim().slice(0, 120) || 'Cancelado por mesero',
            cancelledBy: userName,
            cancelledAtMs: now,
          };
        })
        .filter((x): x is OrderItem => x !== null);

      if(existing.appliedMenuOffer)throw new Error('Retira la promoción antes de cancelar productos.');
      const totals = calculateOrderTotals({
        items: nextItems,
        discount: existing.discount,
        taxRate: restaurant.taxRate,
        incRate: restaurant.incRate,
        tipAmount: existing.tip,
      });

      const updated: OrderRecord = {
        ...existing,
        items: nextItems,
        ...totals,
        version: existing.version + 1,
        updatedAtMs: now,
      };
      const res = await commitLocalMutation({
        orders: [updated],
        ...(isCloudLinked
          ? {
              outboxOps: [
                {
                  restaurantId: restaurant.id,
                  uid: activeUid,
                  tenantKey: activeTenantKey,
                  entityType: 'order',
                  entityId: updated.id,
                  action: 'upsert',
                  baseVersion: baseVer,
                  payload: updated,
                  priority: 'high',
                },
              ],
            }
          : {}),
      });
      await applyLocalDelta({
        orders: [updated],
        ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
      });
    },
    [
      role,
      cancelPendingDraftTimer,
      userName,
      restaurant.taxRate,
      restaurant.incRate,
      restaurant.id,
      isCloudLinked,
      activeUid,
      activeTenantKey,
      applyLocalDelta,
    ]
  );

  const cancelDraftOrder = useCallback(async (orderId: string) => {
    await runWithOpLock(`cancelDraft:${orderId}`, async () => {
      if (!canRoleEditOrderItems(role)) throw new Error('No tienes permiso para cancelar pedidos.');
      const order = ordersRef.current.find(o => o.id === orderId);
      if (!order || isTerminalOrderStatus(order.status)) return;
      if (order.paidAmount > 0 || order.payments.length || order.items.some(i => i.kitchenStatus !== 'draft' && i.kitchenStatus !== 'cancelled')) throw new Error('Anula primero los productos enviados a cocina; los pedidos con pagos requieren ajuste de caja.');
      if (ordersRef.current.some(o => o.id !== order.id && o.tableId && o.tableId === order.tableId && !isTerminalOrderStatus(o.status))) throw new Error('La mesa tiene otra cuenta activa; ciérrala por separado.');
      cancelPendingDraftTimer(order.id);
      const now = Date.now();
      const cancelled: OrderRecord = { ...order, status:'cancelled', closedAtMs:now, version:order.version+1, updatedAtMs:now };
      const table = tables.find(t => t.id === order.tableId && t.currentOrderId === order.id);
      const freed: TableNode | undefined = table ? {...table,status:'available',currentOrderId:undefined,guestCount:undefined,occupiedAt:undefined,version:table.version+1,updatedAtMs:now} : undefined;
      const outboxOps: NonNullable<Parameters<typeof commitLocalMutation>[0]['outboxOps']> = [];
      if (isCloudLinked) {
        outboxOps.push({restaurantId:restaurant.id,uid:activeUid,tenantKey:activeTenantKey,entityType:'order',entityId:order.id,action:'upsert',baseVersion:order.version,payload:cancelled,priority:'high'});
        // The order sync transaction releases the linked table only if cancellation succeeds remotely.
      }
      const result = await commitLocalMutation({orders:[cancelled],tables:freed?[freed]:[],outboxOps});
      await applyLocalDelta({orders:[cancelled],tables:freed?[freed]:[],...(result.tenantOutbox?{outbox:result.tenantOutbox}:{})});
    });
  }, [runWithOpLock,role,tables,isCloudLinked,restaurant.id,activeUid,activeTenantKey,cancelPendingDraftTimer,applyLocalDelta]);

  const requestTableBill = useCallback(
    async (tableId: string) => {
      const billable = ordersRef.current.filter(o => o.tableId === tableId && !isTerminalOrderStatus(o.status));
      if (!billable.some(o => o.items.some(i => i.kitchenStatus !== 'cancelled' && i.quantity > 0) && o.total > o.paidAmount && o.total > 0)) {
        throw new Error('No hay una cuenta para cobrar. Agrega productos con un total superior a $0.');
      }
      await updateTableStatus(tableId, 'pending_payment');
    },
    [updateTableStatus]
  );

  const splitOrderByItems = useCallback(
    async (sourceOrderId: string, itemIds: string[]): Promise<OrderRecord | null> =>
      runWithOpLock(`split:${sourceOrderId}`, async () => {
        if (!canRoleEditOrderItems(role)) {
          throw new Error('Tu rol no tiene permiso para dividir cuentas.');
        }
        const src = ordersRef.current.find((o) => o.id === sourceOrderId);
        if (!src || isTerminalOrderStatus(src.status) || itemIds.length === 0) return null;
        if(src.appliedMenuOffer)throw new Error('Retira la promoción antes de dividir la cuenta.');
        await assertNoPendingPromotion(src.restaurantId,src.id);

        if (src.paidAmount > 0 || src.payments.length > 0) {
          throw new Error(
            'No se puede dividir un pedido que ya tiene pagos parciales. Completa el cobro o anula antes de dividir.'
          );
        }

        const baseVer = draftBaseVersionRef.current.get(sourceOrderId) ?? src.version;
        cancelPendingDraftTimer(sourceOrderId);

        const moveSet = new Set(itemIds);
        const movedItems = src.items.filter((i) => moveSet.has(i.itemId) && i.kitchenStatus !== 'cancelled');
        const keptItems = src.items.filter((i) => !moveSet.has(i.itemId));
        if (movedItems.length === 0 || keptItems.length === 0) return null;

        const now = Date.now();
        const { orderNumber, nextSeq } = computeNextDistributedOrderNumber();
        const srcTotals = calculateOrderTotals({
          items: keptItems,
          discount: src.discount,
          taxRate: restaurant.taxRate,
          incRate: restaurant.incRate,
          tipAmount: src.tip,
        });
        const newTotals = calculateOrderTotals({
          items: movedItems,
          discount: 0,
          taxRate: restaurant.taxRate,
          incRate: restaurant.incRate,
          tipAmount: 0,
        });

        const updatedSrc: OrderRecord = {
          ...src,
          items: keptItems,
          ...srcTotals,
          version: src.version + 1,
          updatedAtMs: now,
        };
        const splitOrder: OrderRecord = {
          id: generateLocalId('ord'),
          restaurantId: restaurant.id,
          orderNumber,
          tableId: src.tableId,
          tableName: src.tableName ? `${src.tableName} (División)` : `División #${orderNumber}`,
          orderType: src.orderType,
          status: src.status,
          items: movedItems,
          ...newTotals,
          paidAmount: 0,
          payments: [],
          waiterId: src.waiterId,
          waiterName: src.waiterName,
          openedAtMs: now,
          version: 1,
          updatedAtMs: now,
        };

        const res = await commitLocalMutation({
          orders: [updatedSrc, splitOrder],
          meta: [{ key: orderSeqMetaKey(activeTenantKey), value: nextSeq }],
          ...(isCloudLinked
            ? {
                outboxOps: [
                  {
                    restaurantId: restaurant.id,
                    uid: activeUid,
                    tenantKey: activeTenantKey,
                    entityType: 'order',
                    entityId: updatedSrc.id,
                    action: 'upsert',
                    baseVersion: baseVer,
                    payload: updatedSrc,
                    priority: 'high',
                  },
                  {
                    restaurantId: restaurant.id,
                    uid: activeUid,
                    tenantKey: activeTenantKey,
                    entityType: 'order',
                    entityId: splitOrder.id,
                    action: 'upsert',
                    baseVersion: 0,
                    payload: splitOrder,
                    priority: 'high',
                  },
                ],
              }
            : {}),
        });
        await applyLocalDelta({
          orders: [updatedSrc, splitOrder],
          nextOrderNumber: nextSeq,
          ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
        });
        return splitOrder;
      }),
    [
      runWithOpLock,
      role,
      cancelPendingDraftTimer,
      computeNextDistributedOrderNumber,
      restaurant.taxRate,
      restaurant.incRate,
      restaurant.id,
      activeTenantKey,
      isCloudLinked,
      activeUid,
      applyLocalDelta,
    ]
  );

  const recordOrderPayment = useCallback(
    async (
      orderId: string,
      newPayments: Omit<OrderPayment, 'paidAtMs' | 'cashierId' | 'cashierName'>[],
      tipAmount: number,
      discountAmount: number
    ): Promise<OrderRecord> =>
      runWithOpLock(`pay:${orderId}`, async () => {
        if (!canRoleRecordPayment(role)) {
          throw new Error('Solo Cajero o Administrador pueden registrar pagos.');
        }
        const existing = ordersRef.current.find((o) => o.id === orderId);
        if (!existing) throw new Error('Pedido no encontrado');
        await assertNoPendingPromotion(existing.restaurantId,existing.id);
        if (isTerminalOrderStatus(existing.status)) {
          throw new Error('Este pedido ya está cerrado y no admite nuevos pagos directos.');
        }

        if(existing.appliedMenuOffer&&(pendingEntityIds.has(existing.id)||conflicts.some(c=>c.entityId===existing.id||c.entityId===existing.tableId||c.entityId===activeCashSession?.id)))throw new Error('Hay un cobro promocional pendiente de conciliación. No registres el dinero nuevamente.');
        const confirmedPromotionPayment=!!existing.appliedMenuOffer&&effectiveCloudSyncEnabled;
        const paymentScope=activeSyncScopeRef.current,paymentEpoch=sessionEpochRef.current;
        const paymentStillCurrent=()=>!!paymentScope&&paymentScope===activeSyncScopeRef.current&&paymentEpoch===sessionEpochRef.current&&auth.currentUser?.uid===activeUid&&boundAccountScope()===activeUid;
        if(confirmedPromotionPayment){
          if(!isOnline||syncingRef.current||pendingEntityIds.has(existing.id)||conflicts.some(c=>c.entityId===existing.id||c.entityId===existing.tableId))throw new Error('La cuenta promocional requiere conexión y sincronización antes de cobrar.');
          const remote=await fetchPromotionRecoveryOrder(existing.restaurantId,existing.id);
          if(!paymentStillCurrent()||ordersRef.current.find(o=>o.id===orderId)?.version!==existing.version||remote.version!==existing.version||remote.paidAmount!==existing.paidAmount||remote.status!==existing.status||JSON.stringify(remote.appliedMenuOffer)!==JSON.stringify(existing.appliedMenuOffer)||remote.total!==existing.total)throw new Error('La cuenta promocional cambió. Actualiza el pedido y verifica los pagos antes de cobrar.');
        }
        if(existing.appliedMenuOffer&&entitlement.proSyncActive&&!effectiveCloudSyncEnabled)throw new Error('Restablece la sincronización antes de cobrar esta cuenta promocional.');
        const baseVer = draftBaseVersionRef.current.get(orderId) ?? existing.version;
        cancelPendingDraftTimer(orderId);

        const enabledMethods = new Map(
          restaurant.paymentMethods.filter((m) => m.enabled).map((m) => [m.id, m])
        );

        const now = Date.now();
        const existingIds = new Set(existing.payments.map((p) => p.paymentId));
        const seenBatchIds = new Set<string>();
        const stamped: OrderPayment[] = [];

        for (const p of newPayments) {
          if (!p.paymentId || existingIds.has(p.paymentId) || seenBatchIds.has(p.paymentId)) {
            continue;
          }
          seenBatchIds.add(p.paymentId);
          const cleanAmt = Math.max(0, roundCOP(p.amount));
          const cleanReceived = Math.max(0, roundCOP(p.receivedAmount));
          const cfgMethod = enabledMethods.get(p.methodId);
          if (!cfgMethod) {
            throw new Error(`El método de pago "${p.methodName}" no está habilitado.`);
          }
          if (cleanAmt <= 0) {
            throw new Error('El monto del pago debe ser mayor a 0 COP.');
          }
          if (cfgMethod.isCash && cleanReceived < cleanAmt) {
            throw new Error('El monto recibido en efectivo no puede ser menor al valor aplicado.');
          }
          const changeAmount = cfgMethod.isCash ? Math.max(0, cleanReceived - cleanAmt) : 0;
          stamped.push({
            ...p,
            methodName: cfgMethod.name,
            amount: cleanAmt,
            receivedAmount: cfgMethod.isCash ? cleanReceived : cleanAmt,
            changeAmount,
            tipAmount: Math.max(0, roundCOP(p.tipAmount || 0)),
            paidAtMs: now,
            cashierId: firebaseUser?.uid || 'local_user',
            cashierName: userName,
          });
        }

        if (stamped.length === 0 && existing.payments.length === 0) {
          throw new Error('Debes registrar al menos un monto de pago válido.');
        }

        const allPayments = [...existing.payments, ...stamped];
        const paidAmount = allPayments.reduce((s, p) => s + roundCOP(p.amount), 0);

        if(!canKeepAppliedMenuOffer(existing.appliedMenuOffer,existing.items,discountAmount))throw new Error('El descuento promocional no coincide con la cuenta. Actualiza el pedido.');
        const totals = existing.appliedMenuOffer?promotionalPaymentTotals(existing,roundCOP(tipAmount)):calculateOrderTotals({
          items: existing.items,
          discount: discountAmount,
          taxRate: restaurant.taxRate,
          incRate: restaurant.incRate,
          tipAmount,
        });

        if (!existing.items.some(i => i.kitchenStatus !== 'cancelled' && i.quantity > 0) || !Number.isFinite(totals.total) || totals.total <= 0) {
          throw new Error('No hay una cuenta para cobrar. Agrega productos con un total superior a $0.');
        }
        const isFullyPaid = paidAmount >= totals.total && totals.total > 0;
        const updatedOrder: OrderRecord = {
          ...existing,
          ...totals,
          payments: allPayments,
          paidAmount,
          status: isFullyPaid ? 'paid' : existing.status,
          closedAtMs: isFullyPaid ? now : existing.closedAtMs,
          version: existing.version + 1,
          updatedAtMs: now,
        };

        let updatedSession: CashSession | undefined;
        if (activeCashSession && stamped.length > 0) {
          const sessionApply = applyPaymentsToCashSessionIdempotent(
            activeCashSession,
            stamped,
            cashMethodIds,
            now
          );
          if (sessionApply.appliedCount > 0) {
            updatedSession = sessionApply.session;
          }
        }

        let freedTable: TableNode | undefined;
        if (isFullyPaid && existing.tableId) {
          const otherOpenForTable = ordersRef.current.some(
            (o) =>
              o.id !== existing.id &&
              o.tableId === existing.tableId &&
              !isTerminalOrderStatus(o.status)
          );
          if (!otherOpenForTable) {
            const tbl = tables.find((t) => t.id === existing.tableId);
            if (tbl) {
              freedTable = {
                ...tbl,
                status: 'available',
                currentOrderId: undefined,
                guestCount: undefined,
                occupiedAt: undefined,
                version: tbl.version + 1,
                updatedAtMs: now,
              };
            }
          }
        }

        if(confirmedPromotionPayment&&!paymentStillCurrent())throw new Error('La sesión cambió. Verifica la cuenta antes de cobrar.');
        const res = await commitLocalMutation({
          ...(existing.appliedMenuOffer?{expectedPromotionPaymentVersion:existing.version}:{}),
          orders: [updatedOrder],
          ...(!confirmedPromotionPayment&&updatedSession ? { cashSessions: [updatedSession] } : {}),
          ...(!confirmedPromotionPayment&&freedTable ? { tables: [freedTable] } : {}),
          ...(isCloudLinked
            ? {
                outboxOps: [
                  {
                    restaurantId: restaurant.id,
                    uid: activeUid,
                    tenantKey: activeTenantKey,
                    operationId: generateLocalId('op_pay'),
                    entityType: 'order',
                    entityId: updatedOrder.id,
                    action: 'upsert',
                    baseVersion: baseVer,
                    payload: updatedOrder,
                    meta: {
                      kind: 'payment_atomic',
                      tableId: freedTable?.id,
                      cashSessionId: updatedSession?.id || activeCashSession?.id,
                      paymentIds: stamped.map((p) => p.paymentId),
                    },
                    priority: 'high',
                  },
                ],
              }
            : {}),
        });

        if(confirmedPromotionPayment&&!paymentStillCurrent())throw new Error('El pago quedó pendiente. Verifica la cuenta sin repetir el cobro.');
        await applyLocalDelta({
          orders: [updatedOrder],
          ...(!confirmedPromotionPayment&&updatedSession ? { cashSessions: [updatedSession] } : {}),
          ...(!confirmedPromotionPayment&&freedTable ? { tables: [freedTable] } : {}),
          ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
        });
        if(confirmedPromotionPayment){
          await syncNow();
          if(!paymentStillCurrent())throw new Error('La sesión cambió durante el cobro. No repitas el pago; verifica su estado.');
          const persisted=await (await getDb()).get('orders',orderId);
          const pending=await getOutboxForTenant(existing.restaurantId,activeUid);
          const issues=await (await getDb()).getAllFromIndex('conflicts','by-tenant',activeTenantKey);
          if(!paymentStillCurrent()||!persisted||persisted.restaurantId!==existing.restaurantId||pending.some(op=>op.entityId===orderId||op.meta?.relatedOrderId===orderId)||issues.some(issue=>issue.entityId===orderId||issue.entityId===existing.tableId||issue.entityId===activeCashSession?.id)||!stamped.every(p=>persisted.payments.some(saved=>saved.paymentId===p.paymentId)))throw new Error('El pago quedó pendiente de confirmación. No recibas ni registres el dinero nuevamente; revisa la cuenta y los conflictos de sincronización.');
          return persisted;
        }
        return updatedOrder;
      }),
    [
      runWithOpLock,
      role,
      cancelPendingDraftTimer,
      restaurant.paymentMethods,
      restaurant.taxRate,
      restaurant.incRate,
      restaurant.id,
      firebaseUser,
      userName,
      activeCashSession,
      cashMethodIds,
      tables,
      isCloudLinked,
      activeUid,
      activeTenantKey,
      applyLocalDelta,
      effectiveCloudSyncEnabled,isOnline,pendingEntityIds,conflicts,entitlement.proSyncActive,syncNow,
    ]
  );

  const advanceKitchenOrder = useCallback(
    async (orderId: string, nextStatus: OrderStatus) =>
      runWithOpLock(`kitchen:${orderId}:${nextStatus}`, async () => {
        const existing = ordersRef.current.find((o) => o.id === orderId);
        if (!existing) return;
        if (!canRoleAdvanceKitchenOrder(role, existing.status, nextStatus)) {
          throw new Error('Transición de estado no autorizada para este pedido o rol.');
        }

        const now = Date.now();
        const updated: OrderRecord = {
          ...existing,
          status: nextStatus,
          version: existing.version + 1,
          updatedAtMs: now,
        };

        let updatedTable: TableNode | undefined;
        if (existing.tableId && role !== 'cocina') {
          const tbl = tables.find((t) => t.id === existing.tableId);
          if (tbl && tbl.status !== 'pending_payment') {
            const targetTblStatus: TableStatus | null =
              nextStatus === 'preparing'
                ? 'preparing'
                : nextStatus === 'ready'
                ? 'ready'
                : nextStatus === 'delivered'
                ? 'occupied'
                : null;
            if (targetTblStatus && canRoleUpdateTableStatus(role, targetTblStatus)) {
              updatedTable = {
                ...tbl,
                status: targetTblStatus,
                version: tbl.version + 1,
                updatedAtMs: now,
              };
            }
          }
        }

        const outboxOps: Parameters<typeof commitLocalMutation>[0]['outboxOps'] = [];
        if (isCloudLinked) {
          outboxOps.push({
            restaurantId: restaurant.id,
            uid: activeUid,
            tenantKey: activeTenantKey,
            entityType: 'order',
            entityId: updated.id,
            action: 'upsert',
            baseVersion: existing.version,
            payload: updated,
            priority: 'high',
          });
          if (updatedTable) {
            outboxOps.push({
              restaurantId: restaurant.id,
              uid: activeUid,
              tenantKey: activeTenantKey,
              entityType: 'table',
              entityId: updatedTable.id,
              action: 'upsert',
              baseVersion: updatedTable.version - 1,
              payload: updatedTable,
              priority: 'high',
            });
          }
        }

        const res = await commitLocalMutation({
          orders: [updated],
          ...(updatedTable ? { tables: [updatedTable] } : {}),
          ...(outboxOps.length > 0 ? { outboxOps } : {}),
        });
        await applyLocalDelta({
          orders: [updated],
          ...(updatedTable ? { tables: [updatedTable] } : {}),
          ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
        });
      }),
    [
      runWithOpLock,
      role,
      tables,
      isCloudLinked,
      restaurant.id,
      activeUid,
      activeTenantKey,
      applyLocalDelta,
    ]
  );

  const openCashSession = useCallback(
    async (initialBase: number) =>
      runWithOpLock('cash:open', async () => {
        if (!canRoleManageCashRegister(role)) {
          throw new Error('Solo Cajero o Administrador pueden abrir la caja.');
        }
        if (activeCashSession) throw new Error('Ya existe un turno de caja abierto.');
        const now = Date.now();
        const cleanBase = Math.max(0, roundCOP(initialBase));
        const session: CashSession = {
          id: generateLocalId('cash'),
          restaurantId: restaurant.id,
          status: 'open',
          openedBy: firebaseUser?.uid || 'local_user',
          openedByName: userName,
          openedAtMs: now,
          initialBase: cleanBase,
          movements: [],
          expectedCash: cleanBase,
          totalSales: 0,
          salesByMethod: {},
          appliedPaymentIds: [],
          version: 1,
          updatedAtMs: now,
        };
        const res = await commitLocalMutation({
          cashSessions: [session],
          ...(isCloudLinked
            ? {
                outboxOps: [
                  {
                    restaurantId: restaurant.id,
                    uid: activeUid,
                    tenantKey: activeTenantKey,
                    operationId: generateLocalId('op_cs_open'),
                    entityType: 'cashSession',
                    entityId: session.id,
                    action: 'upsert',
                    baseVersion: 0,
                    payload: session,
                    priority: 'high',
                  },
                ],
              }
            : {}),
        });
        await applyLocalDelta({
          cashSessions: [session],
          ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
        });
      }),
    [
      runWithOpLock,
      role,
      activeCashSession,
      restaurant.id,
      firebaseUser,
      userName,
      isCloudLinked,
      activeUid,
      activeTenantKey,
      applyLocalDelta,
    ]
  );

  const addCashMovement = useCallback(
    async (type: CashMovement['type'], amount: number, reason: string) =>
      runWithOpLock('cash:movement', async () => {
        if (!canRoleManageCashRegister(role)) {
          throw new Error('Solo Cajero o Administrador pueden registrar movimientos de caja.');
        }
        if (!activeCashSession || activeCashSession.status !== 'open') {
          throw new Error('No hay una caja abierta.');
        }
        const cleanAmount = Math.max(0, roundCOP(amount));
        if (cleanAmount <= 0) {
          throw new Error('El valor del movimiento debe ser mayor a 0 COP.');
        }
        const now = Date.now();
        const movement: CashMovement = {
          id: generateLocalId('mov'),
          type,
          amount: cleanAmount,
          reason: reason.trim().slice(0, 150) || (type === 'income' ? 'Ingreso manual' : 'Egreso manual'),
          createdBy: userName,
          createdAtMs: now,
        };
        const applied = applyMovementToCashSessionIdempotent(activeCashSession, movement, now);
        if (!applied.applied) return;

        const res = await commitLocalMutation({
          cashSessions: [applied.session],
          ...(isCloudLinked
            ? {
                outboxOps: [
                  {
                    restaurantId: restaurant.id,
                    uid: activeUid,
                    tenantKey: activeTenantKey,
                    operationId: generateLocalId('op_mov'),
                    entityType: 'cashSession',
                    entityId: applied.session.id,
                    action: 'upsert',
                    baseVersion: activeCashSession.version,
                    payload: applied.session,
                    meta: { movementIds: [movement.id] },
                    priority: 'high',
                  },
                ],
              }
            : {}),
        });
        await applyLocalDelta({
          cashSessions: [applied.session],
          ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
        });
      }),
    [
      runWithOpLock,
      role,
      activeCashSession,
      userName,
      isCloudLinked,
      restaurant.id,
      activeUid,
      activeTenantKey,
      applyLocalDelta,
    ]
  );

  const closeCashSession = useCallback(
    async (countedCash: number) =>
      runWithOpLock('cash:close', async () => {
        if (!canRoleManageCashRegister(role)) {
          throw new Error('Solo Cajero o Administrador pueden cerrar la caja.');
        }
        if (!activeCashSession || activeCashSession.status !== 'open') {
          throw new Error('No hay una caja abierta.');
        }
        const now = Date.now();
        const cleanCounted = Math.max(0, roundCOP(countedCash));
        const updated: CashSession = {
          ...activeCashSession,
          status: 'closed',
          countedCash: cleanCounted,
          difference: roundCOP(cleanCounted - activeCashSession.expectedCash),
          closedBy: firebaseUser?.uid || 'local_user',
          closedByName: userName,
          closedAtMs: now,
          version: activeCashSession.version + 1,
          updatedAtMs: now,
        };
        const res = await commitLocalMutation({
          cashSessions: [updated],
          ...(isCloudLinked
            ? {
                outboxOps: [
                  {
                    restaurantId: restaurant.id,
                    uid: activeUid,
                    tenantKey: activeTenantKey,
                    operationId: generateLocalId('op_cs_close'),
                    entityType: 'cashSession',
                    entityId: updated.id,
                    action: 'upsert',
                    baseVersion: activeCashSession.version,
                    payload: updated,
                    meta: { kind: 'cash_close', cashSessionId: updated.id },
                    priority: 'high',
                  },
                ],
              }
            : {}),
        });
        await applyLocalDelta({
          cashSessions: [updated],
          ...(res.tenantOutbox ? { outbox: res.tenantOutbox } : {}),
        });
      }),
    [
      runWithOpLock,
      role,
      activeCashSession,
      firebaseUser,
      userName,
      isCloudLinked,
      restaurant.id,
      activeUid,
      activeTenantKey,
      applyLocalDelta,
    ]
  );

  // ==========================================================
  // AUDITABLE POST-CLOSE FINANCIAL ADJUSTMENTS (APPEND-ONLY)
  // ==========================================================
  const createOrderAdjustmentAction = useCallback(
    async (
      orderId: string,
      type: OrderAdjustmentType,
      amountDelta: number,
      reason: string
    ): Promise<OrderAdjustment> => {
      if (!canRoleCreateAdjustment(role)) {
        throw new Error('Solo un administrador puede registrar ajustes financieros.');
      }
      if (!isCloudLinked || !firebaseUser) {
        throw new Error('Vincula el restaurante a la nube para registrar ajustes auditables.');
      }
      const target = ordersRef.current.find((o) => o.id === orderId);
      if (!target || !isTerminalOrderStatus(target.status)) {
        throw new Error('Los ajustes auditables solo aplican a pedidos pagados o cancelados.');
      }
      return createOrderAdjustment({
        restaurantId: restaurant.id,
        orderId,
        type,
        amountDelta,
        reason,
        createdBy: firebaseUser.uid,
        createdByName: userName,
      });
    },
    [role, isCloudLinked, firebaseUser, restaurant.id, userName]
  );

  const fetchOrderAdjustmentsAction = useCallback(
    async (orderId: string): Promise<OrderAdjustment[]> => {
      if (!isCloudLinked || !isOnline || !canRoleRecordPayment(role)) return [];
      return fetchOrderAdjustments(restaurant.id, orderId);
    },
    [isCloudLinked, isOnline, role, restaurant.id]
  );

  const createCashSessionAdjustmentAction = useCallback(
    async (
      cashSessionId: string,
      type: CashSessionAdjustmentType,
      amountDelta: number,
      reason: string
    ): Promise<CashSessionAdjustment> => {
      if (!canRoleCreateAdjustment(role)) {
        throw new Error('Solo un administrador puede registrar ajustes de caja.');
      }
      if (!isCloudLinked || !firebaseUser) {
        throw new Error('Vincula el restaurante a la nube para registrar ajustes auditables.');
      }
      const target = cashSessions.find((s) => s.id === cashSessionId);
      if (!target || target.status !== 'closed') {
        throw new Error('Los ajustes de caja solo aplican a cierres finalizados.');
      }
      return createCashSessionAdjustment({
        restaurantId: restaurant.id,
        cashSessionId,
        type,
        amountDelta,
        reason,
        createdBy: firebaseUser.uid,
        createdByName: userName,
      });
    },
    [role, isCloudLinked, firebaseUser, cashSessions, restaurant.id, userName]
  );

  const fetchCashSessionAdjustmentsAction = useCallback(
    async (cashSessionId: string): Promise<CashSessionAdjustment[]> => {
      if (!isCloudLinked || !isOnline || !canRoleRecordPayment(role)) return [];
      return fetchCashSessionAdjustments(restaurant.id, cashSessionId);
    },
    [isCloudLinked, isOnline, role, restaurant.id]
  );

  // ==========================================================
  // AUTHENTICATION & CLOUD MULTI-TENANT ACTIONS
  // ==========================================================
  const signInWithGoogle = useCallback(async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await signInWithPopup(auth, provider);
  }, []);

  const registerWithEmail = useCallback(async (name: string, email: string, password: string) => {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName: name.trim() });
    await sendEmailVerification(cred.user);
    return { needsVerification: !cred.user.emailVerified };
  }, []);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email, password);
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email);
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) throw new Error('No hay una sesión activa.');
    await sendEmailVerification(auth.currentUser);
  }, []);

  const refreshEmailVerification = useCallback(async (): Promise<boolean> => {
    const current = auth.currentUser;
    if (!current) return false;
    await current.reload();
    const verified = Boolean(auth.currentUser?.emailVerified);
    setEmailVerified(verified);
    if (verified && auth.currentUser) {
      if (boundAccountScope() !== auth.currentUser.uid) { window.location.reload(); return true; }
      await hydrateCloudSessionForUser(auth.currentUser, true);
    }
    return verified;
  }, [hydrateCloudSessionForUser]);

  const toggleCloudSyncPause = useCallback(async () => {
    if (!firebaseUser) return;
    const nextPaused = !cloudSyncPaused;
    setCloudSyncPaused(nextPaused);
    await setMeta(cloudSyncPausedMetaKey(firebaseUser.uid), nextPaused);
    if (!nextPaused) {
      await hydrateCloudSessionForUser(firebaseUser, true);
    } else {
      setActiveListenerSummary(false, null, []);
    }
  }, [firebaseUser, cloudSyncPaused, hydrateCloudSessionForUser]);

  const checkCloudLinkNow = useCallback(async (): Promise<boolean> => {
    if (!firebaseUser || !firebaseUser.emailVerified) return false;
    await setMeta(cloudKnownUnlinkedMetaKey(firebaseUser.uid), false);
    await setMeta(cloudSyncPausedMetaKey(firebaseUser.uid), false);
    setCloudSyncPaused(false);
    return hydrateCloudSessionForUser(firebaseUser, true);
  }, [firebaseUser, hydrateCloudSessionForUser]);

  const retryPermanentOutbox = useCallback(async () => {
    if (!firebaseUser || !isCloudLinked) return;
    const nextOutbox = await retryPermanentOutboxOpsForTenant(restaurant.id, firebaseUser.uid);
    setOutbox(nextOutbox);
  }, [firebaseUser, isCloudLinked, restaurant.id]);

  const signOutCloud = useCallback(async () => {
    sessionEpochRef.current++;
    activeSyncScopeRef.current='';
    setSession({mode:'blocked'});
    if(auth.currentUser) await clearSessionLease(auth.currentUser.uid);
    await signOut(auth);
    setEmailVerified(false);
    setCloudRestaurantId('');
    setCloudRole(null);
    setCloudSyncPaused(false);
    setMembers([]);
    setInvitations([]);
    setDevices([]);
    setAdFreeVerified(false);
    setIsPlatformAdmin(false);
    setDeviceLimitError(null);
    setEntitlement(buildDefaultFreeEntitlementState());
    setActiveListenerSummary(false, null, []);
    // The auth observer reloads into the guest database. Never write guest state into the former account.
  }, [reloadFromIndexedDb]);

  const refreshLicenseStatus = useCallback(async () => {
    const billingId = firebaseUser && restaurant.id.startsWith('local_') ? `acct_${firebaseUser.uid}` : restaurant.id;
    if (!firebaseUser || !isOnline) {
      const offlineEnt = await evaluateOfflineEntitlementForRestaurant(
        billingId,
        commercialConfig
      );
      setEntitlement(offlineEnt);
      setAdFreeVerified(offlineEnt.adFreeActive);
      return;
    }
    const currentDeviceId = deviceId || (await getOrCreateDeviceId());
    const idToken = await firebaseUser.getIdToken();
    const statusRes = await refreshEntitlementStatusFromServer({
      restaurantId: billingId,
      restaurantName: restaurant.name,
      deviceId: currentDeviceId,
      idToken,
    });
    setCommercialConfig(statusRes.commercialConfig);
    setEntitlement(statusRes.entitlement);
    setAdFreeVerified(statusRes.entitlement.adFreeActive);
    if (statusRes.isPlatformAdmin) setIsPlatformAdmin(true);

    if (deviceLimitError && statusRes.activeDeviceCount < statusRes.maxDevices) {
      try {
        const authDev = await authorizeDeviceOnServer({
          restaurantId: restaurant.id,
          restaurantName: restaurant.name,
          deviceId: currentDeviceId,
          deviceLabel: getDefaultDeviceLabel(),
          userName: firebaseUser.displayName || localUserName,
          idToken,
        });
        setEntitlement(authDev.entitlement);
        setAdFreeVerified(authDev.entitlement.adFreeActive);
        setDevices(authDev.devices);
        setDeviceLimitError(null);
      } catch {
        // Keep current limit state if still blocked
      }
    }
  }, [
    firebaseUser,
    isCloudLinked,
    isOnline,
    restaurant.id,
    restaurant.name,
    commercialConfig,
    deviceId,
    deviceLimitError,
    localUserName,
  ]);

  const createAndMigrateCloudRestaurant = useCallback(
    async (customName?: string) => {
      if (!firebaseUser || !firebaseUser.emailVerified) {
        throw new Error('Debes iniciar sesión con un correo verificado para sincronizar en la nube.');
      }
      if (!entitlement.proSyncActive || entitlement.proExpired) throw new Error('Necesitas activar Plan Pro para sincronizar.');
      const currentDeviceId = deviceId || (await getOrCreateDeviceId());
      const baseRest = customName
        ? { ...restaurant, name: customName.trim() || restaurant.name }
        : restaurant;
      const newId = await createCloudRestaurantAndMigrate({
        uid: firebaseUser.uid,
        displayName: firebaseUser.displayName || localUserName,
        email: firebaseUser.email || '',
        localRestaurant: baseRest,
        localTables: tables,
        localProducts: products,
        localOrders: ordersRef.current,
        localCashSessions: cashSessions,
      });
      await setMeta(cloudKnownUnlinkedMetaKey(firebaseUser.uid), false);
      await setMeta(cloudSyncPausedMetaKey(firebaseUser.uid), false);
      await setMeta(`cachedCloudRole::${firebaseUser.uid}`, 'admin');
      try {
        const idToken = await firebaseUser.getIdToken();
        const authDev = await authorizeDeviceOnServer({
          restaurantId: newId,
          restaurantName: baseRest.name,
          deviceId: currentDeviceId,
          deviceLabel: getDefaultDeviceLabel(),
          userName: firebaseUser.displayName || localUserName,
          idToken,
        });
        setEntitlement(authDev.entitlement);
        setAdFreeVerified(authDev.entitlement.adFreeActive);
        setDevices(authDev.devices);
        setDeviceLimitError(null);
        await registerOrHeartbeatDevice({restaurantId:newId,deviceId:currentDeviceId,uid:firebaseUser.uid,userName:firebaseUser.displayName || localUserName,role:'admin'});
      } catch {
        // Best effort offline/backend fallback
      }
      setCloudSyncPaused(false);
      setCloudRestaurantId(newId);
      setCloudRole('admin');
      await reloadFromIndexedDb(newId, firebaseUser.uid);
    },
    [firebaseUser, deviceId, restaurant, localUserName, tables, products, cashSessions, reloadFromIndexedDb, entitlement.proSyncActive, entitlement.proExpired]
  );

  const joinRestaurantWithInvite = useCallback(
    async (targetRestaurantId: string, inviteCode: string) => {
      if (!firebaseUser || !firebaseUser.emailVerified) {
        throw new Error('Debes iniciar sesión con un correo verificado.');
      }
      const cleanRestId = targetRestaurantId.trim();
      const currentDeviceId = deviceId || (await getOrCreateDeviceId());
      const res = await acceptCloudInvitation({
        uid: firebaseUser.uid,
        displayName: firebaseUser.displayName || localUserName,
        email: firebaseUser.email || '',
        restaurantId: cleanRestId,
        inviteCode: inviteCode.trim(),
      });
      await setMeta(cloudKnownUnlinkedMetaKey(firebaseUser.uid), false);
      await setMeta(cloudSyncPausedMetaKey(firebaseUser.uid), false);
      await setMeta(`cachedCloudRole::${firebaseUser.uid}`, res.role);

      try {
        const idToken = await firebaseUser.getIdToken();
        const authDev = await authorizeDeviceOnServer({
          restaurantId: cleanRestId,
          restaurantName: res.restaurantName,
          deviceId: currentDeviceId,
          deviceLabel: getDefaultDeviceLabel(),
          userName: firebaseUser.displayName || localUserName,
          idToken,
        });
        setEntitlement(authDev.entitlement);
        setAdFreeVerified(authDev.entitlement.adFreeActive);
        setDevices(authDev.devices);
        setDeviceLimitError(null);
        await registerOrHeartbeatDevice({
          restaurantId: cleanRestId,
          deviceId: currentDeviceId,
          uid: firebaseUser.uid,
          userName: firebaseUser.displayName || localUserName,
          role: res.role,
        });
      } catch (err) {
        if (err instanceof DeviceLimitReachedError) {
          setDeviceLimitError({
            activeCount: err.activeCount,
            maxDevices: err.maxDevices,
            message: err.message,
          });
          setCloudSyncPaused(false);
          setCloudRestaurantId(cleanRestId);
          setCloudRole(res.role);
          await switchActiveTenantContext(cleanRestId);
          await reloadFromIndexedDb(cleanRestId, firebaseUser.uid);
          throw err;
        }
        throw err;
      }

      setCloudSyncPaused(false);
      setCloudRestaurantId(cleanRestId);
      setCloudRole(res.role);
      await switchActiveTenantContext(cleanRestId);
      await reloadFromIndexedDb(cleanRestId, firebaseUser.uid);
    },
    [firebaseUser, deviceId, localUserName, reloadFromIndexedDb]
  );

  const createInvite = useCallback(
    async (inviteRole: UserRole) => {
      if (!firebaseUser || !isCloudLinked) {
        throw new Error('Vincula tu restaurante a la nube primero.');
      }
      if (!entitlement.proSyncActive) throw new Error('Función premium: necesitas Plan Pro vigente para invitar empleados.');
      if ((role!=='admin'||!firebaseUser)) {
        throw new Error('Solo un administrador puede generar invitaciones.');
      }
      if(inviteRole==='admin')throw new Error('Invita al empleado con un rol operativo; solo el propietario puede nombrar al administrador delegado.');
      const inv = await createCloudInvitation({
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        role: inviteRole,
        createdBy: firebaseUser.uid,
      });
      setInvitations((prev) => [inv, ...prev]);
      return inv;
    },
    [firebaseUser, isCloudLinked, role, restaurant.id, restaurant.ownerId,restaurant.name, entitlement.proSyncActive]
  );

  const loadInvitations = useCallback(async () => {
    if (!isCloudLinked || (role!=='admin'||!firebaseUser)) return;
    const list = await fetchRestaurantInvitations(restaurant.id);
    const idb = await getDb();
    const tx = idb.transaction('invitations', 'readwrite');
    await tx.store.clear();
    for (const inv of list) await tx.store.put(inv);
    await tx.done;
    setInvitations(list);
  }, [isCloudLinked, role, restaurant.id, restaurant.ownerId,firebaseUser]);

  const revokeInvite = useCallback(
    async (inviteCode: string) => {
      if (!isCloudLinked || (role!=='admin'||!firebaseUser)) return;
      await revokeCloudInvitation(restaurant.id, inviteCode);
      await loadInvitations();
    },
    [isCloudLinked, role, restaurant.id, restaurant.ownerId,firebaseUser,loadInvitations]
  );

  const loadMembers = useCallback(async () => {
    if (!isCloudLinked || (role!=='admin'||!firebaseUser)) return;
    const list = await fetchRestaurantMembers(restaurant.id);
    const idb = await getDb();
    const tx = idb.transaction('members', 'readwrite');
    await tx.store.clear();
    for (const m of list) await tx.store.put(m);
    await tx.done;
    setMembers(list);
  }, [isCloudLinked, role, restaurant.id, restaurant.ownerId,firebaseUser]);

  const updateMemberRole = useCallback(
    async (memberId: string, nextRole: UserRole, status: 'active' | 'revoked') => {
      if (!isCloudLinked || (role!=='admin'||!firebaseUser)) return;
      if (!firebaseUser || memberId === firebaseUser.uid || memberId === restaurant.ownerId) throw new Error('No puedes revocar o cambiar el perfil del propietario desde este apartado.');
      if(restaurant.ownerId!==firebaseUser.uid&&(nextRole==='admin'||members.some(m=>m.uid===memberId&&m.role==='admin')))throw new Error('Solo el propietario puede gestionar al administrador delegado.');
      if(nextRole==='admin'&&members.some(m=>m.uid!==restaurant.ownerId&&m.uid!==memberId&&m.role==='admin'))throw new Error('Primero cambia el rol de los demás administradores delegados. Solo puede quedar uno.');
      await updateCloudMemberRole(restaurant.id, memberId, nextRole, status);
      if(status === 'revoked') {
        const idToken = await firebaseUser.getIdToken();
        const commercialDevices = await releaseMemberDevicesOnServer({restaurantId:restaurant.id,memberId,idToken});
        setDevices(commercialDevices);
      }
      await loadMembers();
    },
    [isCloudLinked, role, restaurant.id, restaurant.ownerId, firebaseUser, loadMembers,members]
  );

  const loadDevices = useCallback(async () => {
    if (!isCloudLinked || (role!=='admin'||!firebaseUser)) return;
    const list = await fetchRestaurantDevices(restaurant.id);
    setDevices(list);
  }, [isCloudLinked, role, restaurant.id, restaurant.ownerId,firebaseUser]);

  const revokeDevice = useCallback(
    async (targetDeviceId: string, status: 'active' | 'revoked') => {
      if (!isCloudLinked || (role!=='admin'||!firebaseUser) || !firebaseUser) return;
      if (isOnline) {
        const idToken = await firebaseUser.getIdToken();
        await revokeDeviceOnServer({
          restaurantId: restaurant.id,
          deviceId: targetDeviceId,
          status,
          idToken,
        });
      }
      await revokeCloudDevice(restaurant.id, targetDeviceId, status);
      await loadDevices();
      await refreshLicenseStatus();
    },
    [isCloudLinked, role, firebaseUser, isOnline, restaurant.id, restaurant.ownerId,loadDevices, refreshLicenseStatus]
  );

  const createDeviceLinkQr = useCallback(
    async (inviteRole: UserRole): Promise<DeviceLinkRecord> => {
      if (!firebaseUser || !isCloudLinked) {
        throw new Error('Vincula tu restaurante a la nube primero.');
      }
      if (!entitlement.proSyncActive) throw new Error('Función premium: necesitas Plan Pro vigente para vincular dispositivos.');
      if ((role!=='admin'||!firebaseUser)) {
        throw new Error('Solo un administrador puede vincular nuevos dispositivos.');
      }
      const inv = await createCloudInvitation({
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        role: inviteRole,
        createdBy: firebaseUser.uid,
      });
      setInvitations((prev) => [inv, ...prev]);

      const idToken = await firebaseUser.getIdToken();
      return createDeviceLinkOnServer({
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        role: inviteRole,
        inviteCode: inv.code,
        idToken,
      });
    },
    [firebaseUser, isCloudLinked, role, restaurant.id, restaurant.ownerId,restaurant.name, entitlement.proSyncActive]
  );

  const joinWithDeviceLinkCode = useCallback(
    async (payloadOrCode: string) => {
      if (!firebaseUser || !firebaseUser.emailVerified) {
        throw new Error('Debes iniciar sesión con un correo verificado.');
      }
      const trimmed = payloadOrCode.trim();
      if (!trimmed) {
        throw new Error('Pega el código de vinculación o contenido del QR.');
      }
      let linkCode = trimmed;
      if (trimmed.startsWith('{')) {
        try {
          const parsed = JSON.parse(trimmed) as { linkCode?: string };
          if (parsed.linkCode) linkCode = parsed.linkCode;
        } catch {
          throw new Error('El contenido QR no es válido.');
        }
      }

      const currentDeviceId = deviceId || (await getOrCreateDeviceId());
      const idToken = await firebaseUser.getIdToken();
      const redeemed = await redeemDeviceLinkOnServer({
        linkCode,
        deviceId: currentDeviceId,
        deviceLabel: getDefaultDeviceLabel(),
        userName: firebaseUser.displayName || localUserName,
        idToken,
      });

      const currentMember = await resolveVerifiedMembership(
        firebaseUser.uid,
        redeemed.restaurantId,
        currentDeviceId
      );
      let finalRole: UserRole = currentMember.role || redeemed.role;

      if (!currentMember.active) {
        if (!redeemed.inviteCode) {
          throw new Error('La vinculación no incluye una invitación válida para activar tu cuenta.');
        }
        const accepted = await acceptCloudInvitation({
          uid: firebaseUser.uid,
          displayName: firebaseUser.displayName || localUserName,
          email: firebaseUser.email || '',
          restaurantId: redeemed.restaurantId,
          inviteCode: redeemed.inviteCode,
        });
        finalRole = accepted.role;
      }

      await setMeta(cloudKnownUnlinkedMetaKey(firebaseUser.uid), false);
      await setMeta(cloudSyncPausedMetaKey(firebaseUser.uid), false);
      await setMeta(`cachedCloudRole::${firebaseUser.uid}`, finalRole);

      await registerOrHeartbeatDevice({
        restaurantId: redeemed.restaurantId,
        deviceId: currentDeviceId,
        uid: firebaseUser.uid,
        userName: firebaseUser.displayName || localUserName,
        role: finalRole,
      });

      setDeviceLimitError(null);
      setCloudSyncPaused(false);
      setCloudRestaurantId(redeemed.restaurantId);
      setCloudRole(finalRole);
      await switchActiveTenantContext(redeemed.restaurantId);
      await reloadFromIndexedDb(redeemed.restaurantId, firebaseUser.uid);

      try {
        const freshToken = await firebaseUser.getIdToken();
        const statusRes = await refreshEntitlementStatusFromServer({
          restaurantId: redeemed.restaurantId,
          restaurantName: redeemed.restaurantName,
          deviceId: currentDeviceId,
          idToken: freshToken,
        });
        setCommercialConfig(statusRes.commercialConfig);
        setEntitlement(statusRes.entitlement);
        setAdFreeVerified(statusRes.entitlement.adFreeActive);
      } catch {
        // Keep reloaded state
      }
    },
    [firebaseUser, deviceId, localUserName, reloadFromIndexedDb]
  );

  const redeemLicenseCode = useCallback(
    async (code: string, nequiReference = ''): Promise<EffectiveEntitlementState> => {
      if (!firebaseUser || !firebaseUser.emailVerified) {
        throw new Error(
          'Inicia sesión con correo verificado para activar o renovar licencias.'
        );
      }
      if (role !== 'admin' || (!restaurant.id.startsWith('local_')&&restaurant.ownerId!==firebaseUser.uid)) {
        throw new Error('Solo un administrador activo del restaurante puede activar licencias.');
      }

      const idToken = await firebaseUser.getIdToken();
      const billingId = restaurant.id.startsWith('local_') ? `acct_${firebaseUser.uid}` : restaurant.id;
      const out = await redeemLicenseCodeOnServer({
        restaurantId: billingId,
        restaurantName: restaurant.name,
        code: code.trim(),
        nequiReference: nequiReference.trim(),
        idToken,
      });

      setCommercialConfig(out.commercialConfig);
      setEntitlement(out.entitlement);
      setAdFreeVerified(out.entitlement.adFreeActive);

      if (!isCloudLinked) return out.entitlement;
      const currentDeviceId = deviceId || (await getOrCreateDeviceId());
      try {
        const authDev = await authorizeDeviceOnServer({
          restaurantId: restaurant.id,
          restaurantName: restaurant.name,
          deviceId: currentDeviceId,
          deviceLabel: getDefaultDeviceLabel(),
          userName: firebaseUser.displayName || localUserName,
          idToken,
        });
        setEntitlement(authDev.entitlement);
        setAdFreeVerified(authDev.entitlement.adFreeActive);
        setDevices(authDev.devices);
        setDeviceLimitError(null);
      } catch {
        // Keep newly redeemed entitlement even if device list refresh is deferred
      }

      return out.entitlement;
    },
    [firebaseUser, isCloudLinked, role, restaurant.id, restaurant.ownerId, restaurant.name, deviceId, localUserName]
  );

  const verifyRemoveAdsCode = useCallback(
    async (code: string, nequiReference: string) => {
      if (!firebaseUser || !firebaseUser.emailVerified) {
        throw new Error(
          'Inicia sesión con correo verificado para activar esta licencia.'
        );
      }
      if (role !== 'admin' || (!restaurant.id.startsWith('local_')&&restaurant.ownerId!==firebaseUser.uid)) {
        throw new Error('Solo un administrador activo del restaurante puede activar esta licencia.');
      }

      try {
        await redeemLicenseCode(code, nequiReference);
        return;
      } catch (err) {
        if (!isCloudLinked) throw err;
        const msg = err instanceof Error ? err.message : '';
        if (
          !msg.includes('no existe o es inválido') &&
          !msg.includes('no es válido') &&
          !msg.includes('no encontrado')
        ) {
          throw err;
        }
      }

      const idToken = await firebaseUser.getIdToken();
      const res = await fetch('/api/payments/remove-ads/verify-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          restaurantId: restaurant.id,
          code: code.trim(),
          nequiReference: nequiReference.trim(),
        }),
      });

      const data = (await res.json()) as {
        verified?: boolean;
        entitlementToken?: string;
        error?: string;
      };
      if (!res.ok || !data.verified || !data.entitlementToken) {
        throw new Error(data.error || 'No se pudo validar el código de activación.');
      }

      try {
        window.localStorage.setItem(
          `comandero_ads_entitlement_${restaurant.id}`,
          data.entitlementToken
        );
      } catch {
        // Ignore storage quota issues
      }
      setAdFreeVerified(true);
      await refreshLicenseStatus();
    },
    [firebaseUser, isCloudLinked, role, restaurant.id, restaurant.ownerId, redeemLicenseCode, refreshLicenseStatus]
  );

  const pullHistoricalOrders = useCallback(
    async (
      startMs: number,
      endMs: number,
      cursorOpenedAtMs?: number | null
    ): Promise<HistoricalOrdersPageResult> => {
      if (!isCloudLinked || !isOnline) {
        return { orders: [], hasMore: false, nextCursorMs: null };
      }
      const page = await fetchHistoricalOrdersFromCloud(
        restaurant.id,
        startMs,
        endMs,
        APP_CONFIG.sync.historyPageSize,
        cursorOpenedAtMs
      );
      if (page.orders.length > 0) {
        await applyLocalDelta({ orders: page.orders });
      }
      return page;
    },
    [isCloudLinked, isOnline, restaurant.id, applyLocalDelta]
  );

  const resolveConflict = useCallback(
    async (conflictId: string, resolution: 'keep_remote' | 'keep_local') => {
      const conf = conflicts.find((c) => c.id === conflictId);
      if (!conf) return;

      if (conf.entityType === 'order') {
        const remoteOrd = conf.remoteSnapshot as OrderRecord;
        const localOrd = conf.localSnapshot as OrderRecord;
        const remoteTerminal = isTerminalOrderStatus(remoteOrd.status);

        if (resolution === 'keep_local' && !remoteTerminal && !isTerminalOrderStatus(localOrd.status)) {
          const bumped: OrderRecord = {
            ...localOrd,
            version: Math.max(localOrd.version, remoteOrd.version) + 1,
            updatedAtMs: Date.now(),
          };
          const res = await commitLocalMutation({
            orders: [bumped],
            removeConflictIds: [conflictId],
            outboxOps: [
              {
                restaurantId: conf.restaurantId || restaurant.id,
                uid: conf.uid || activeUid,
                tenantKey: conf.tenantKey || activeTenantKey,
                entityType: 'order',
                entityId: bumped.id,
                action: 'upsert',
                baseVersion: remoteOrd.version,
                payload: bumped,
                priority: 'high',
              },
            ],
          });
          await applyLocalDelta({
            orders: [bumped],
            removeConflictIds: [conflictId],
            outbox: res.tenantOutbox,
          });
        } else {
          await commitLocalMutation({
            orders: [remoteOrd],
            removeConflictIds: [conflictId],
          });
          await applyLocalDelta({
            orders: [remoteOrd],
            removeConflictIds: [conflictId],
          });
        }
      } else if (conf.entityType === 'cashSession') {
        const remoteSess = conf.remoteSnapshot as CashSession;
        const localSess = conf.localSnapshot as CashSession;
        if (resolution === 'keep_local' && remoteSess.status !== 'closed') {
          const bumped: CashSession = {
            ...localSess,
            version: Math.max(localSess.version, remoteSess.version) + 1,
            updatedAtMs: Date.now(),
          };
          const res = await commitLocalMutation({
            cashSessions: [bumped],
            removeConflictIds: [conflictId],
            outboxOps: [
              {
                restaurantId: conf.restaurantId || restaurant.id,
                uid: conf.uid || activeUid,
                tenantKey: conf.tenantKey || activeTenantKey,
                entityType: 'cashSession',
                entityId: bumped.id,
                action: 'upsert',
                baseVersion: remoteSess.version,
                payload: bumped,
                priority: 'high',
              },
            ],
          });
          await applyLocalDelta({
            cashSessions: [bumped],
            removeConflictIds: [conflictId],
            outbox: res.tenantOutbox,
          });
        } else {
          await commitLocalMutation({
            cashSessions: [remoteSess],
            removeConflictIds: [conflictId],
          });
          await applyLocalDelta({
            cashSessions: [remoteSess],
            removeConflictIds: [conflictId],
          });
        }
      } else {
        await commitLocalMutation({ removeConflictIds: [conflictId] });
        await applyLocalDelta({ removeConflictIds: [conflictId] });
      }
    },
    [conflicts, restaurant.id, activeUid, activeTenantKey, applyLocalDelta]
  );

  const completeOnboardingFresh = useCallback(
    async (options: { name: string; taxRate: number; incRate: number; tableCount: number }) => {
      if (hasCloudRestaurantRecord) {
        setNeedsOnboarding(false);
        return;
      }
      if (ordersRef.current.length > 0 || cashSessions.length > 0) {
        if (firebaseUser) await setMeta(onboardingCompletedMetaKey(firebaseUser.uid), true);
        setNeedsOnboarding(false);
        return;
      }
      const nextRest = createStarterRestaurantConfig({
        restaurantId: restaurant.id,
        ownerId: firebaseUser?.uid || restaurant.ownerId,
        name: options.name,
        taxRate: options.taxRate,
        incRate: options.incRate,
      });
      const nextTables = createStarterTables(options.tableCount, restaurant.id);
      const db = await getDb();
      const tx = db.transaction(['restaurant', 'tables', 'products', 'meta'], 'readwrite');
      await tx.objectStore('restaurant').put(nextRest);
      const oldTableKeys = await tx.objectStore('tables').index('by-restaurant').getAllKeys(restaurant.id);
      for (const k of oldTableKeys) await tx.objectStore('tables').delete(k);
      for (const t of nextTables) await tx.objectStore('tables').put(t);
      const oldProdKeys = await tx.objectStore('products').index('by-restaurant').getAllKeys(restaurant.id);
      for (const k of oldProdKeys) await tx.objectStore('products').delete(k);
      if (firebaseUser) {
        await tx.objectStore('meta').put({ key: onboardingCompletedMetaKey(firebaseUser.uid), value: true });
      }
      await tx.done;

      setRestaurant(nextRest);
      setTables(nextTables);
      setProducts([]);
      setNeedsOnboarding(false);
    },
    [hasCloudRestaurantRecord, cashSessions.length, firebaseUser, restaurant.id, restaurant.ownerId]
  );

  const completeOnboardingDemo = useCallback(async () => {
    if (!hasCloudRestaurantRecord && ordersRef.current.length === 0 && cashSessions.length === 0) {
      const hasDemoProducts = products.length > 0;
      if (!hasDemoProducts) {
        const nextRest = createDefaultRestaurant(restaurant.id, firebaseUser?.uid || 'local_owner', restaurant.name || 'Mi Restaurante');
        const nextTables = createDefaultTables(restaurant.id);
        const nextProducts = createDefaultProducts(restaurant.id);
        const db = await getDb();
        const tx = db.transaction(['restaurant', 'tables', 'products'], 'readwrite');
        await tx.objectStore('restaurant').put(nextRest);
        const oldTableKeys = await tx.objectStore('tables').index('by-restaurant').getAllKeys(restaurant.id);
        for (const k of oldTableKeys) await tx.objectStore('tables').delete(k);
        for (const t of nextTables) await tx.objectStore('tables').put(t);
        for (const p of nextProducts) await tx.objectStore('products').put(p);
        await tx.done;
        setRestaurant(nextRest);
        setTables(nextTables);
        setProducts(nextProducts);
      }
    }
    if (firebaseUser) {
      await setMeta(onboardingCompletedMetaKey(firebaseUser.uid), true);
    }
    setNeedsOnboarding(false);
  }, [hasCloudRestaurantRecord, cashSessions.length, products.length, restaurant.id, restaurant.name, firebaseUser]);

  const reopenOnboarding = useCallback(() => {
    if (hasCloudRestaurantRecord || ordersRef.current.length > 0 || cashSessions.length > 0) return;
    setCanDismissOnboarding(true);
    setNeedsOnboarding(true);
  }, [hasCloudRestaurantRecord, cashSessions.length]);
  const dismissOnboarding = useCallback(() => {
    if (canDismissOnboarding) { setNeedsOnboarding(false); setCanDismissOnboarding(false); }
  }, [canDismissOnboarding]);

  const exportBackup = useCallback(async () => exportFullBackupJson(restaurant.id), [restaurant.id]);

  const importBackup = useCallback(
    async (jsonString: string) => {
      if (!canRoleImportBackup(role)) {
        throw new Error('Solo un administrador puede importar respaldos.');
      }
      const cleanBackup = parseAndSanitizeBackup(jsonString, restaurant);
      const idb=await getDb();
      const [storedRestaurant,storedTables,storedProducts,storedOrders,storedSessions]=await Promise.all([
        idb.get('restaurant',restaurant.id),
        idb.getAllFromIndex('tables','by-restaurant',restaurant.id),
        idb.getAllFromIndex('products','by-restaurant',restaurant.id),
        idb.getAllFromIndex('orders','by-restaurant',restaurant.id),
        idb.getAllFromIndex('cashSessions','by-restaurant',restaurant.id),
      ]);
      if(restaurantIdRef.current!==restaurant.id||activeUidRef.current!==activeUid)throw new Error('La cuenta cambió durante la restauración.');
      const now=Date.now();
      const restoredProducts=restoreCatalog(cleanBackup.products,storedProducts,restaurant.id,now);
      const restoredTables=restoreTableLayout(cleanBackup.tables,storedTables,restaurant.id,now);
      // Keep categories and zones created since the backup, so retained records remain valid.
      const mergeDefinitions=<T extends {id:string}>(old:readonly T[],restored:readonly T[])=>Array.from(new Map([...old,...restored].map(item=>[item.id,item])).values());
      const current=storedRestaurant||restaurant;
      const restoredRestaurant={...cleanBackup.restaurant,
        ownerId:current.ownerId,plan:current.plan,version:current.version+1,updatedAtMs:now,
        categories:mergeDefinitions(current.categories,cleanBackup.restaurant.categories),
        zones:mergeDefinitions(current.zones,cleanBackup.restaurant.zones),
        paymentMethods:mergeDefinitions(current.paymentMethods,cleanBackup.restaurant.paymentMethods),
      };
      if(restoredRestaurant.categories.length>30||restoredRestaurant.zones.length>20||restoredRestaurant.paymentMethods.length>15)throw new Error('El respaldo y la configuración actual superan los límites de categorías, espacios o medios de pago.');
      const existingOrders=new Set(storedOrders.map(o=>o.id));
      const existingSessions=new Set(storedSessions.map(s=>s.id));
      // Do not reopen stale shifts or orders, or replay historical payments into current cloud cash.
      const ordersToImport=cleanBackup.orders.filter(o=>!existingOrders.has(o.id)&&['paid','cancelled'].includes(o.status));
      const sessionsToImport=cleanBackup.cashSessions.filter(s=>!existingSessions.has(s.id)&&s.status==='closed');
      const nextOrderNumber=[...storedOrders,...ordersToImport].reduce((next,o)=>Math.max(next,Math.floor(o.orderNumber/100)+1),Math.max(1,nextOrderNumberRef.current));
      const outboxOps:NonNullable<Parameters<typeof commitLocalMutation>[0]['outboxOps']>=[];
      if(isCloudLinked){
        const queue=(entityType:'restaurant'|'product'|'table',payload:RestaurantConfig|MenuProduct|TableNode,baseVersion:number)=>outboxOps.push({restaurantId:restaurant.id,uid:activeUid,tenantKey:activeTenantKey,entityType,entityId:payload.id,action:'upsert',baseVersion,payload,priority:'normal',meta:{backupRestore:true}});
        queue('restaurant',restoredRestaurant,current.version);
        const productVersions=new Map(storedProducts.map(p=>[p.id,p.version]));
        const tableVersions=new Map(storedTables.map(t=>[t.id,t.version]));
        for(const p of restoredProducts)queue('product',p,productVersions.get(p.id)||0);
        for(const t of restoredTables)queue('table',t,tableVersions.get(t.id)||0);
      }
      const delta={restaurant:restoredRestaurant,tables:restoredTables,products:restoredProducts,orders:ordersToImport,cashSessions:sessionsToImport};
      const result=await commitLocalMutation({...delta,outboxOps,meta:[{key:orderSeqMetaKey(activeTenantKey),value:nextOrderNumber}]});
      await applyLocalDelta({...delta,nextOrderNumber,...(result.tenantOutbox?{outbox:result.tenantOutbox}:{})});
      return {tables:restoredTables.length,products:restoredProducts.length,orders:ordersToImport.length,cashSessions:sessionsToImport.length};
    },
    [role,restaurant,activeUid,activeTenantKey,isCloudLinked,applyLocalDelta]
  );

  const value = useMemo<ComanderoContextValue>(
    () => ({
      ready,
      authReady,
      emailVerified,
      isOnline,
      syncStatus,
      firebaseUser,
      cloudRestaurantId,
      cloudSyncPaused,
      hasCloudRestaurantRecord,
      role,
      userName,
      theme,
      kitchenSoundEnabled,
      restaurant,
      tables,
      products,
      orders,
      cashSessions,
      activeCashSession,
      members,
      invitations,
      devices,
      outbox,
      failedOutboxOps,
      pendingEntityIds,
      conflicts,
      isCloudLinked,
      effectiveCloudSyncEnabled,
      adFreeVerified,
      commercialConfig,
      entitlement,
      isPlatformAdmin,
      deviceLimitError,
      syncBlockedByPlanReason,
      revocationNotice,
      accountSession,
      transferAccountSession,
      needsOnboarding,

      dismissRevocationNotice,
      completeOnboardingFresh,
      completeOnboardingDemo,
      reopenOnboarding,
      dismissOnboarding,
      canDismissOnboarding,
      setTheme,
      setLocalRole,
      setLocalUserName,
      setKitchenSoundEnabled,
      updateRestaurantConfig,
      saveFloorPlan,
      updateTableStatus,
      transferTableOrder,
      mergeTableOrders,
      saveProduct,
      deleteProduct,
      saveCategories,
      openOrGetTableOrder,
      createDirectOrder,
      updateOrderDraft,
      changeOrderPromotion,
      authorizePromotionalCheckout,
      inspectPromotionalCheckout,
      releasePromotionalCheckout,
      reconcilePromotionalCheckout,
      reconcileOriginCheckout,
      settlePromotionalCheckout,
      recoverOrderPromotion,
      sendOrderToKitchen,
      cancelOrderItem,
      cancelDraftOrder,
      requestTableBill,
      splitOrderByItems,
      recordOrderPayment,
      advanceKitchenOrder,
      playKitchenBell,
      openCashSession,
      addCashMovement,
      closeCashSession,
      createOrderAdjustmentAction,
      fetchOrderAdjustmentsAction,
      createCashSessionAdjustmentAction,
      fetchCashSessionAdjustmentsAction,
      signInWithGoogle,
      registerWithEmail,
      loginWithEmail,
      resetPassword,
      resendVerificationEmail,
      refreshEmailVerification,
      signOutCloud,
      toggleCloudSyncPause,
      checkCloudLinkNow,
      retryPermanentOutbox,
      createAndMigrateCloudRestaurant,
      joinRestaurantWithInvite,
      createInvite,
      loadInvitations,
      revokeInvite,
      loadMembers,
      updateMemberRole,
      loadDevices,
      revokeDevice,
      verifyRemoveAdsCode,
      redeemLicenseCode,
      refreshLicenseStatus,
      createDeviceLinkQr,
      joinWithDeviceLinkCode,
      syncNow,
      pullHistoricalOrders,
      resolveConflict,
      exportBackup,
      importBackup,
    }),
    [
      ready,
      authReady,
      emailVerified,
      isOnline,
      syncStatus,
      firebaseUser,
      cloudRestaurantId,
      cloudSyncPaused,
      hasCloudRestaurantRecord,
      role,
      userName,
      theme,
      kitchenSoundEnabled,
      restaurant,
      tables,
      products,
      orders,
      cashSessions,
      activeCashSession,
      members,
      invitations,
      devices,
      outbox,
      failedOutboxOps,
      pendingEntityIds,
      conflicts,
      isCloudLinked,
      effectiveCloudSyncEnabled,
      adFreeVerified,
      commercialConfig,
      entitlement,
      isPlatformAdmin,
      deviceLimitError,
      syncBlockedByPlanReason,
      revocationNotice,
      accountSession,
      transferAccountSession,
      needsOnboarding,
      dismissRevocationNotice,
      completeOnboardingFresh,
      completeOnboardingDemo,
      reopenOnboarding,
      dismissOnboarding,
      canDismissOnboarding,
      setTheme,
      setLocalRole,
      setLocalUserName,
      setKitchenSoundEnabled,
      updateRestaurantConfig,
      saveFloorPlan,
      updateTableStatus,
      transferTableOrder,
      mergeTableOrders,
      saveProduct,
      deleteProduct,
      saveCategories,
      openOrGetTableOrder,
      createDirectOrder,
      updateOrderDraft,
      changeOrderPromotion,
      authorizePromotionalCheckout,
      inspectPromotionalCheckout,
      releasePromotionalCheckout,
      reconcilePromotionalCheckout,
      reconcileOriginCheckout,
      settlePromotionalCheckout,
      recoverOrderPromotion,
      sendOrderToKitchen,
      cancelOrderItem,
      cancelDraftOrder,
      requestTableBill,
      splitOrderByItems,
      recordOrderPayment,
      advanceKitchenOrder,
      playKitchenBell,
      openCashSession,
      addCashMovement,
      closeCashSession,
      createOrderAdjustmentAction,
      fetchOrderAdjustmentsAction,
      createCashSessionAdjustmentAction,
      fetchCashSessionAdjustmentsAction,
      signInWithGoogle,
      registerWithEmail,
      loginWithEmail,
      resetPassword,
      resendVerificationEmail,
      refreshEmailVerification,
      signOutCloud,
      toggleCloudSyncPause,
      checkCloudLinkNow,
      retryPermanentOutbox,
      createAndMigrateCloudRestaurant,
      joinRestaurantWithInvite,
      createInvite,
      loadInvitations,
      revokeInvite,
      loadMembers,
      updateMemberRole,
      loadDevices,
      revokeDevice,
      verifyRemoveAdsCode,
      redeemLicenseCode,
      refreshLicenseStatus,
      createDeviceLinkQr,
      joinWithDeviceLinkCode,
      syncNow,
      pullHistoricalOrders,
      resolveConflict,
      exportBackup,
      importBackup,
    ]
  );

  return <ComanderoContext.Provider value={value}>{children}</ComanderoContext.Provider>;
};

export function useComandero() {
  const ctx = useContext(ComanderoContext);
  if (!ctx) throw new Error('useComandero debe usarse dentro de ComanderoProvider');
  return ctx;
}
