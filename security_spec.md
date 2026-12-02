# Security Specification — Comandero

## 1. Data Invariants
1. **Default Deny**: All unmatched paths under `/databases/{database}/documents` are denied by default.
2. **Multi-Tenant Isolation**: Every restaurant sub-resource (`tables`, `products`, `orders`, `cashSessions`, `members`, `invitations`) belongs to an explicit `restaurantId` and requires active membership in `/restaurants/{restaurantId}/members/{uid}` (`status == 'active'`).
3. **RBAC Privilege Separation**:
   - `admin`: Full access to restaurant configuration, member management, invitations, floor plan layout, product catalog, orders, and cash sessions (except modifying closed cash sessions).
   - `mesero`: Can create/update orders (open/pending/cancelled items) and table occupancy fields; cannot edit menu prices, restaurant config, members, or close cash register.
   - `cocina`: Can read orders/tables/products and update kitchen preparation statuses (`pending`, `preparing`, `ready`, `delivered`) and item kitchen states; cannot edit prices or record payments.
   - `cajero`: Can read orders/tables/products/cashSessions, process order payments/discounts/tips, release tables, and open/update/close cash sessions.
4. **Immutable Audit Logs & Terminal State Locking**:
   - Closed `CashSession` documents (`status == 'closed'`) cannot be modified or deleted by any client, including admins.
   - Paid or cancelled `OrderRecord` documents (`status in ['paid', 'cancelled']`) cannot be modified by non-admins.
5. **Anti-Privilege-Escalation**:
   - Users cannot self-assign `role` or `restaurantId` on `/users/{uid}` without either creating a new restaurant where they are `ownerId` or consuming a valid `pending` invitation code matching their chosen role.
   - Users cannot modify their own role in `/restaurants/{restaurantId}/members/{uid}`.
6. **Temporal & Schema Integrity**:
   - All `createdAt` fields must equal `request.time` on creation and remain immutable on update.
   - All `updatedAt` fields must equal `request.time` on update.
   - All writes enforce `keys().hasAll(...)` and `keys().hasOnly(...)` with strict string `.size()` and regex ID checks (`^[a-zA-Z0-9_\-]+$`).
7. **PII Isolation**:
   - Email and phone numbers live in `/users/{userId}/private/{docId}`, readable and writable only by the owning user or platform admin.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Reading `/restaurants/r1/orders/o1` with `auth == null`.
2. **Unverified Email Spoofing**: Writing `/restaurants/r1` with `email_verified: false` even if email matches admin.
3. **Shadow Field Injection**: Creating `/restaurants/r1/products/p1` with an extra undeclared field `isVerified: true`.
4. **Cross-Tenant Read**: User belonging to `r1` attempting `get` or `list` on `/restaurants/r2/orders`.
5. **Waiter Price Manipulation**: User with role `mesero` attempting to update `/restaurants/r1/products/p1` price.
6. **Self-Role Escalation**: User with role `mesero` attempting to update `/restaurants/r1/members/{uid}` to `role: 'admin'`.
7. **Closed Cash Closure Tampering**: Admin or `cajero` attempting to update `countedCash` on a `CashSession` where `status == 'closed'`.
8. **Terminal Order Tampering**: `mesero` attempting to modify items on an `OrderRecord` where `status == 'paid'`.
9. **ID Poisoning**: Creating a document with path ID `../../etc/passwd` or 500-char string.
10. **PII Snooping**: Authenticated user `u2` attempting to read `/users/u1/private/profile`.
11. **Timestamp Forgery**: Creating an order with `createdAt` set to a fake past timestamp instead of `request.time`.
12. **Invitation Hijacking**: Accepting a `revoked` or `accepted` invitation code to join a restaurant.
