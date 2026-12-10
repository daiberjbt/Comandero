# Comandero Pro — evolution contract

Approved scope: inventory, recipes and production costs, purchases and suppliers, expenses and receivables/payables, business dashboard, advanced reporting and local insights, kitchen stations/timers, promotions/combos, CSV/Excel-compatible import, item-based split, advanced printing, cash denominations and audit, independent QR menu and optional table requests. No loyalty, reservations, or delivery management. Existing takeaway/direct orders remain unchanged.

## Release gates
- Develop in feature/pro-business-suite. Main and production remain stable until integration tests, rules tests, container QA and practical acceptance checks pass.
- Existing Free/Local features remain unchanged. New premium mutations require a verified active Pro term; no premium writes in expiry grace. Existing accepted orders can finish. Retain historical data with authorized read/export; no destructive downgrade.
- Local UX gates are not trust boundaries. Enforce membership, session, tenant, and current paid term at the backend and Firestore rules. No public reads of private POS collections.
- Preserve existing visual components, spacing, icons, responsive layout and dark mode; lazy-load new views and opt-in modules. No external AI dependency.
- Use additive versioned IndexedDB migrations, atomic ledger mutations, immutable cost snapshots and idempotent operation IDs. Test multi-device conflict recovery and backup/restore before release. Never double count purchases and cost of goods sold, or cash expenses and operating expenses.
- Public menu is an independent lightweight page, no sign-in/install, no directory or indexing. Opaque revocable per-table links; QR is not proof of physical presence. Separate public projection with allowlisted fields, cache and explicit publication. Owner toggles menu publication and customer ordering independently; ordering requires menu enabled and valid active table session, server-side prices, current Pro, bounded request, rate limiting and idempotency. Staff approval before existing kitchen/order workflow. No client access to internal POS docs or direct writes. Recheck price/availability on acceptance. Disable public service when Pro expires; preserve accepted orders.
- Offline local POS remains available under existing authorization policy; public QR requests require internet. No external customer data collection beyond operational necessity.

## Sequencing
1. Shared premium module policy and domain tests; inactive until integrated.
2. Tenant-scoped persistent inventory, recipes, purchases and expenses with migrations and testable ledgers; sync, backup and authorization together before exposure.
3. Dashboard, local insights, advanced reporting.
4. Independent public menu projection and secure request lifecycle, then UI integration.
5. Operational enhancements, regression, device checks and release.
