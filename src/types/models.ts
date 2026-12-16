import type { AppliedMenuOffer } from '../utils/menuOffers';
export type UserRole = 'admin' | 'mesero' | 'cocina' | 'cajero';

export type TableStatus =
  | 'available'
  | 'occupied'
  | 'preparing'
  | 'ready'
  | 'pending_payment'
  | 'out_of_service'
  | 'reserved';

export type TableKind = 'table' | 'wall' | 'bar' | 'column' | 'decor';
export type TableShape = 'square' | 'rectangle' | 'circle';

export type OrderStatus =
  | 'open'
  | 'pending'
  | 'preparing'
  | 'ready'
  | 'delivered'
  | 'paid'
  | 'cancelled';

export type OrderType = 'dine_in' | 'takeaway' | 'direct';
export type PrintFormat = '58mm' | '80mm' | 'letter';
export type SubscriptionPlan = 'free' | 'premium';
export type CommercialPlanTier = 'free' | 'basic' | 'local_ad_free' | 'pro';
export type LicenseCycle =
  | 'monthly'
  | 'quarterly'
  | 'semiannual'
  | 'annual'
  | 'promo'
  | 'permanent';
export type LicenseCodeStatus = 'unused' | 'redeemed' | 'revoked' | 'expired';
export type ThemeMode = 'light' | 'dark';

export interface PromotionConfig {
  id: string;
  title: string;
  description: string;
  planTier: 'basic' | 'local_ad_free' | 'pro';
  cycle: LicenseCycle;
  discountPercent: number;
  durationDays?: number;
  active: boolean;
}

export interface CommercialConfig {
  currency: 'COP';
  /** Legacy free-plan settings retained only to read existing installations safely. */
  freePlan: {
    tier: 'free';
    name: string;
    priceCop: number;
    maxDevices: number;
    adFree: boolean;
    cloudSync: boolean;
    description: string;
  };
  basicPlan: {
    tier: 'basic';
    name: string;
    monthlyPriceCop: number;
    maxDevices: number;
    monthlyDurationDays: number;
    adFree: boolean;
    cloudSync: boolean;
    description: string;
  };
  localAdFreePlan: {
    tier: 'local_ad_free';
    name: string;
    priceCop: number;
    maxDevices: number;
    adFree: boolean;
    cloudSync: boolean;
    description: string;
  };
  proPlan: {
    tier: 'pro';
    name: string;
    monthlyPriceCop: number;
    quarterlyPriceCop: number;
    semiannualPriceCop: number;
    annualPriceCop: number;
    maxDevices: number;
    monthlyDurationDays: number;
    adFree: boolean;
    cloudSync: boolean;
    description: string;
  };
  gracePeriodHours: number;
  offlineCheckMaxHours: number;
  sessionFreeOfflineHours?: number;
  sessionPaidOfflineHours?: number;
  sessionTransfersPerDay?: number;
  defaultTrialDays: number;
  expirationWarningDays: number;
  promotions: PromotionConfig[];
  updatedAtMs: number;
}

export interface SignedEntitlementPayload {
  version: 1;
  jti: string;
  keyId: string;
  restaurantId: string;
  planTier: CommercialPlanTier;
  adFreePermanent: boolean;
  proActive: boolean;
  proExpiresAtMs: number | null;
  basicExpiresAtMs?: number | null;
  maxDevices: number;
  gracePeriodMs: number;
  offlineCheckMaxMs: number;
  issuedAtMs: number;
  lastValidatedAtMs: number;
  revocationEpoch: number;
}

export interface EffectiveEntitlementState {
  verified: boolean;
  planTier: CommercialPlanTier;
  adFreePermanent: boolean;
  adFreeActive: boolean;
  proConfigured: boolean;
  proSyncActive: boolean;
  inGracePeriod: boolean;
  expiresSoon: boolean;
  proExpired: boolean;
  proExpiresAtMs: number | null;
  basicExpiresAtMs?: number | null;
  basicActive?: boolean;
  daysRemaining: number | null;
  maxDevices: number;
  clockTampered: boolean;
  offlineExpired: boolean;
  revocationEpoch: number;
  lastValidatedAtMs: number;
  reason?: string;
}

export interface DeviceLinkRecord {
  linkCode: string;
  restaurantId: string;
  restaurantName: string;
  role: UserRole;
  inviteCode?: string;
  expiresAtMs: number;
  createdAtMs: number;
  qrPayload: string;
}

export interface PlatformLicenseCodeSummary {
  id: string;
  codePreview: string;
  planTier: 'basic' | 'local_ad_free' | 'pro';
  cycle: LicenseCycle;
  durationDays: number | null;
  grantAdFreePermanent: boolean;
  maxDevices: number;
  targetRestaurantId: string;
  status: LicenseCodeStatus;
  amountCop: number;
  notes: string;
  activationExpiresAtMs: number | null;
  createdByUid: string;
  createdAtMs: number;
  redeemedByUid?: string;
  redeemedRestaurantId?: string;
  redeemedAtMs?: number;
  revokedAtMs?: number;
  revokedReason?: string;
}

export interface PlatformRestaurantBillingSummary {
  restaurantId: string;
  name: string;
  ownerUid: string;
  ownerEmail?: string;
  effectiveTier: CommercialPlanTier;
  adFreePermanent: boolean;
  adFreePaymentRef?: string;
  proExpiresAtMs: number | null;
  basicExpiresAtMs?: number | null;
  proRevoked: boolean;
  revocationEpoch: number;
  maxDevices: number;
  activeDeviceCount: number;
  devices: DeviceSession[];
  trialAssigned: boolean;
  legacyMigrated?: boolean;
  accountStatus: 'active' | 'revoked' | 'deleted';
  accountStatusChangedAtMs?: number;
  accountStatusReason?: string;
  updatedAtMs: number;
}

export interface PlatformPaymentRecord {
  id: string;
  restaurantId: string;
  planTier: 'basic' | 'local_ad_free' | 'pro';
  cycle: LicenseCycle;
  amountCop: number;
  currency: string;
  nequiReference: string;
  codeId?: string;
  codePreview?: string;
  verifiedByUid: string;
  createdAtMs: number;
}

export interface PlatformAuditLogEntry {
  id: string;
  actorUid: string;
  action: string;
  targetId: string;
  summary: string;
  createdAtMs: number;
}

export type SyncStatus =
  | 'local_only'
  | 'synced'
  | 'syncing'
  | 'offline'
  | 'pending'
  | 'conflict';

export interface ZoneDefinition {
  id: string;
  name: string;
}

export interface CategoryDefinition {
  id: string;
  name: string;
}

export interface PaymentMethodConfig {
  id: string;
  name: string;
  enabled: boolean;
  isCash: boolean;
}

export interface RestaurantConfig {
  id: string;
  ownerId: string;
  name: string;
  nit?: string;
  address?: string;
  phone?: string;
  logoDataUrl?: string; // Stored locally in IndexedDB only (never pushed to Firestore)
  currency: string;
  taxRate: number; // e.g., IVA %
  incRate: number; // Impuesto Nacional al Consumo % (typical 8% in Colombia)
  suggestedTipRate: number; // e.g., 10%
  printFormat: PrintFormat;
  plan: SubscriptionPlan;
  adFreePermanent?: boolean;
  proExpiresAtMs?: number | null;
  maxDevices?: number;
  revocationEpoch?: number;
  zones: ZoneDefinition[];
  paymentMethods: PaymentMethodConfig[];
  categories: CategoryDefinition[];
  version: number;
  updatedAtMs: number;
}

export interface RestaurantMember {
  uid: string;
  restaurantId: string;
  displayName: string;
  role: UserRole;
  status: 'active' | 'revoked';
  inviteCode?: string;
  updatedAtMs: number;
}

export interface RestaurantInvitation {
  code: string;
  restaurantId: string;
  restaurantName: string;
  role: UserRole;
  createdBy: string;
  status: 'pending' | 'accepted' | 'revoked';
  acceptedBy?: string;
  expiresAtMs?: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface DeviceSession {
  id: string;
  restaurantId: string;
  uid: string;
  userName: string;
  role?: UserRole;
  deviceLabel: string;
  status: 'active' | 'revoked';
  lastSeenAtMs: number;
  updatedAtMs: number;
}

export type OrderAdjustmentType =
  | 'refund'
  | 'void_reversal'
  | 'tip_correction'
  | 'discount_correction'
  | 'payment_method_correction';

export interface OrderAdjustment {
  id: string;
  restaurantId: string;
  orderId: string;
  type: OrderAdjustmentType;
  amountDelta: number;
  reason: string;
  createdBy: string;
  createdByName: string;
  createdAtMs: number;
}

export type CashSessionAdjustmentType =
  | 'cash_correction'
  | 'expense_adjustment'
  | 'income_adjustment'
  | 'audit_note';

export interface CashSessionAdjustment {
  id: string;
  restaurantId: string;
  cashSessionId: string;
  type: CashSessionAdjustmentType;
  amountDelta: number;
  reason: string;
  createdBy: string;
  createdByName: string;
  createdAtMs: number;
}

export interface TableNode {
  id: string;
  restaurantId: string;
  zoneId: string;
  name: string;
  number?: string;
  kind: TableKind;
  shape: TableShape;
  x: number; // Logical 0..1200 space
  y: number; // Logical 0..800 space
  width: number;
  height: number;
  rotation: number;
  capacity: number;
  status: TableStatus;
  currentOrderId?: string;
  guestCount?: number;
  occupiedAt?: number;
  deleted: boolean;
  version: number;
  updatedAtMs: number;
}

export interface ProductOption {
  id: string;
  name: string;
  extraPrice: number; // Integer COP
}

export interface MenuProduct {
  id: string;
  restaurantId: string;
  name: string;
  description?: string;
  categoryId: string;
  price: number; // Integer COP
  available: boolean;
  favorite: boolean;
  variants: ProductOption[];
  addons: ProductOption[];
  imageUrl?: string; // External HTTPS URL or omitted
  localImageDataUrl?: string; // Compressed local image stored in IndexedDB only
  qrThumbnailJpeg?: string | null; // Bounded public JPEG (raw Base64); null explicitly removes it
  deleted: boolean;
  version: number;
  updatedAtMs: number;
}

export type OrderItemKitchenStatus =
  | 'draft'
  | 'pending'
  | 'preparing'
  | 'ready'
  | 'delivered'
  | 'cancelled';

export interface OrderItem {
  itemId: string;
  productId: string;
  productName: string;
  unitPrice: number; // Frozen at order time (Integer COP)
  quantity: number;
  variantName?: string;
  variantPrice: number;
  addons: ProductOption[];
  notes?: string;
  batchNumber: number;
  kitchenStatus: OrderItemKitchenStatus;
  sentAtMs?: number;
  cancelReason?: string;
  cancelledBy?: string;
  cancelledAtMs?: number;
}

export interface OrderPayment {
  paymentId: string; // Idempotency key
  methodId: string;
  methodName: string;
  amount: number; // Applied to bill (Integer COP)
  receivedAmount: number;
  changeAmount: number;
  tipAmount: number;
  splitLabel?: string;
  paidAtMs: number;
  cashierId: string;
  cashierName: string;
}

export interface OrderRecord {
  id: string;
  restaurantId: string;
  orderNumber: number;
  tableId?: string;
  tableName?: string;
  orderType: OrderType;
  status: OrderStatus;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  appliedMenuOffer?: AppliedMenuOffer; // server-owned, optional for legacy orders
  ivaTax?: number;
  incTax?: number;
  tax: number;
  tip: number;
  total: number;
  paidAmount: number;
  payments: OrderPayment[];
  waiterId: string;
  waiterName: string;
  guestCount?: number;
  openedAtMs: number;
  closedAtMs?: number;
  version: number;
  updatedAtMs: number;
}

export interface CashMovement {
  id: string;
  type: 'income' | 'expense';
  amount: number; // Integer COP
  reason: string;
  createdBy: string;
  createdAtMs: number;
}

export interface CashSession {
  id: string;
  restaurantId: string;
  status: 'open' | 'closed';
  openedBy: string;
  openedByName: string;
  openedAtMs: number;
  initialBase: number;
  movements: CashMovement[];
  expectedCash: number;
  countedCash?: number;
  difference?: number;
  totalSales: number;
  salesByMethod?: Record<string, number>;
  appliedPaymentIds?: string[];
  closedBy?: string;
  closedByName?: string;
  closedAtMs?: number;
  version: number;
  updatedAtMs: number;
}

export type OutboxEntityType =
  | 'restaurant'
  | 'table'
  | 'product'
  | 'order'
  | 'cashSession';

export interface OutboxOpMeta {
  backupRestore?:boolean;
  kind?:
    | 'open_table_order'
    | 'payment_atomic'
    | 'table_transfer'
    | 'table_merge'
    | 'split_order'
    | 'cash_close';
  tableId?: string;
  relatedOrderId?: string;
  targetTableId?: string;
  cashSessionId?: string;
  paymentIds?: string[];
  movementIds?: string[];
}

export interface OutboxOp {
  id: string;
  restaurantId: string;
  uid: string;
  tenantKey: string;
  operationId?: string;
  entityType: OutboxEntityType;
  entityId: string;
  action: 'upsert' | 'delete';
  baseVersion: number;
  payload: unknown;
  meta?: OutboxOpMeta;
  priority: 'high' | 'normal';
  retryCount: number;
  nextRetryAt: number;
  claimId?: string;
  claimedUntilMs?: number;
  createdAtMs: number;
  lastError?: string;
  failedPermanent?: boolean;
  permanentReason?: string;
  diagnosticStage?: string;
  diagnosticCode?: string;
}

export interface CloudSyncTelemetry {
  sessionStartedAtMs: number;
  queriesExecuted: number;
  docsReceived: number;
  docsSkippedUnchanged: number;
  writesExecuted: number;
  skippedPreReads: number;
  retriesCount: number;
  permanentErrorsCount: number;
  coalescedOpsCount: number;
  historyQueriesCount: number;
  lastSyncDurationMs: number;
  totalSyncDurationMs: number;
  syncRunsCount: number;
  activeListeners: string[];
  activeRole: UserRole | null;
  cloudEnabled: boolean;
}

export interface SyncConflict {
  id: string;
  restaurantId: string;
  uid: string;
  tenantKey: string;
  entityType: 'order' | 'cashSession' | 'table' | 'product';
  entityId: string;
  title: string;
  description: string;
  localSnapshot: unknown;
  remoteSnapshot: unknown;
  createdAtMs: number;
}
