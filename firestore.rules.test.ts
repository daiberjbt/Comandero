/**
 * Security Rule Verification Scenarios (Dirty Dozen Payloads)
 * Documents expected PERMISSION_DENIED assertions for Firestore Security Rules.
 */
export interface SecurityTestCase {
  id: string;
  title: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: SecurityTestCase[] = [
  {
    id: 'DD-01',
    title: 'Unauthenticated order read',
    operation: 'get',
    path: '/restaurants/rest_1/orders/ord_1',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    title: 'Unverified email spoofing admin write',
    operation: 'create',
    path: '/restaurants/rest_1',
    auth: { uid: 'u_spoof', email: 'djbtorreglosa@gmail.com', email_verified: false },
    payload: { id: 'rest_1', ownerId: 'u_spoof', name: 'Spoof' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    title: 'Shadow field injection on product create',
    operation: 'create',
    path: '/restaurants/rest_1/products/prod_1',
    auth: { uid: 'u_admin', email_verified: true },
    payload: { id: 'prod_1', restaurantId: 'rest_1', name: 'Arepa', isVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    title: 'Cross-tenant order list query',
    operation: 'list',
    path: '/restaurants/rest_2/orders',
    auth: { uid: 'u_rest1_waiter', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    title: 'Waiter modifying product price',
    operation: 'update',
    path: '/restaurants/rest_1/products/prod_1',
    auth: { uid: 'u_waiter', email_verified: true },
    payload: { price: 100 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    title: 'Waiter escalating own role to admin',
    operation: 'update',
    path: '/restaurants/rest_1/members/u_waiter',
    auth: { uid: 'u_waiter', email_verified: true },
    payload: { role: 'admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    title: 'Modifying closed cash closure record',
    operation: 'update',
    path: '/restaurants/rest_1/cashSessions/cs_closed',
    auth: { uid: 'u_admin', email_verified: true },
    payload: { countedCash: 999999 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    title: 'Waiter modifying already paid order',
    operation: 'update',
    path: '/restaurants/rest_1/orders/ord_paid',
    auth: { uid: 'u_waiter', email_verified: true },
    payload: { total: 0 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    title: 'Path ID poisoning with invalid characters',
    operation: 'create',
    path: '/restaurants/rest_1/tables/bad$id',
    auth: { uid: 'u_admin', email_verified: true },
    payload: { id: 'bad$id' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    title: 'Reading another user private PII document',
    operation: 'get',
    path: '/users/u_victim/private/info',
    auth: { uid: 'u_attacker', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    title: 'Client timestamp forgery on order create',
    operation: 'create',
    path: '/restaurants/rest_1/orders/ord_fake_time',
    auth: { uid: 'u_waiter', email_verified: true },
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    title: 'Consuming revoked invitation code',
    operation: 'create',
    path: '/restaurants/rest_1/members/u_attacker',
    auth: { uid: 'u_attacker', email_verified: true },
    payload: { uid: 'u_attacker', role: 'admin', inviteCode: 'revoked_code' },
    expected: 'PERMISSION_DENIED',
  },
];
