# Security Specification — Comandero

## 1. Data Invariants
1. **Default Deny**: All unmatched paths under `/databases/{database}/documents` are denied by default.
2. **Multi-Tenant Isolation**: Every restaurant sub-resource (`tables`, `products`, `orders`, `cashSessions`, `members`, `invitations`, `devices`, and `adjustments`) belongs to an explicit `restaurantId` and requires active membership in `/restaurants/{restaurantId}/members/{uid}` (`status == 'active'`).
3. **Platform Admin vs Restaurant Admin Separation**:
   - `platform_admin` is validated exclusively via `/admins/{uid}` (`role == 'platform_admin' && status == 'active'`), with zero hardcoded email bypasses in rules.
   - `platform_admin` can manage platform registry / commercial `plan` entitlements on `/restaurants/{restaurantId}` (`plan` only), and does NOT have unrestricted access to tenant operational records or `/users/{uid}/private`.
   - Restaurant `admin` cannot self-assign or modify `plan` (`free` / `premium`) directly in Firestore.
4. **RBAC Privilege Separation**:
   - `admin`: Full access to restaurant configuration (except `plan`), member/device management, invitations, floor plan layout, product catalog, active orders, open cash sessions, and creating immutable adjustments on closed records.
   - `mesero`: Can create/update non-terminal orders (`open`/`pending`/`cancelled` draft/sent items) and table occupancy fields; cannot edit `discount`, `tip`, `paidAmount`, `payments`, menu prices, restaurant config, members, or cash sessions.
   - `cocina`: Can read active orders/tables/products and ONLY advance authorized kitchen preparation states (`pending -> preparing -> ready -> delivered`) and matching table preparation statuses; cannot alter `items`, quantities, prices, discounts, taxes, or payments.
   - `cajero`: Can read orders/tables/products/cashSessions, process order payments/discounts/tips/closures, release tables, and open/update/close cash sessions; cannot modify `items` or `subtotal`.
5. **Immutable Financial Records & Auditable Adjustments**:
   - Paid or cancelled `OrderRecord` documents (`status in ['paid', 'cancelled']`) and closed `CashSession` documents (`status == 'closed'`) cannot be modified or deleted by ANY client, including restaurant admins.
   - Post-close corrections or reversals are recorded strictly as append-only documents in `/orders/{orderId}/adjustments/{adjustmentId}` and `/cashSessions/{sessionId}/adjustments/{adjustmentId}`.
6. **Temporal, Cryptographic & Schema Integrity**:
   - Invitation codes use CSPRNG (`crypto.getRandomValues`), enforce `expiresAt > request.time`, single-use transition (`pending -> accepted`), and role + tenant binding.
   - Device sessions are tracked in `/restaurants/{restaurantId}/devices/{deviceId}` and can be revoked by restaurant admins.
   - All `createdAt` fields must equal `request.time` on creation and remain immutable on update; `updatedAt` must equal `request.time`.
   - All writes enforce `keys().hasAll(...)` and `keys().hasOnly(...)` with strict `.size()`, numeric bounds (`discount <= subtotal`), and regex ID checks (`^[a-zA-Z0-9_\-]+$`).
7. **PII Isolation**:
   - Email and phone numbers live in `/users/{userId}/private/{docId}`, readable and writable strictly by the owning user (`request.auth.uid == userId`).

## 2. The "Dirty Dozen+" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Reading `/restaurants/r1/orders/o1` with `auth == null`.
2. **Unverified Email Spoofing**: Writing `/restaurants/r1` with `email_verified: false`.
3. **Shadow Field Injection**: Creating `/restaurants/r1/products/p1` with an extra undeclared field `isVerified: true`.
4. **Cross-Tenant Read**: User belonging to `r1` attempting `get` or `list` on `/restaurants/r2/orders`.
5. **Waiter Price/Payment Manipulation**: User with role `mesero` attempting to update `/restaurants/r1/products/p1` price or `paidAmount`/`payments` on an order.
6. **Self-Role Escalation**: User with role `mesero` attempting to update `/restaurants/r1/members/{uid}` to `role: 'admin'`.
7. **Closed Cash Closure Tampering**: Admin or `cajero` attempting to update `countedCash` on a `CashSession` where `status == 'closed'`.
8. **Terminal Order Tampering**: Admin or `mesero` attempting to modify a `paid` or `cancelled` `OrderRecord`.
9. **ID Poisoning**: Creating a document with path ID `bad$id` or >128 chars.
10. **PII Snooping**: Another user (even `platform_admin`) attempting to read `/users/u1/private/info`.
11. **Timestamp Forgery**: Creating an order with `createdAt` set to a fake past timestamp instead of `request.time`.
12. **Invitation Hijacking**: Accepting a `revoked`, `accepted`, or `expired` (`expiresAt <= request.time`) invitation code.
13. **Plan Self-Escalation**: Restaurant admin creating a restaurant with `plan: 'premium'` or updating `plan`, `adFreePermanent`, `proExpiresAtMs`, `maxDevices`, or `revocationEpoch` directly in Firestore.
14. **Kitchen Financial Tampering**: `cocina` user attempting to alter `items`, `total`, or `payments` when advancing kitchen status.
15. **Phase 5 Cryptographic Licensing & Anti-Rollback**:
    - All commercial entitlements (`adFreePermanent`, `proActive`, `proExpiresAtMs`, `maxDevices`, `revocationEpoch`) are signed server-side using ECDSA P-256 (`ES256`) and verified offline by WebCrypto against the server's public JWK; client-supplied `restaurant.plan` alone cannot unlock Pro or ad removal.
    - CSPRNG single-use license codes are stored strictly as SHA-256 hashes + masked previews on the server and redeemed atomically under store mutex (`withStoreLock`), rejecting reuse, revocation, expiration, cross-restaurant redemption, or concurrent races.
    - `adFreePermanent` is decoupled from temporary `proExpiresAtMs` so permanent ad removal persists after Pro expiration.
    - Anti-clock-rollback monotonic timestamps (`CLOCK_ROLLBACK_TOLERANCE_MS = 10m`) and `offlineCheckMaxHours` suspend Pro sync cleanly on tampering without deleting local IndexedDB data.
    - Atomic server-enforced device caps (`1` device for Free/Local Sin Anuncios, `5` default for Pro) block unauthorized devices (`409 device_limit_reached`), while temporary single-use QR/link codes (`LNK-...`, 15 min TTL) remain strictly separate from commercial license codes.
    - Private Platform Admin Console (`/admins/{uid}` verified on Firestore + backend) is inaccessible to restaurant admins and has zero access to restaurant orders, sales, or operational menus.

