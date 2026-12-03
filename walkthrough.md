# Security Summary

Fase 1 de endurecimiento de seguridad y optimización completada sobre **Comandero** preservando el diseño visual existente, el flujo completo de autenticación (correo/contraseña, Google, recuperación y verificación), el gestor visual de mesas y la arquitectura offline-first basada en IndexedDB y cola de sincronización (`outbox`).

## Correcciones Implementadas

1. **Separación de roles de plataforma y bloqueo de autoasignación de plan (`plan: 'premium'`)**
   - `firestore.rules` y `firebase-blueprint.json` restringen `plan == 'free'` en la creación de restaurantes y prohíben que administradores de restaurante modifiquen el campo `plan`.
   - Los privilegios de plataforma (`isPlatformAdmin()`) se validan exclusivamente mediante documentos `/admins/{uid}` con `role == 'platform_admin'` y `status == 'active'`, eliminando cualquier referencia hardcoded a correos personales.
2. **Aislamiento estricto multi-tenant**
   - Lecturas, listados y escrituras en `tables`, `products`, `orders`, `cashSessions`, `members`, `invitations`, `devices` y `adjustments` exigen membresía activa en `/restaurants/{restaurantId}/members/{request.auth.uid}` y coincidencia exacta de `restaurantId`.
   - `clearRestaurantTenantData` purga inmediatamente datos locales de IndexedDB, `outbox` y conflictos ante revocación o cambio de restaurante.
3. **Restricción estricta de rol `cocina`**
   - En `firestore.rules`, `src/utils/rbac.ts`, `syncEngine.ts`, `ComanderoContext.tsx` y `OrderPanelModal.tsx`, el rol `cocina` solo puede leer pedidos/mesas/productos y transicionar el estado del pedido (`pending -> preparing -> ready -> delivered`) y estado visual de mesa (`preparing`, `ready`, `occupied`), sin modificar `items`, cantidades, precios, descuentos, impuestos o pagos.
4. **Inmutabilidad financiera y ajustes auditables append-only**
   - Los pedidos en estado `paid` o `cancelled` y las sesiones de caja en estado `closed` son inmutables para todos los clientes (incluido `admin`).
   - Las correcciones posteriores al cierre se registran únicamente mediante subcolecciones append-only (`/orders/{orderId}/adjustments/{adjustmentId}` y `/cashSessions/{sessionId}/adjustments/{adjustmentId}`), habilitadas solo para `admin` del restaurante desde `InvoicesView` y `CashRegisterView`.
5. **Validación integral de transiciones, importes y medios de pago**
   - `rbac.ts`, `ComanderoContext.tsx` y `firestore.rules` validan transiciones permitidas de estado, `discount <= subtotal`, montos enteros en COP, cantidades mínimas/máximas y pagos válidos antes de cerrar pedidos.
6. **Invitaciones criptográficamente seguras y revocación de usuarios/dispositivos**
   - Se reemplazó `Math.random()` por `crypto.getRandomValues` / `crypto.randomUUID` (`generateSecureCode`, `generateLocalId`).
   - Las invitaciones tienen vencimiento obligatorio (`48h` por defecto, máximo `14d`), son de un solo uso (`pending -> accepted`) y quedan ligadas a `restaurantId` y `role`.
   - Listeners en tiempo real sobre `/members/{uid}` y `/devices/{deviceId}` revocan sesión local y limpian caché del tenant inmediatamente si el administrador revoca acceso o dispositivo.
7. **Endurecimiento del servidor backend (`server.ts`)**
   - Removida la generación aleatoria de secretos temporales en tiempo de ejecución; ahora exige `PAYMENT_ENTITLEMENT_SECRET` persistente (`>= 32` caracteres), fallando cerrado (`503`) si no está configurado.
   - `/api/payments/remove-ads/verify-code` y `/api/payments/remove-ads/check-entitlement` exigen Bearer Firebase ID Token válido verificado criptográficamente (RS256 contra certificados públicos de Google, `email_verified === true`), membresía activa en Firestore (`admin` para activación), validación de entradas y rate limiting con ventana deslizante (`429`).
8. **Higiene de logs, entradas, imágenes, impresiones y CSV**
   - `firebaseClient.ts`, `server.ts` y `ErrorBoundary.tsx` sanitizan y ocultan correos, tokens y UIDs completos.
   - `backupSanitizer.ts` previene *prototype pollution* (`__proto__`, `constructor`, `prototype`), bloquea escalamiento de `plan`, limita archivos a `5 MB` y sanea texto/montos.
   - `MenuManagerView.tsx` y `SettingsView.tsx` bloquean SVG en cargas de imágenes (`PNG/JPEG/WEBP <= 5 MB`) y exigen `https://` sin credenciales embebidas en `imageUrl`.
   - `receiptPdf.ts` aplica escape HTML completo e iframe con `sandbox` y CSP restrictivo.
   - `currency.ts` neutraliza *CSV Formula Injection* (`=`, `+`, `-`, `@`, `\t`, `\r`, incluso con espacios iniciales).

## PoC Verification

| Escenario / PoC Verificado | Resultado | Evidencia |
| --- | --- | --- |
| Petición sin token, token forjado o correo sin verificar a `/api/payments/remove-ads/verify-code` | `HTTP 401` rechazado | `tests/security.test.ts` (Test 1 - PASS) |
| Mesero activo intentando activar licencia sin anuncios en backend | `HTTP 403` rechazado | `tests/security.test.ts` (Test 2 - PASS) |
| Envío de `restaurantId` local (`local_*`) o referencia Nequi con payload XSS `<script>` | `HTTP 400` rechazado | `tests/security.test.ts` (Test 3 - PASS) |
| Servidor sin `PAYMENT_ENTITLEMENT_SECRET` válido (`< 32` bytes) | Falla cerrado (`HTTP 503` y `activationConfigured: false`) | `tests/security.test.ts` (Test 4 - PASS) |
| Activación HMAC válida por admin, verificación de token manipulado y limitación de intentos | Activación `200`, token alterado `valid: false`, exceso de peticiones `429` | `tests/security.test.ts` (Test 5 - PASS) |
| Generación CSPRNG, bloqueo de `http://`/`javascript:`/`data:image/svg+xml` y CSV injection | Bloqueado y neutralizado | `tests/security.test.ts` (Test 6 - PASS) |
| Matriz RBAC (`admin`, `mesero`, `cocina`, `cajero`) y transiciones terminales | Cumplida | `tests/security.test.ts` (Test 7 - PASS) |
| Respaldo JSON con `__proto__`, `plan: 'premium'`, `http://`, SVG y archivo `> 5 MB` | Saneado / rechazado | `tests/security.test.ts` (Test 8 - PASS) |
| Análisis estático de reglas Firestore (`npx eslint firestore.rules`) y código (`npx eslint .`, `npm run lint`) | 0 errores | Ejecutado tras últimos cambios |
| Despliegue de reglas Firestore en producción (`DeployRules`) | Desplegado | Confirmado |
| Suite de reglas en `firestore.rules.test.ts` (`@firebase/rules-unit-testing`, 10 pruebas DD-01..DD-12 + RBAC) | OMITIDO (`SKIP`) en este entorno por ausencia de Java Runtime para Firebase Emulator Suite | Listo para ejecutar con `firebase emulators:exec --only firestore "npm run test:rules"` |

---

# Phase 2 Operational & Concurrency Summary

Fase 2 de optimización operativa y concurrencia offline-first completada sobre **Comandero**, conservando todas las correcciones de seguridad de Fase 1, autenticación obligatoria, diseño visual, gestor visual de mesas y arquitectura Firebase + IndexedDB.

## Ajustes Operativos Implementados

1. **Sincronización eficiente de estados terminales (`orders` y `cashSessions`)**
   - `src/services/syncEngine.ts`: Cuando un documento activo desaparece de la consulta activa (`status in ['pending','preparing','ready','delivered']` o caja `status == 'open'`), el listener ejecuta `getDoc` puntual únicamente sobre el documento removido para confirmar si pasó a `paid`, `cancelled` o `closed`, evitando descargar historiales completos ni sondeos periódicos.
2. **Transacciones atómicas e idempotencia estricta**
   - `runTransaction` en Firestore para apertura exclusiva de mesas (`open_table_order`), cobro y cierre atómico con liberación de mesa (`payment_atomic` con `deleteField()`), movimientos y cierre de caja (`cashSession`), transferencias (`table_transfer`) y uniones (`table_merge`).
   - Idempotencia garantizada por `paymentId` en pedidos (`payments[]`) y caja (`appliedPaymentIds[]`), `movement.id` en caja, `operationId` en `outbox` e `inFlightOpsRef` (`runWithOpLock`) en `src/context/ComanderoContext.tsx`.
3. **Numeración distribuida offline-safe**
   - `src/utils/currency.ts` (`deriveDeviceSlot`, `allocateUniqueOrderNumber`) genera números únicos compatibles con operación offline sin colisiones entre dispositivos.
4. **Resolución de conflictos concurrentes y protección financiera**
   - `src/utils/syncMerge.ts` (`mergeOrderItemsConcurrent`, `mergeOrderPaymentsIdempotent`, `mergeOrderRecords`, `mergeDraftItemsIntoRemoteOrder`, `mergeOrValidateCashSession`) preserva ítems, notas, adiciones y cantidades agregadas por múltiples meseros/cocina.
   - Los pedidos cerrados/pagados/cancelados y turnos de caja cerrados nunca se sobrescriben por LWW; cualquier conflicto financiero se envía a `ConflictModal` con bloqueo explícito de `"Forzar versión local"`.
5. **Atomicidad en IndexedDB y aislamiento por restaurante/usuario**
   - `src/db/indexedDb.ts` (v2 con índice `'by-tenant'`): `commitLocalMutation` escribe entidad, `outbox`, `meta` y `conflicts` en una sola transacción `readwrite` atómica, aislando claves por `makeTenantKey(restaurantId, uid)` (`orderSeqMetaKey`).
   - Al cerrar sesión, cambiar de restaurante o sufrir revocación, las operaciones pendientes en `outbox` y conflictos se conservan aislados sin eliminarse y con advertencia clara en `SettingsView` / UI. El ingreso inicial a un restaurante vinculado inicializa un entorno limpio sin mezclar caché de otro restaurante.
6. **Integridad monetaria en COP enteros, precios históricos e impuestos IVA vs INC**
   - Cálculos enteros en COP (`roundCOP`), validación de descuentos (`0 <= discount <= subtotal`), inmutabilidad histórica de precios en pedidos ya emitidos y separación explícita `ivaTax` / `incTax` sin gravar propina.
   - `SettingsView` incluye accesos rápidos por régimen (`INC 8%`, `IVA 19%`, `Exento`) y alerta si se activan IVA e INC simultáneamente; `CheckoutModal`, `InvoicesView`, `OrderPanelModal` y `receiptPdf.ts` muestran el desglose y distinguen comprobantes internos de facturación electrónica DIAN, además de señalizar operaciones locales como `"Pendiente de sincronización"`.
7. **Protección de concurrencia en UI**
   - `CheckoutModal.tsx`, `OrderPanelModal.tsx`, `CashRegisterView.tsx`, `FloorPlanView.tsx`, `OrdersView.tsx`, `InvoicesView.tsx` y `ConflictModal.tsx` incorporan bloqueos contra doble pulsación, indicadores de sincronización pendiente y manejo seguro de errores.

## Verificación Fase 2

| Verificación | Resultado | Evidencia |
| --- | --- | --- |
| Numeración distribuida offline (2 dispositivos sin colisiones), fusión concurrente meseros/cocina, inmutabilidad terminal, idempotencia de pagos/movimientos y caja, COP enteros e IVA/INC, aislamiento por tenant y sanitización backup | `6/6` pruebas PASS | `tests/phase2.test.ts` |
| Regresión de seguridad backend, crypto, RBAC y backup sanitizer Fase 1 | `8/8` pruebas PASS (`14/14` total en `npm test`) | `tests/security.test.ts` |
| Reglas de Firestore (`@firebase/eslint-plugin-security-rules`) + TypeScript (`tsc --noEmit`) + Compilación Vite + PWA | `0` errores | `npx eslint firestore.rules`, `npx tsc --noEmit`, `npm run build` |
| Suite automatizada `firestore.rules.test.ts` (incluye prueba `FASE-2` para `salesByMethod`/`appliedPaymentIds` y `ivaTax`/`incTax`) | `11/11` `SKIP` en este entorno (sin Java Runtime para Emulator Suite) | `npm run test:rules` (requiere `firebase emulators:exec --only firestore "npm run test:rules"`) |

---

# Phase 3 Firebase Cost, PWA & Performance Optimization Summary

Fase 3 completada sobre **Comandero** preservando la autenticación obligatoria en Firebase Auth, el diseño visual existente, el gestor visual de mesas y todas las garantías de seguridad (Fase 1) y concurrencia/atomicidad offline-first (Fase 2).

## Optimizaciones Implementadas

1. **Separación Firebase Auth vs Cloud Firestore y Caché Persistente**
   - `src/services/firebaseClient.ts`: eliminadas lecturas redundantes de arranque (`testConnection` / `getDocFromServer`); habilitado `persistentLocalCache({ tabManager: persistentMultipleTabManager() })` con fallback seguro.
   - `src/context/ComanderoContext.tsx` & `src/services/syncEngine.ts`: usuarios autenticados sin restaurante vinculado (`hasCloudRestaurantRecord == false`) o con pausa manual de nube (`toggleCloudSyncPause`, `cloudSyncPausedMetaKey`) operan 100% en IndexedDB con **0 lecturas y 0 escrituras operativas** en Firestore. Se añadió `checkCloudLinkNow` para comprobar vínculo manualmente bajo demanda.
2. **Suscripciones por rol, `docChanges()` y omisión por versión**
   - `src/utils/syncPolicy.ts` (`getRoleSubscriptionPlan`): `cocina` suscribe únicamente a `orders` en `['pending', 'preparing', 'ready']` (sin escuchar `restaurant`, `tables`, `products` ni `cashSessions`); `mesero` no suscribe a `cashSessions`; `admin` y `cajero` mantienen sincronización operativa completa.
   - `src/services/syncEngine.ts` procesa `snap.docChanges()` y omite documentos sin cambios mediante `isSameEntityVersion`, emitiendo deltas quirúrgicos (`applyLocalDelta`) hacia React sin recargar toda la base IndexedDB por cada evento.
3. **Debounce de borradores, coalescing de outbox, reducción de pre-lecturas e índices**
   - `updateOrderDraft` agrupa cambios con `draftDebounceMs = 1500 ms` y cancela/consolida antes de operaciones críticas; `indexedDb.ts` fusiona operaciones pendientes (`canCoalesceOutboxOp`, `mergeCoalescedOutboxOp`).
   - Reducción de pre-lecturas `getDoc` en actualizaciones seguras (`restaurant`, `product`, `table` de plano sin conflicto con `baseVersion >= 1`), lock de cola `outboxProcessingPromise`, clasificación de errores permanentes (`classifySyncError`), límite `maxOutboxRetries = 8`, `assertNoHeavyBlobPayload` (rechaza Base64/PDF/`logoDataUrl`/`localImageDataUrl`), paginación con cursor `startAfter` en `ReportsView`, y `firestore.indexes.json` con exenciones de campos pesados.
4. **Telemetría local de sesión (0 escrituras en Firestore)**
   - `src/services/firebaseMetrics.ts` y `src/components/settings/CloudSyncSection.tsx` exponen métricas reales de sesión (consultas, docs recibidos/omitidos, escrituras, pre-lecturas evitadas, ops agrupadas, reintentos, errores permanentes, duración promedio y listeners activos por rol).
5. **PWA, lazy loading, limpieza de assets y refactor modular**
   - `vite.config.ts` & `src/services/pwaUpdater.ts` & `Layout.tsx`: PWA con `registerType: 'prompt'`, banner de actualización no intrusivo que respeta operaciones activas (`hasActiveOperation`), exclusión `/api/` con `NetworkOnly` y `manualChunks` (`vendor-firebase-auth`, `vendor-firebase-firestore`, `vendor-firebase-core`, `vendor-pdf`, `vendor-react`, `vendor-icons`, `vendor-idb`).
   - Carga perezosa (`React.lazy`) en `App.tsx`, importación dinámica de `receiptPdf` en `CheckoutModal.tsx` e `InvoicesView.tsx`, migración de `/public/assets/nequi-qr.jpg` con limpieza de `/public/assets/aistudio/`, eliminación de paquetes sin uso (`@google/genai`, `motion`, `autoprefixer`) y separación modular de `SettingsView`, `OrderPanelModal` y `FloorPlanView` (con `TableCanvasNode` memoizado).

## Verificación Fase 3

| Verificación | Resultado | Evidencia |
| :--- | --- | --- |
| TypeScript (`npx tsc --noEmit`) | `0` errores | Ejecutado tras últimos cambios |
| Suite de pruebas completa (`npm test`: `security.test.ts`, `phase2.test.ts`, `phase3.test.ts`) | `21/21` pruebas PASS | `8` Fase 1 + `6` Fase 2 + `7` Fase 3 |
| Reglas de Firestore (`npx eslint firestore.rules`) | `0` errores | Ejecutado tras últimos cambios |
| Compilación producción + PWA (`npm run build`) | Exitosa (`1.47s`, `42` entradas precache PWA) | `index` `146.42 kB` (`38.11 kB` gzip), `vendor-pdf` `400.22 kB` bajo demanda, `vendor-firebase-auth` `110.11 kB`, `vendor-firebase-firestore` `505.98 kB` |
| Pruebas de emulador (`npm run test:rules`) | `11/11` `SKIP` en este entorno (sin Java Runtime para Firestore Emulator Suite) | `firestore.rules.test.ts` |


