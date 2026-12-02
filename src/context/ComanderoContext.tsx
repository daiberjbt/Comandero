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
import { APP_CONFIG } from '../config/appConfig';
import {
  clearOutboxAndSwitchRestaurant,
  ensureSeededAndLoad,
  exportFullBackupJson,
  getDb,
  putCashSessionLocal,
  putOrderLocal,
  putProductLocal,
  putRestaurantLocal,
  putTableLocal,
  putTablesBatchLocal,
  removeConflictLocal,
  requestPersistentStorage,
  setMeta,
} from '../db/indexedDb';
import { createDefaultRestaurant, LOCAL_RESTAURANT_ID } from '../db/seedData';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { auth, testConnection } from '../services/firebaseClient';
import {
  acceptCloudInvitation,
  attachActiveRestaurantListeners,
  createCloudInvitation,
  createCloudRestaurantAndMigrate,
  ensureUserAccountDoc,
  fetchHistoricalOrdersFromCloud,
  fetchRestaurantMembers,
  processOutboxQueue,
  queueSyncOp,
  updateCloudMemberRole,
} from '../services/syncEngine';
import type {
  CashMovement,
  CashSession,
  CategoryDefinition,
  MenuProduct,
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
import { calculateOrderTotals, generateLocalId, roundCOP } from '../utils/currency';

interface ComanderoContextValue {
  ready: boolean;
  authReady: boolean;
  emailVerified: boolean;
  isOnline: boolean;
  syncStatus: SyncStatus;
  firebaseUser: User | null;
  cloudRestaurantId: string;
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
  outbox: OutboxOp[];
  conflicts: SyncConflict[];
  isCloudLinked: boolean;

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
  sendOrderToKitchen: (orderId: string) => Promise<void>;
  cancelOrderItem: (orderId: string, itemId: string, reason: string) => Promise<void>;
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

  signInWithGoogle: () => Promise<void>;
  registerWithEmail: (name: string, email: string, password: string) => Promise<{ needsVerification: boolean }>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshEmailVerification: () => Promise<boolean>;
  signOutCloud: () => Promise<void>;
  createAndMigrateCloudRestaurant: (name?: string) => Promise<void>;
  joinRestaurantWithInvite: (restaurantId: string, inviteCode: string) => Promise<void>;
  createInvite: (role: UserRole) => Promise<RestaurantInvitation>;
  loadMembers: () => Promise<void>;
  updateMemberRole: (memberId: string, role: UserRole, status: 'active' | 'revoked') => Promise<void>;
  syncNow: () => Promise<void>;
  pullHistoricalOrders: (startMs: number, endMs: number) => Promise<number>;
  resolveConflict: (conflictId: string, resolution: 'keep_remote' | 'keep_local') => Promise<void>;
  exportBackup: () => Promise<string>;
  importBackup: (jsonString: string) => Promise<{ tables: number; products: number; orders: number; cashSessions: number }>;
}

const ComanderoContext = createContext<ComanderoContextValue | null>(null);

export const ComanderoProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isOnline = useOnlineStatus();
  const [ready, setReady] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [cloudRestaurantId, setCloudRestaurantId] = useState('');
  const [cloudRole, setCloudRole] = useState<UserRole | null>(null);
  const [localRole, setLocalRoleState] = useState<UserRole>('admin');
  const [localUserName, setLocalUserNameState] = useState('Administrador');
  const [theme, setThemeState] = useState<ThemeMode>('light');
  const [kitchenSoundEnabled, setKitchenSoundState] = useState(true);

  const [restaurant, setRestaurant] = useState<RestaurantConfig>(() => createDefaultRestaurant());
  const [tables, setTables] = useState<TableNode[]>([]);
  const [products, setProducts] = useState<MenuProduct[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [cashSessions, setCashSessions] = useState<CashSession[]>([]);
  const [members, setMembers] = useState<RestaurantMember[]>([]);
  const [outbox, setOutbox] = useState<OutboxOp[]>([]);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);

  const nextOrderNumberRef = useRef<number>(1);
  const configDebounceRef = useRef<number | null>(null);
  const prevPendingKitchenCountRef = useRef<number>(0);

  const isCloudLinked = Boolean(
    firebaseUser &&
      emailVerified &&
      restaurant.id &&
      !restaurant.id.startsWith('local_')
  );

  const role: UserRole = isCloudLinked && cloudRole ? cloudRole : localRole;
  const userName = firebaseUser?.displayName || localUserName;

  const reloadFromIndexedDb = useCallback(async () => {
    const snap = await ensureSeededAndLoad();
    setRestaurant(snap.restaurant);
    setTables(snap.tables);
    setProducts(snap.products);
    setOrders(snap.orders);
    setCashSessions(snap.cashSessions);
    setMembers(snap.members);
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
  }, []);

  // Boot: load IndexedDB immediately + request persistent storage + test Firebase connectivity
  useEffect(() => {
    reloadFromIndexedDb();
    requestPersistentStorage();
    testConnection();
  }, [reloadFromIndexedDb]);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setEmailVerified(Boolean(user?.emailVerified));
      if (user && user.emailVerified) {
        try {
          const info = await ensureUserAccountDoc(user.uid, user.displayName || 'Usuario', user.email || '');
          setCloudRestaurantId(info.restaurantId);
          if (info.role !== 'none' && info.restaurantId) {
            setCloudRole(info.role as UserRole);
            await setMeta('activeRestaurantId', info.restaurantId);
            await reloadFromIndexedDb();
          } else {
            setCloudRole(null);
          }
        } catch (err) {
          console.error('Error loading cloud user account:', err);
        }
      } else {
        setCloudRestaurantId('');
        setCloudRole(null);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, [reloadFromIndexedDb]);

  // Attach centralized real-time listeners when cloud-linked & online
  useEffect(() => {
    if (!isCloudLinked || !isOnline) return;
    const unsub = attachActiveRestaurantListeners(restaurant.id, reloadFromIndexedDb);
    return () => unsub();
  }, [isCloudLinked, isOnline, restaurant.id, reloadFromIndexedDb]);

  // Automatic Outbox sync when online & linked
  const syncNow = useCallback(async () => {
    if (!isCloudLinked || !isOnline || isSyncing) return;
    setIsSyncing(true);
    try {
      await processOutboxQueue(restaurant.id, restaurant.taxRate, restaurant.incRate, reloadFromIndexedDb);
    } finally {
      setIsSyncing(false);
    }
  }, [isCloudLinked, isOnline, isSyncing, restaurant.id, restaurant.taxRate, restaurant.incRate, reloadFromIndexedDb]);

  useEffect(() => {
    if (isCloudLinked && isOnline && outbox.length > 0) {
      const timer = window.setTimeout(() => {
        syncNow();
      }, 400);
      return () => window.clearTimeout(timer);
    }
  }, [isCloudLinked, isOnline, outbox.length, syncNow]);

  const syncStatus: SyncStatus = useMemo(() => {
    if (conflicts.length > 0) return 'conflict';
    if (!isCloudLinked) return 'local_only';
    if (!isOnline) return 'offline';
    if (isSyncing) return 'syncing';
    if (outbox.length > 0) return 'pending';
    return 'synced';
  }, [conflicts.length, isCloudLinked, isOnline, isSyncing, outbox.length]);

  const playKitchenBell = useCallback(() => {
    if (!kitchenSoundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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

  // Chime when new pending kitchen orders arrive from other devices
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
  // MUTATIONS (LOCAL-FIRST + OUTBOX)
  // ==========================================================
  const setTheme = async (next: ThemeMode) => {
    setThemeState(next);
    if (next === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    await setMeta('theme', next);
  };

  const setLocalRole = async (r: UserRole) => {
    setLocalRoleState(r);
    await setMeta('localRole', r);
  };

  const setLocalUserName = async (name: string) => {
    const clean = name.trim().slice(0, 80) || 'Usuario';
    setLocalUserNameState(clean);
    await setMeta('localUserName', clean);
  };

  const setKitchenSoundEnabled = async (enabled: boolean) => {
    setKitchenSoundState(enabled);
    await setMeta('kitchenSoundEnabled', enabled);
  };

  const updateRestaurantConfig = async (patch: Partial<RestaurantConfig>) => {
    const updated: RestaurantConfig = {
      ...restaurant,
      ...patch,
      version: restaurant.version + 1,
      updatedAtMs: Date.now(),
    };
    setRestaurant(updated);
    await putRestaurantLocal(updated);

    if (isCloudLinked) {
      if (configDebounceRef.current) {
        window.clearTimeout(configDebounceRef.current);
      }
      configDebounceRef.current = window.setTimeout(async () => {
        await queueSyncOp({
          entityType: 'restaurant',
          entityId: updated.id,
          action: 'upsert',
          baseVersion: restaurant.version,
          payload: updated,
          priority: 'normal',
        });
        await reloadFromIndexedDb();
      }, APP_CONFIG.sync.configDebounceMs);
    }
  };

  const saveFloorPlan = async (nextTables: TableNode[], nextZones: ZoneDefinition[]) => {
    const prevMap = new Map(tables.map((t) => [t.id, t]));
    const nextMap = new Map(nextTables.map((t) => [t.id, t]));
    const changedTables: TableNode[] = [];

    // Upserted or modified tables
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

    // Soft-deleted tables (tombstones for sync!)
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

    if (changedTables.length > 0) {
      await putTablesBatchLocal(changedTables);
      if (isCloudLinked) {
        for (const ct of changedTables) {
          await queueSyncOp({
            entityType: 'table',
            entityId: ct.id,
            action: 'upsert',
            baseVersion: ct.version - 1,
            payload: ct,
            priority: 'normal',
          });
        }
      }
    }

    const zonesChanged = JSON.stringify(restaurant.zones) !== JSON.stringify(nextZones);
    if (zonesChanged) {
      const updatedRest: RestaurantConfig = {
        ...restaurant,
        zones: nextZones,
        version: restaurant.version + 1,
        updatedAtMs: Date.now(),
      };
      await putRestaurantLocal(updatedRest);
      if (isCloudLinked) {
        await queueSyncOp({
          entityType: 'restaurant',
          entityId: updatedRest.id,
          action: 'upsert',
          baseVersion: restaurant.version,
          payload: updatedRest,
          priority: 'normal',
        });
      }
    }

    await reloadFromIndexedDb();
  };

  const updateTableStatus = async (tableId: string, status: TableStatus, patch?: Partial<TableNode>) => {
    const target = tables.find((t) => t.id === tableId);
    if (!target) return;
    const updated: TableNode = {
      ...target,
      ...patch,
      status,
      version: target.version + 1,
      updatedAtMs: Date.now(),
    };
    await putTableLocal(updated);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'table',
        entityId: updated.id,
        action: 'upsert',
        baseVersion: target.version,
        payload: updated,
        priority: 'high',
      });
    }
    await reloadFromIndexedDb();
  };

  const transferTableOrder = async (fromTableId: string, toTableId: string) => {
    const fromTable = tables.find((t) => t.id === fromTableId);
    const toTable = tables.find((t) => t.id === toTableId);
    if (!fromTable || !toTable || !fromTable.currentOrderId) return;
    if (toTable.currentOrderId) throw new Error('La mesa destino ya tiene un pedido activo.');

    const order = orders.find((o) => o.id === fromTable.currentOrderId);
    if (!order) return;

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
      status: fromTable.status,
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

    await putOrderLocal(updatedOrder);
    await putTablesBatchLocal([updatedFrom, updatedTo]);

    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'order',
        entityId: updatedOrder.id,
        action: 'upsert',
        baseVersion: order.version,
        payload: updatedOrder,
        priority: 'high',
      });
      await queueSyncOp({
        entityType: 'table',
        entityId: updatedFrom.id,
        action: 'upsert',
        baseVersion: fromTable.version,
        payload: updatedFrom,
        priority: 'high',
      });
      await queueSyncOp({
        entityType: 'table',
        entityId: updatedTo.id,
        action: 'upsert',
        baseVersion: toTable.version,
        payload: updatedTo,
        priority: 'high',
      });
    }
    await reloadFromIndexedDb();
  };

  const mergeTableOrders = async (sourceTableId: string, targetTableId: string) => {
    const srcTable = tables.find((t) => t.id === sourceTableId);
    const dstTable = tables.find((t) => t.id === targetTableId);
    if (!srcTable?.currentOrderId || !dstTable?.currentOrderId) return;

    const srcOrder = orders.find((o) => o.id === srcTable.currentOrderId);
    const dstOrder = orders.find((o) => o.id === dstTable.currentOrderId);
    if (!srcOrder || !dstOrder) return;

    const now = Date.now();
    const combinedItems = [...dstOrder.items, ...srcOrder.items];
    const totals = calculateOrderTotals({
      items: combinedItems,
      discount: dstOrder.discount + srcOrder.discount,
      taxRate: restaurant.taxRate,
      incRate: restaurant.incRate,
      tipAmount: dstOrder.tip + srcOrder.tip,
    });

    const updatedDstOrder: OrderRecord = {
      ...dstOrder,
      items: combinedItems,
      payments: [...dstOrder.payments, ...srcOrder.payments],
      paidAmount: dstOrder.paidAmount + srcOrder.paidAmount,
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

    await putOrderLocal(updatedDstOrder);
    await putOrderLocal(cancelledSrcOrder);
    await putTableLocal(freedSrcTable);

    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'order',
        entityId: updatedDstOrder.id,
        action: 'upsert',
        baseVersion: dstOrder.version,
        payload: updatedDstOrder,
        priority: 'high',
      });
      await queueSyncOp({
        entityType: 'order',
        entityId: cancelledSrcOrder.id,
        action: 'upsert',
        baseVersion: srcOrder.version,
        payload: cancelledSrcOrder,
        priority: 'high',
      });
      await queueSyncOp({
        entityType: 'table',
        entityId: freedSrcTable.id,
        action: 'upsert',
        baseVersion: srcTable.version,
        payload: freedSrcTable,
        priority: 'high',
      });
    }
    await reloadFromIndexedDb();
  };

  const saveProduct = async (product: MenuProduct) => {
    const existing = products.find((p) => p.id === product.id);
    const updated: MenuProduct = {
      ...product,
      restaurantId: restaurant.id,
      price: roundCOP(product.price),
      deleted: false,
      version: (existing?.version || 0) + 1,
      updatedAtMs: Date.now(),
    };
    await putProductLocal(updated);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'product',
        entityId: updated.id,
        action: 'upsert',
        baseVersion: existing?.version || 0,
        payload: updated,
        priority: 'normal',
      });
    }
    await reloadFromIndexedDb();
  };

  const deleteProduct = async (productId: string) => {
    const existing = products.find((p) => p.id === productId);
    if (!existing) return;
    const tombstone: MenuProduct = {
      ...existing,
      deleted: true,
      version: existing.version + 1,
      updatedAtMs: Date.now(),
    };
    await putProductLocal(tombstone);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'product',
        entityId: tombstone.id,
        action: 'upsert',
        baseVersion: existing.version,
        payload: tombstone,
        priority: 'normal',
      });
    }
    await reloadFromIndexedDb();
  };

  const saveCategories = async (categories: CategoryDefinition[]) => {
    await updateRestaurantConfig({ categories });
  };

  const allocateOrderNumber = async (): Promise<number> => {
    const num = nextOrderNumberRef.current;
    nextOrderNumberRef.current = num + 1;
    await setMeta('nextOrderNumber', num + 1);
    return num;
  };

  const openOrGetTableOrder = async (tableId: string, guestCount = 2): Promise<OrderRecord> => {
    const table = tables.find((t) => t.id === tableId);
    if (!table) throw new Error('Mesa no encontrada');

    if (table.currentOrderId) {
      const existingOrder = orders.find((o) => o.id === table.currentOrderId);
      if (existingOrder && existingOrder.status !== 'paid' && existingOrder.status !== 'cancelled') {
        return existingOrder;
      }
    }

    const now = Date.now();
    const orderNumber = await allocateOrderNumber();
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
      tax: 0,
      tip: 0,
      total: 0,
      paidAmount: 0,
      payments: [],
      waiterId: firebaseUser?.uid || 'local_user',
      waiterName: userName,
      guestCount,
      openedAtMs: now,
      version: 1,
      updatedAtMs: now,
    };

    const updatedTable: TableNode = {
      ...table,
      status: 'occupied',
      currentOrderId: newOrder.id,
      guestCount,
      occupiedAt: now,
      version: table.version + 1,
      updatedAtMs: now,
    };

    await putOrderLocal(newOrder);
    await putTableLocal(updatedTable);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'order',
        entityId: newOrder.id,
        action: 'upsert',
        baseVersion: 0,
        payload: newOrder,
        priority: 'high',
      });
      await queueSyncOp({
        entityType: 'table',
        entityId: updatedTable.id,
        action: 'upsert',
        baseVersion: table.version,
        payload: updatedTable,
        priority: 'high',
      });
    }
    await reloadFromIndexedDb();
    return newOrder;
  };

  const createDirectOrder = async (
    orderType: Extract<OrderType, 'takeaway' | 'direct'>,
    label?: string
  ): Promise<OrderRecord> => {
    const now = Date.now();
    const orderNumber = await allocateOrderNumber();
    const newOrder: OrderRecord = {
      id: generateLocalId('ord'),
      restaurantId: restaurant.id,
      orderNumber,
      tableName: label || (orderType === 'takeaway' ? `Para llevar #${orderNumber}` : `Directo #${orderNumber}`),
      orderType,
      status: 'open',
      items: [],
      subtotal: 0,
      discount: 0,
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
    await putOrderLocal(newOrder);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'order',
        entityId: newOrder.id,
        action: 'upsert',
        baseVersion: 0,
        payload: newOrder,
        priority: 'high',
      });
    }
    await reloadFromIndexedDb();
    return newOrder;
  };

  const updateOrderDraft = async (
    orderId: string,
    items: OrderItem[],
    discount?: number,
    tip?: number
  ) => {
    const existing = orders.find((o) => o.id === orderId);
    if (!existing) return;

    const totals = calculateOrderTotals({
      items,
      discount: discount ?? existing.discount,
      taxRate: restaurant.taxRate,
      incRate: restaurant.incRate,
      tipAmount: tip ?? existing.tip,
    });

    const updated: OrderRecord = {
      ...existing,
      items,
      ...totals,
      version: existing.version + 1,
      updatedAtMs: Date.now(),
    };
    await putOrderLocal(updated);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'order',
        entityId: updated.id,
        action: 'upsert',
        baseVersion: existing.version,
        payload: updated,
        priority: 'high',
      });
    }
    await reloadFromIndexedDb();
  };

  const sendOrderToKitchen = async (orderId: string) => {
    const existing = orders.find((o) => o.id === orderId);
    if (!existing) return;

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

    const updated: OrderRecord = {
      ...existing,
      status: 'pending',
      items: nextItems,
      version: existing.version + 1,
      updatedAtMs: now,
    };

    await putOrderLocal(updated);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'order',
        entityId: updated.id,
        action: 'upsert',
        baseVersion: existing.version,
        payload: updated,
        priority: 'high',
      });
    }

    if (existing.tableId) {
      const table = tables.find((t) => t.id === existing.tableId);
      if (table && table.status === 'available') {
        await updateTableStatus(table.id, 'occupied', { currentOrderId: updated.id, occupiedAt: now });
      }
    }
    await reloadFromIndexedDb();
  };

  const cancelOrderItem = async (orderId: string, itemId: string, reason: string) => {
    const existing = orders.find((o) => o.id === orderId);
    if (!existing) return;

    const now = Date.now();
    const nextItems = existing.items
      .map((item) => {
        if (item.itemId !== itemId) return item;
        // Draft items never sent to kitchen can be removed; sent items stay as cancelled audit!
        if (item.kitchenStatus === 'draft') return null;
        return {
          ...item,
          kitchenStatus: 'cancelled' as const,
          cancelReason: reason.trim() || 'Cancelado por mesero',
          cancelledBy: userName,
          cancelledAtMs: now,
        };
      })
      .filter((x): x is OrderItem => x !== null);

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
    await putOrderLocal(updated);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'order',
        entityId: updated.id,
        action: 'upsert',
        baseVersion: existing.version,
        payload: updated,
        priority: 'high',
      });
    }
    await reloadFromIndexedDb();
  };

  const requestTableBill = async (tableId: string) => {
    await updateTableStatus(tableId, 'pending_payment');
  };

  const splitOrderByItems = async (sourceOrderId: string, itemIds: string[]): Promise<OrderRecord | null> => {
    const src = orders.find((o) => o.id === sourceOrderId);
    if (!src || itemIds.length === 0) return null;

    const moveSet = new Set(itemIds);
    const movedItems = src.items.filter((i) => moveSet.has(i.itemId));
    const keptItems = src.items.filter((i) => !moveSet.has(i.itemId));
    if (movedItems.length === 0 || keptItems.length === 0) return null;

    const now = Date.now();
    const orderNumber = await allocateOrderNumber();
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

    await putOrderLocal(updatedSrc);
    await putOrderLocal(splitOrder);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'order',
        entityId: updatedSrc.id,
        action: 'upsert',
        baseVersion: src.version,
        payload: updatedSrc,
        priority: 'high',
      });
      await queueSyncOp({
        entityType: 'order',
        entityId: splitOrder.id,
        action: 'upsert',
        baseVersion: 0,
        payload: splitOrder,
        priority: 'high',
      });
    }
    await reloadFromIndexedDb();
    return splitOrder;
  };

  const recordOrderPayment = async (
    orderId: string,
    newPayments: Omit<OrderPayment, 'paidAtMs' | 'cashierId' | 'cashierName'>[],
    tipAmount: number,
    discountAmount: number
  ): Promise<OrderRecord> => {
    const existing = orders.find((o) => o.id === orderId);
    if (!existing) throw new Error('Pedido no encontrado');

    const now = Date.now();
    const existingIds = new Set(existing.payments.map((p) => p.paymentId));
    const stamped: OrderPayment[] = newPayments
      .filter((p) => !existingIds.has(p.paymentId))
      .map((p) => ({
        ...p,
        paidAtMs: now,
        cashierId: firebaseUser?.uid || 'local_user',
        cashierName: userName,
      }));

    const allPayments = [...existing.payments, ...stamped];
    const paidAmount = allPayments.reduce((s, p) => s + roundCOP(p.amount), 0);

    const totals = calculateOrderTotals({
      items: existing.items,
      discount: discountAmount,
      taxRate: restaurant.taxRate,
      incRate: restaurant.incRate,
      tipAmount,
    });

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

    await putOrderLocal(updatedOrder);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'order',
        entityId: updatedOrder.id,
        action: 'upsert',
        baseVersion: existing.version,
        payload: updatedOrder,
        priority: 'high',
      });
    }

    // Update active cash session with newly recorded payments
    if (activeCashSession && stamped.length > 0) {
      const cashMethodIds = new Set(
        restaurant.paymentMethods.filter((m) => m.isCash).map((m) => m.id)
      );
      const addedTotal = stamped.reduce((s, p) => s + p.amount, 0);
      const addedCash = stamped
        .filter((p) => cashMethodIds.has(p.methodId))
        .reduce((s, p) => s + p.amount, 0);
      const nextByMethod = { ...(activeCashSession.salesByMethod || {}) };
      for (const p of stamped) {
        nextByMethod[p.methodName] = (nextByMethod[p.methodName] || 0) + p.amount;
      }

      const updatedSession: CashSession = {
        ...activeCashSession,
        expectedCash: activeCashSession.expectedCash + addedCash,
        totalSales: activeCashSession.totalSales + addedTotal,
        salesByMethod: nextByMethod,
        version: activeCashSession.version + 1,
        updatedAtMs: now,
      };
      await putCashSessionLocal(updatedSession);
      if (isCloudLinked) {
        await queueSyncOp({
          entityType: 'cashSession',
          entityId: updatedSession.id,
          action: 'upsert',
          baseVersion: activeCashSession.version,
          payload: updatedSession,
          priority: 'high',
        });
      }
    }

    // Release table if fully paid and no other active order shares this table
    if (isFullyPaid && existing.tableId) {
      const otherOpenForTable = orders.some(
        (o) =>
          o.id !== existing.id &&
          o.tableId === existing.tableId &&
          o.status !== 'paid' &&
          o.status !== 'cancelled'
      );
      if (!otherOpenForTable) {
        await updateTableStatus(existing.tableId, 'available', {
          currentOrderId: undefined,
          guestCount: undefined,
          occupiedAt: undefined,
        });
      }
    }

    await reloadFromIndexedDb();
    return updatedOrder;
  };

  const advanceKitchenOrder = async (orderId: string, nextStatus: OrderStatus) => {
    const existing = orders.find((o) => o.id === orderId);
    if (!existing) return;

    const now = Date.now();
    const itemTargetStatus =
      nextStatus === 'preparing' || nextStatus === 'ready' || nextStatus === 'delivered'
        ? nextStatus
        : null;

    const nextItems = existing.items.map((item) => {
      if (item.kitchenStatus === 'cancelled' || item.kitchenStatus === 'draft') return item;
      if (!itemTargetStatus) return item;
      return { ...item, kitchenStatus: itemTargetStatus };
    });

    const updated: OrderRecord = {
      ...existing,
      status: nextStatus,
      items: nextItems,
      version: existing.version + 1,
      updatedAtMs: now,
    };
    await putOrderLocal(updated);

    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'order',
        entityId: updated.id,
        action: 'upsert',
        baseVersion: existing.version,
        payload: updated,
        priority: 'high',
      });
    }

    if (existing.tableId) {
      const tbl = tables.find((t) => t.id === existing.tableId);
      if (tbl && tbl.status !== 'pending_payment') {
        if (nextStatus === 'preparing') {
          await updateTableStatus(tbl.id, 'preparing');
        } else if (nextStatus === 'ready') {
          await updateTableStatus(tbl.id, 'ready');
        } else if (nextStatus === 'delivered') {
          await updateTableStatus(tbl.id, 'occupied');
        }
      }
    }

    await reloadFromIndexedDb();
  };

  const openCashSession = async (initialBase: number) => {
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
      version: 1,
      updatedAtMs: now,
    };
    await putCashSessionLocal(session);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'cashSession',
        entityId: session.id,
        action: 'upsert',
        baseVersion: 0,
        payload: session,
        priority: 'high',
      });
    }
    await reloadFromIndexedDb();
  };

  const addCashMovement = async (type: CashMovement['type'], amount: number, reason: string) => {
    if (!activeCashSession) throw new Error('No hay una caja abierta.');
    const cleanAmount = Math.max(0, roundCOP(amount));
    const now = Date.now();
    const movement: CashMovement = {
      id: generateLocalId('mov'),
      type,
      amount: cleanAmount,
      reason: reason.trim() || (type === 'income' ? 'Ingreso manual' : 'Egreso manual'),
      createdBy: userName,
      createdAtMs: now,
    };
    const delta = type === 'income' ? cleanAmount : -cleanAmount;
    const updated: CashSession = {
      ...activeCashSession,
      movements: [...activeCashSession.movements, movement],
      expectedCash: activeCashSession.expectedCash + delta,
      version: activeCashSession.version + 1,
      updatedAtMs: now,
    };
    await putCashSessionLocal(updated);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'cashSession',
        entityId: updated.id,
        action: 'upsert',
        baseVersion: activeCashSession.version,
        payload: updated,
        priority: 'high',
      });
    }
    await reloadFromIndexedDb();
  };

  const closeCashSession = async (countedCash: number) => {
    if (!activeCashSession) throw new Error('No hay una caja abierta.');
    const now = Date.now();
    const cleanCounted = Math.max(0, roundCOP(countedCash));
    const updated: CashSession = {
      ...activeCashSession,
      status: 'closed',
      countedCash: cleanCounted,
      difference: cleanCounted - activeCashSession.expectedCash,
      closedBy: firebaseUser?.uid || 'local_user',
      closedByName: userName,
      closedAtMs: now,
      version: activeCashSession.version + 1,
      updatedAtMs: now,
    };
    await putCashSessionLocal(updated);
    if (isCloudLinked) {
      await queueSyncOp({
        entityType: 'cashSession',
        entityId: updated.id,
        action: 'upsert',
        baseVersion: activeCashSession.version,
        payload: updated,
        priority: 'high',
      });
    }
    await reloadFromIndexedDb();
  };

  // ==========================================================
  // AUTHENTICATION & CLOUD MULTI-TENANT ACTIONS
  // ==========================================================
  const signInWithGoogle = async () => {
    const provider = new GoogleAuthProvider();
    await signInWithPopup(auth, provider);
  };

  const registerWithEmail = async (name: string, email: string, password: string) => {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName: name.trim() });
    await sendEmailVerification(cred.user);
    return { needsVerification: !cred.user.emailVerified };
  };

  const loginWithEmail = async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email, password);
  };

  const resetPassword = async (email: string) => {
    await sendPasswordResetEmail(auth, email);
  };

  const resendVerificationEmail = async () => {
    if (!auth.currentUser) throw new Error('No hay una sesión activa.');
    await sendEmailVerification(auth.currentUser);
  };

  const refreshEmailVerification = async (): Promise<boolean> => {
    const current = auth.currentUser;
    if (!current) return false;
    await current.reload();
    const verified = Boolean(auth.currentUser?.emailVerified);
    setEmailVerified(verified);
    if (verified && auth.currentUser) {
      const info = await ensureUserAccountDoc(
        auth.currentUser.uid,
        auth.currentUser.displayName || 'Usuario',
        auth.currentUser.email || ''
      );
      setCloudRestaurantId(info.restaurantId);
      if (info.role !== 'none' && info.restaurantId) {
        setCloudRole(info.role as UserRole);
        await setMeta('activeRestaurantId', info.restaurantId);
        await reloadFromIndexedDb();
      }
    }
    return verified;
  };

  const signOutCloud = async () => {
    await signOut(auth);
    setEmailVerified(false);
    await clearOutboxAndSwitchRestaurant(LOCAL_RESTAURANT_ID);
    await reloadFromIndexedDb();
  };

  const createAndMigrateCloudRestaurant = async (customName?: string) => {
    if (!firebaseUser || !firebaseUser.emailVerified) {
      throw new Error('Debes iniciar sesión con un correo verificado para sincronizar en la nube.');
    }
    const baseRest = customName
      ? { ...restaurant, name: customName.trim() || restaurant.name }
      : restaurant;
    const newId = await createCloudRestaurantAndMigrate({
      uid: firebaseUser.uid,
      displayName: firebaseUser.displayName || localUserName,
      localRestaurant: baseRest,
      localTables: tables,
      localProducts: products,
      localOrders: orders,
      localCashSessions: cashSessions,
    });
    setCloudRestaurantId(newId);
    setCloudRole('admin');
    await reloadFromIndexedDb();
  };

  const joinRestaurantWithInvite = async (targetRestaurantId: string, inviteCode: string) => {
    if (!firebaseUser || !firebaseUser.emailVerified) {
      throw new Error('Debes iniciar sesión con un correo verificado.');
    }
    const res = await acceptCloudInvitation({
      uid: firebaseUser.uid,
      displayName: firebaseUser.displayName || localUserName,
      restaurantId: targetRestaurantId.trim(),
      inviteCode: inviteCode.trim(),
    });
    setCloudRestaurantId(targetRestaurantId.trim());
    setCloudRole(res.role);
    await clearOutboxAndSwitchRestaurant(targetRestaurantId.trim());
    await reloadFromIndexedDb();
  };

  const createInvite = async (inviteRole: UserRole) => {
    if (!firebaseUser || !isCloudLinked) {
      throw new Error('Vincula tu restaurante a la nube primero.');
    }
    return createCloudInvitation({
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      role: inviteRole,
      createdBy: firebaseUser.uid,
    });
  };

  const loadMembers = async () => {
    if (!isCloudLinked) return;
    const list = await fetchRestaurantMembers(restaurant.id);
    const idb = await getDb();
    const tx = idb.transaction('members', 'readwrite');
    for (const m of list) await tx.store.put(m);
    await tx.done;
    setMembers(list);
  };

  const updateMemberRole = async (memberId: string, nextRole: UserRole, status: 'active' | 'revoked') => {
    if (!isCloudLinked) return;
    await updateCloudMemberRole(restaurant.id, memberId, nextRole, status);
    await loadMembers();
  };

  const pullHistoricalOrders = async (startMs: number, endMs: number) => {
    if (!isCloudLinked || !isOnline) return 0;
    const fetched = await fetchHistoricalOrdersFromCloud(restaurant.id, startMs, endMs);
    await reloadFromIndexedDb();
    return fetched.length;
  };

  const resolveConflict = async (conflictId: string, resolution: 'keep_remote' | 'keep_local') => {
    const conf = conflicts.find((c) => c.id === conflictId);
    if (!conf) return;

    if (resolution === 'keep_local' && conf.entityType === 'order') {
      const localOrd = conf.localSnapshot as OrderRecord;
      const bumped: OrderRecord = {
        ...localOrd,
        version: Date.now(),
        updatedAtMs: Date.now(),
      };
      await putOrderLocal(bumped);
      await queueSyncOp({
        entityType: 'order',
        entityId: bumped.id,
        action: 'upsert',
        baseVersion: bumped.version - 1,
        payload: bumped,
        priority: 'high',
      });
    } else if (resolution === 'keep_remote' && conf.entityType === 'order') {
      await putOrderLocal(conf.remoteSnapshot as OrderRecord);
    }

    await removeConflictLocal(conflictId);
    await reloadFromIndexedDb();
  };

  const exportBackup = async () => exportFullBackupJson(restaurant.id);

  const importBackup = async (jsonString: string) => {
    const parsed = JSON.parse(jsonString) as {
      schemaVersion?: number;
      restaurant?: RestaurantConfig;
      tables?: TableNode[];
      products?: MenuProduct[];
      orders?: OrderRecord[];
      cashSessions?: CashSession[];
    };

    if (!parsed || parsed.schemaVersion !== 1 || !parsed.restaurant) {
      throw new Error('El archivo de respaldo no tiene una estructura válida de Comandero (v1).');
    }

    const idb = await getDb();
    const targetRestId = restaurant.id;
    const tx = idb.transaction(['restaurant', 'tables', 'products', 'orders', 'cashSessions'], 'readwrite');

    await tx.objectStore('restaurant').put({
      ...parsed.restaurant,
      id: targetRestId,
      ownerId: restaurant.ownerId,
      updatedAtMs: Date.now(),
    });

    let tblCount = 0;
    for (const t of parsed.tables || []) {
      await tx.objectStore('tables').put({ ...t, restaurantId: targetRestId });
      tblCount++;
    }
    let prodCount = 0;
    for (const p of parsed.products || []) {
      await tx.objectStore('products').put({ ...p, restaurantId: targetRestId });
      prodCount++;
    }

    // Deduplicate orders and cash sessions by ID
    const existingOrders = new Set(orders.map((o) => o.id));
    let ordCount = 0;
    for (const o of parsed.orders || []) {
      if (!existingOrders.has(o.id)) {
        await tx.objectStore('orders').put({ ...o, restaurantId: targetRestId });
        ordCount++;
      }
    }

    const existingSessions = new Set(cashSessions.map((s) => s.id));
    let csCount = 0;
    for (const s of parsed.cashSessions || []) {
      if (!existingSessions.has(s.id)) {
        await tx.objectStore('cashSessions').put({ ...s, restaurantId: targetRestId });
        csCount++;
      }
    }

    await tx.done;
    await reloadFromIndexedDb();
    return { tables: tblCount, products: prodCount, orders: ordCount, cashSessions: csCount };
  };

  const value: ComanderoContextValue = {
    ready,
    authReady,
    emailVerified,
    isOnline,
    syncStatus,
    firebaseUser,
    cloudRestaurantId,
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
    outbox,
    conflicts,
    isCloudLinked,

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
    sendOrderToKitchen,
    cancelOrderItem,
    requestTableBill,
    splitOrderByItems,
    recordOrderPayment,
    advanceKitchenOrder,
    playKitchenBell,
    openCashSession,
    addCashMovement,
    closeCashSession,
    signInWithGoogle,
    registerWithEmail,
    loginWithEmail,
    resetPassword,
    resendVerificationEmail,
    refreshEmailVerification,
    signOutCloud,
    createAndMigrateCloudRestaurant,
    joinRestaurantWithInvite,
    createInvite,
    loadMembers,
    updateMemberRole,
    syncNow,
    pullHistoricalOrders,
    resolveConflict,
    exportBackup,
    importBackup,
  };

  return <ComanderoContext.Provider value={value}>{children}</ComanderoContext.Provider>;
};

export function useComandero() {
  const ctx = useContext(ComanderoContext);
  if (!ctx) throw new Error('useComandero debe usarse dentro de ComanderoProvider');
  return ctx;
}
