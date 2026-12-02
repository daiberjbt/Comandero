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
export type ThemeMode = 'light' | 'dark';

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
  createdAtMs: number;
  updatedAtMs: number;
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

export interface OutboxOp {
  id: string;
  entityType: OutboxEntityType;
  entityId: string;
  action: 'upsert' | 'delete';
  baseVersion: number;
  payload: unknown;
  priority: 'high' | 'normal';
  retryCount: number;
  nextRetryAt: number;
  createdAtMs: number;
  lastError?: string;
}

export interface SyncConflict {
  id: string;
  entityType: 'order' | 'cashSession' | 'table' | 'product';
  entityId: string;
  title: string;
  description: string;
  localSnapshot: unknown;
  remoteSnapshot: unknown;
  createdAtMs: number;
}
