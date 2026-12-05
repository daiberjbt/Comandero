# Comandero

PWA de gestión de restaurantes. React, TypeScript, Vite, IndexedDB, Firebase Auth y Firestore. El inicio de sesión y el plano interactivo de mesas se conservan.

## Desarrollo y producción

Requisitos: Node 22.13+ (preferiblemente última revisión de Node 22), Bun y Java 21 para el emulador.
```sh
bun install --frozen-lockfile
bun run dev
bun run lint
bun run lint:rules
bun run test
bun run build
bun run start
```
El servidor de producción requiere dist, PORT (por defecto 3000), LICENSE_SIGNING_PRIVATE_KEY persistente y PAYMENT_ENTITLEMENT_SECRET para el flujo heredado. Consulte .env.example. Nunca publicar claves privadas o .data. El alojamiento estático por sí solo no ejecuta Express. Configurar dominios autorizados de Firebase Auth, base nombrada, reglas e índices en el proyecto correcto. No desplegar reglas sin pruebas.

## Pruebas aisladas
```sh
npx --yes firebase-tools emulators:exec --only firestore --project demo-comandero-qa --config firebase.qa.json "bun run test:rules"
```
No utiliza la base de clientes. Ejecutar CI antes de desplegar. La ausencia de emulador omite pruebas; no equivale a aprobación.

## Bloqueo de lanzamiento
La revisión del código en main encontró que server/licensingStore.ts sigue persistiendo en .data/licensing-store.json, con bloqueo en memoria; no es seguro para producción multi-instancia ni disco efímero. No vender licencias hasta migrar a un almacenamiento transaccional compartido y verificar migración, revocación y canje concurrente. No confundir los informes de AI Studio con el código publicado en GitHub. Usar una cuenta de servicio dedicada, sin credenciales en frontend. No conceder permisos al entorno de pruebas sobre datos reales.

## Validación manual antes del lanzamiento
- Registro, verificación, Google, recuperación, cierre de sesión y reapertura offline con sesión previamente validada.
- Plano de mesas en celular/tablet/escritorio: arrastre, rotación, zoom, zonas, guardar y recargar.
- Carta, variantes, pedidos directos y por mesa, cocina, transferencias, división, pagos, caja, comprobantes 58/80/carta, reportes, respaldo.
- Cinco dispositivos con roles distintos, edición y cobro concurrentes, pérdida de conexión, reconexión, revocación y vencimiento; sin duplicados ni pérdida de operaciones.
- Instalar PWA, recargar offline, actualizar sin interrumpir operaciones; probar Android/iOS y escritorio.
- Medir lecturas/escrituras y latencia con cuentas de prueba, no datos de clientes.
- Confirmar acceso administrativo y rechazo de cuentas no autorizadas.
- Comprobantes internos: no equivalen a factura electrónica DIAN.

## Persistencia temporal reforzada
LICENSING_DATA_DIR permite montar un volumen persistente dedicado en una única instancia. No habilita escalado horizontal. Los registros corruptos ahora fallan de forma cerrada en vez de sustituirse por un almacén vacío. Conservar copias cifradas de .data y las claves fuera del repositorio. No utilizar este modo para venta en entornos efímeros.

## Persistencia comercial Firestore (transición controlada)
Se añade LICENSING_BACKEND=firestore, inicialmente desactivado. Usa la identidad adjunta al servidor Google Cloud (metadata, sin clave JSON) y un documento privado _platformCommercial/state con precondición updateTime para operaciones atómicas; los conflictos se reintentan y nunca se vuelve silenciosamente al archivo local. Es una primera transición de capacidad limitada (600.000 bytes), no un almacén escalable de producción: antes de venta abierta se requiere particionar por restaurante/código/pago, verificar reglas de acceso y probar carga real. Las llamadas comerciales leen un documento; no hay cambios en pedidos offline. El servidor no debe usar la identidad de publicación de reglas.

Migración: detener todas las escrituras comerciales, respaldar los dos archivos y claves persistentes; definir LICENSING_DATA_DIR, FIREBASE_PROJECT_ID, FIREBASE_DATABASE_ID en un runtime autorizado, ejecutar bunx tsx scripts/import-commercial.ts primero sin --apply para revisar conteos, luego con --apply solo si el destino no existe. La importación no sobrescribe ni elimina archivos. Verificar lectura posterior y probar con datos de ensayo antes de activar LICENSING_BACKEND=firestore. No iniciar instancias locales y cloud escribiendo a la vez. No volver a local tras nuevas escrituras cloud sin una exportación y reconciliación. En cloud se deshabilitan códigos heredados reutilizables y migración por token antiguo sin registro; los beneficios verificados se importan desde archivos. No mover claves privadas a Firestore.

## Almacén comercial V2 (opt-in)
LICENSING_BACKEND=firestore-v2 utiliza _platformCommercialV2/config y subcolecciones de restaurantes, códigos, índices hash, links, legacy, pagos y auditoría. Las operaciones ordinarias leen únicamente configuración y registros pertinentes, usan transacciones Firestore y escriben solo diferencias. Los dispositivos siguen agrupados por restaurante para hacer cumplir la cuota. El panel general todavía consulta las colecciones completas; antes de venta abierta se requiere paginación real y retención de auditoría/links. No activar en producción hasta validar con emulador y runtime real. La importación inicial desde archivos congelados usa scripts/import-commercial.ts --v2 (vista previa) y --v2 --apply (creación atómica, máximo 450 documentos y 8 MB por importación). No sobrescribe destino. Si se llegó a usar V1 en producción, exportar y reconciliar previamente; nunca usar archivos obsoletos. No habilitar dos backends escritores a la vez. El acceso cliente a esta ruta queda bloqueado por la regla general deny-all; la identidad IAM del servidor sigue siendo un requisito separado.

### Optimización V2
La consola V2 consulta páginas acotadas de una colección por pestaña (orden por ID estable; filtro local de la página y sin totales globales). Los modos anteriores conservan su interfaz de búsqueda global. La auditoría se muestra asociada a la navegación de pagos; requiere paginación independiente en una mejora posterior. El endpoint POST /api/platform-admin/maintenance/expired-links con confirm ELIMINAR_VENCIDOS permite al administrador eliminar hasta 50 vínculos con más de 24h de vencimiento en una transacción, sin tocar pagos, licencias ni auditoría. No se programa ejecución automática. Los links V2 nuevos/importados incluyen expiresAtMs indexable; registros anteriores sin ese campo requieren backfill. La configuración pública se reutiliza durante 5 minutos y se deduplican solicitudes concurrentes; las validaciones de licencia y revocación no se cachean. No activar V2 sin pruebas reales.

## Identidad del servidor y prueba de integración
scripts/setup-runtime-identity.sh prepara una identidad dedicada y un rol de datos personalizado condicionado a la base nombrada de Comandero. IAM opera a nivel de base, no de colección: la identidad puede acceder a otros documentos de esa base; el aislamiento comercial depende del backend y la identidad no se comparte con AI Studio ni GitHub. No otorga permisos para desplegar reglas ni habilita facturación. Ejecutar solo como propietario tras revisar el script. La identidad debe adjuntarse a un runtime Google Cloud controlado por el propietario; todavía no se elige ni crea un servicio de hosting. Si se usa otra plataforma, se requiere otro mecanismo de credenciales temporales. No crear claves JSON. QA ejecuta una prueba REST V2 contra un emulador local aislado, que incluye canje concurrente, pago único, importación no destructiva, paginación y limpieza. Esta prueba no demuestra permisos IAM de producción.

## Preparación de alojamiento
Ver docs/HOSTING.md. El contenedor y su QA no crean recursos de nube; Cloud Run exige V2 para impedir escritura comercial efímera. No activar facturación sin aprobación.
