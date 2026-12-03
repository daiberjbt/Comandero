# Arquitectura de Consumo, Caché y Optimización de Firestore — Comandero

Comandero opera bajo una arquitectura **local-first**: **IndexedDB** es la base operativa principal para toda la interfaz y **Cloud Firestore** funciona únicamente como motor de sincronización selectiva entre dispositivos autorizados.

---

## 1. Separación entre Firebase Auth y Cloud Firestore

1. **Autenticación obligatoria independiente:** Firebase Auth autentica al usuario y verifica su correo sin disparar lecturas ni escrituras operativas innecesarias en Firestore.
2. **Operación local sin sincronización activa:**
   - Si el usuario aún no ha creado o vinculado un restaurante (`hasCloudRestaurantRecord == false`), o si activa **"Pausar nube"** desde *Ajustes y nube* (`cloudSyncPaused`), Comandero opera 100% sobre IndexedDB con **0 lecturas y 0 escrituras operativas** en Firestore.
   - Se eliminaron comprobaciones redundantes al arranque (`testConnection()` / `getDocFromServer`), y se guarda el marcador local `cloudKnownUnlinked::<uid>` para evitar repetir lookups innecesarios en sesiones locales.
3. **Respaldo de archivos locales:** Las imágenes de productos/logotipos (`logoDataUrl`, `localImageDataUrl`) y la generación de PDFs (`58mm`, `80mm`, `Carta`) ocurren exclusivamente en el navegador. `assertNoHeavyBlobPayload` bloquea el envío a Firestore de payloads Base64 (`data:`), cabeceras PDF (`JVBERi0`) o cadenas mayores a 12.000 caracteres.

---

## 2. Suscripciones centralizadas por rol y `docChanges()`

En lugar de suscribir todos los dispositivos a todas las colecciones, `getRoleSubscriptionPlan(role)` activa únicamente los listeners autorizados por rol:

| Rol | Listeners activos | Exclusiones clave de lectura |
| :--- | :--- | :--- |
| **`admin` / `cajero`** | `members`, `devices`, `restaurant`, `tables`, `products`, `orders:active`, `cashSessions:open` | No descarga historial pagado/cancelado ni turnos cerrados al iniciar. |
| **`mesero`** | `members`, `devices`, `restaurant`, `tables`, `products`, `orders:active` | **No suscribe** a `cashSessions` ni movimientos de caja. |
| **`cocina`** | `members`, `devices`, `orders:kitchen` (`['pending','preparing','ready']`) | **No suscribe** a `restaurant`, `tables`, `products` ni `cashSessions` (actualiza `table.status` dentro de la transacción de cocina). |

- **Procesamiento incremental (`docChanges()` + control de versión):** cada snapshot procesa únicamente documentos agregados, modificados o removidos y compara `(version, updatedAtMs, status)` (`isSameEntityVersion`) para omitir documentos sin cambios reales y evitar escrituras redundantes en IndexedDB o re-renders completos de React (`applyLocalDelta`).
- **Caché persistente multi-pestaña:** `initializeFirestore` usa `persistentLocalCache({ tabManager: persistentMultipleTabManager() })` en navegador para reutilizar lecturas cacheadas localmente entre pestañas y recargas.

---

## 3. Reducción de escrituras, debounce, outbox e índices

- **Debounce de borradores y fusión (`coalescing`):** `updateOrderDraft` agrupa cambios rápidos (cantidades/notas en borrador) con `draftDebounceMs = 1500 ms` y fusiona operaciones pendientes sobre la misma entidad en IndexedDB (`canCoalesceOutboxOp` / `mergeCoalescedOutboxOp`), cancelando y consolidando inmediatamente antes de acciones críticas (`sendOrderToKitchen`, `recordOrderPayment`, `splitOrderByItems`, `cancelOrderItem`, `transferTableOrder`, `mergeTableOrders`).
- **Edición por lotes del plano de mesas:** arrastrar, rotar o redimensionar mesas modifica únicamente estado local (`draftTables`) hasta pulsar **Guardar**, momento en el que `saveFloorPlan` envía únicamente los elementos creados o modificados.
- **Reducción de pre-lecturas seguras:** actualizaciones de catálogo (`product`), configuración (`restaurant`) y nodos de plano sin conflicto (`table` con `baseVersion >= 1`) ejecutan `updateDoc` directo sin `getDoc` previo (con fallback a creación si no existe), manteniendo `runTransaction` completo en operaciones concurrentes críticas (apertura de mesa, cobro atómico, caja, cocina, traslado y unión).
- **Límite de reintentos y errores permanentes:** la cola `outbox` serializa ejecuciones con lock único (`outboxProcessingPromise`), clasifica errores (`classifySyncError`) y detiene reintentos tras `maxOutboxRetries = 8` marcando `failedPermanent` para reintento manual sin loops infinitos.
- **Consultas históricas paginadas (`startAfter`):** *Reportes* consulta históricos únicamente bajo demanda con tamaño de página (`historyPageSize = 50`) y botón **"Cargar más"** usando cursor `openedAtMs`.
- **Exención de índices (`firestore.indexes.json`):** índices compuestos para `(restaurantId, openedAtMs DESC)` y `(restaurantId, status)`, junto con `fieldOverrides` que desactivan indexación automática en arreglos y mapas grandes (`items`, `payments`, `movements`, `appliedPaymentIds`, `salesByMethod`, `variants`, `addons`, `zones`, `categories`, `paymentMethods`).

---

## 4. Estimación modelada vs. telemetría real de sesión

> **Importante:** Las cifras de la tabla siguiente son **estimaciones modeladas teóricas** según patrones típicos de operación (no corresponden a una medición universal en producción), mientras que la aplicación incluye un panel de **telemetría real local de sesión** en *Ajustes y nube → Métricas de sesión* (`src/services/firebaseMetrics.ts`) que mide con **0 escrituras en Firestore** las consultas ejecutadas, documentos omitidos, pre-lecturas evitadas, escrituras reales y operaciones agrupadas en el dispositivo actual.

| Escenario modelado | Pedidos/día | Dispositivos | Lecturas modeladas/día | Escrituras modeladas/día |
| :--- | :---: | :---: | :---: | :---: |
| **Cafetería pequeña** (1 caja + 1 mesero) | 25 | 2 | ~180 – 420 | ~90 – 170 |
| **Restaurante mediano** (1 caja + 2 meseros + 1 cocina) | 70 | 4 | ~500 – 1.250 | ~240 – 480 |
| **Local alto tráfico** (2 cajas + 3 meseros + 1 cocina) | 200 | 6 | ~1.800 – 4.200 | ~700 – 1.400 |

*(Los límites de cuota gratuita dependen de las condiciones vigentes de Firebase/Google Cloud y del volumen real de cambios concurrentes e historial paginado consultado).*
