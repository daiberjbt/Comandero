# Estado técnico de Comandero
Actualizado: 2026-12-10.
## Producción
- Render: https://comandero-7r25.onrender.com
- Último despliegue verificado live: dep-dcddvul6e07s73f94qq0; main ec2076259487f970a95e0c6381290dddea9becfa (PR #6 fusionada; mismo árbol que 5dddb503 aprobado). Compras y proveedores publicado; pendiente validación funcional con restaurante real.
- Sistema principal offline-first, administración de equipo/delegado, sincronización Pro, menú QR, pedidos del cliente, llamada al mesero: implementados. Usuario confirmó funcionamiento QR.
- No repetir desarrollo de esas funciones. Pulido visual del QR pospuesto.
## Desarrollo activo
- Rama feature/pro-purchase-ledger, PR #5 (borrador). Primera lógica y pruebas aprobadas; interfaz y backend inicial aprobaron Comandero QA y container QA (7483bf8).
- Compras: validación, proveedores, pagos parciales, idempotencia, control de saldo, persistencia REST privada con precondiciones Firestore; administrador autorizado y sesión vigente. Propietario puede consultar/exportar en vencimiento, sin editar.
- Almacenamiento mensual v2: manifiesto privado por restaurante y documentos por mes de compra; abonos en el mes de la compra, migración atómica del formato inicial, escrituras únicamente de meses modificados. Límites defensivos: 240 meses con registros, 1000 compras/mes, 750 KB/mes, 200 proveedores. Consulta mensual optimizada: manifiesto con deuda total actualizada atómicamente, lectura del mes seleccionado y comprobación de versión (3 lecturas de documentos de compras, sin contar autorización); descarga completa explícita. Altas de proveedores y compras/abonos con identificadores nuevos vinculados al mes de compra usan lecturas acotadas, sin índice adicional ni escrituras extra; registros antiguos y restauraciones mantienen validación global. Manifiesto verifica consistencia antes de activar ruta rápida. Respaldo mensual añadido, restauración de archivos de hasta 900 KB. No confundir compras con costo de ventas ni duplicar caja.
- Interfaz inicial implementada en Reportes > Compras y proveedores (carga diferida, admin), filtros por mes, altas y abonos, descarga JSON independiente, actualización manual, reintento con ID estable persistido en IndexedDB por cuenta/restaurante antes de enviar, recuperación al reabrir (QA y container QA aprobados en bf1ee5c; prueba navegador pendiente). Prueba REST emulator de concurrencia, duplicados, aislamiento y vencimiento aprobada junto con QA y container QA en c8d6063. Base de restauración no destructiva implementada: validación de identidad del restaurante, reconstrucción de abonos, rechazo de duplicados y conflictos, sin sobrescribir datos. QA y container QA de la base de restauración aprobados en f14c5d9. Restauración conectada al servidor y a interfaz, solo propietario Pro, commit atómico, límite específico 1 MB de solicitud y 900 KB de archivo. QA y contenedor aprobados en 9027923. Partición mensual, migración y respaldo mensual aprobaron QA y contenedor en 2c12104. Consulta mensual y conteo de lecturas aprobados en 3132493. Alta de proveedores optimizada para no cargar meses históricos cuando se consulta un mes; QA y contenedor aprobados en e2f4801. Optimización de compras/abonos con identificadores de mes implementada; nuevas pruebas pendientes. Pendiente: pruebas de autorización de rutas y recuperación local real, auditoría de límites y concurrencia. No publicar antes de completar. No fusionar hasta completar.
## Hoja de ruta aprobada
1. Compras y proveedores.
2. Gastos y rentabilidad.
3. Promociones y combos.
4. Reportes avanzados.
5. Asistente inteligente con análisis local inicialmente, sin APIs pagadas.
6. Mejoras operativas, facilidad de uso e integridad de datos.
## Restricciones
Funciones avanzadas Pro vigente, preservar diseño y offline principal, minimización Firebase, historial sin eliminación al vencimiento. No fidelización, reservas ni domicilios. QA antes de main y Render. No costos adicionales sin autorización.

## Auditoría de publicación
- eb24803: QA en ejecución al revisar. Nuevo cambio: validación de operación/restauración antes de construir repositorio, eliminación condicional de operación local para no borrar una operación nueva de otra pestaña, pruebas de denegación directa Firestore para todos los roles y rutas sin autenticación/sesión. Pendiente: QA del nuevo commit, pruebas de sesión válida por rol/propietario, recuperación en navegador. Producción intacta.

- b91e155: QA y container QA aprobados (48597902249, 48597902247). Prueba HTTP nueva con sesiones activas, dueño/delegado/mesero/admin no delegado, otra cuenta, revocación, dispositivo/generación incorrectos, restauración y vencimiento; ejecución pendiente. Render sigue en main plan free sin autoDeploy. Pendiente prueba navegador y publicación.

- 250aa80: QA falló TS2352 por fixture de UserSession sin issuedAtMs; contenedor aprobado. Corregido fixture con fecha de emisión realista. Extraído diario IndexedDB a módulo compartido y añadida prueba Chrome aislada (reapertura, aislamiento por restaurante, reserva simultánea, confirmación tardía). QA pendiente; prueba no equivale a E2E de interfaz completa. Sin cambios en producción.

- 1cda07b: quality y firestore-rules aprobados, contenedor aprobado; purchase-browser falló sin resultado (DOM permaneció RUNNING, no excepción registrada), probable carrera de tiempo virtual frente a I/O IndexedDB. Sustituida captura DOM por espera de resultado real vía Chrome DevTools Protocol local con límite 30 s, sin dependencias nuevas. QA pendiente; no fusionar si falla.

- 5dddb503: TODAS las validaciones aprobadas, QA 48600525181 (incluido navegador IndexedDB) y container 48600525206. GitHub falla al marcar PR #5 listo también desde app del propietario; rama release/pro-purchase-ledger creada con SHA idéntico, creación de nueva PR falló. No se fusionó ni desplegó. No modificar main directamente.
## Gastos y rentabilidad
- Rama feature/pro-expenses-ledger, PR #7 borrador, basada en 5dddb503 validado y publicado por PR #6. a63a85db aprobó QA 48603355767 y container 48603355917. Dominio puro de gastos por mes, categorías, alta idempotente y anulación conservando historial. Resultado operativo estimado excluye impuestos y propinas; exige costo de ventas ingresado y confirmación de historial; salidas de caja separadas para no duplicar. Sin nuevas lecturas ni dependencias en esta etapa. Pendiente repositorio privado Pro, autorización, interfaz, respaldo, pruebas. No presentar estimación como utilidad neta contable.

- Gastos: repositorio REST privado mensual _proExpenseLedger/{restaurant}/months/{month}, 1 lectura por consulta y 2 lecturas + commit por alta normal (sin autorización), CAS con versión de facturación Pro, límites 1000 registros/750 KB por mes, anulación solo propietario conservando registro, sin tocar caja. Ruta HTTP autenticada y limitada, propietario puede consultar tras vencimiento. Pruebas emulator de concurrencia, repetición, vencimiento, aislamiento y conteo de solicitudes; prueba reglas de denegación directa. Pendiente ejecución QA, pruebas HTTP de roles, interfaz y respaldos. No desplegar gastos aún.
