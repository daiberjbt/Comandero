# Estado técnico de Comandero
Actualizado: 2026-12-10.
## Producción
- Render: https://comandero-7r25.onrender.com
- Último despliegue verificado live: dep-dcdbvh2vcj2c73ajqi5g; main 2648807559f6c7b5365ff355c85f2dbde6552973.
- Sistema principal offline-first, administración de equipo/delegado, sincronización Pro, menú QR, pedidos del cliente, llamada al mesero: implementados. Usuario confirmó funcionamiento QR.
- No repetir desarrollo de esas funciones. Pulido visual del QR pospuesto.
## Desarrollo activo
- Rama feature/pro-purchase-ledger, PR #5 (borrador). Primera lógica y pruebas aprobadas; interfaz y backend inicial aprobaron Comandero QA y container QA (7483bf8).
- Compras: validación, proveedores, pagos parciales, idempotencia, control de saldo, persistencia REST privada con precondiciones Firestore; administrador autorizado y sesión vigente. Propietario puede consultar/exportar en vencimiento, sin editar.
- Almacenamiento mensual v2: manifiesto privado por restaurante y documentos por mes de compra; abonos en el mes de la compra, migración atómica del formato inicial, escrituras únicamente de meses modificados. Límites defensivos: 240 meses con registros, 1000 compras/mes, 750 KB/mes, 200 proveedores. Consulta mensual optimizada: manifiesto con deuda total actualizada atómicamente, lectura del mes seleccionado y comprobación de versión (3 lecturas de documentos de compras, sin contar autorización); descarga completa explícita. Mutaciones y restauraciones todavía leen todo el historial; optimizar después sin perder idempotencia global. Respaldo mensual añadido, restauración de archivos de hasta 900 KB. No confundir compras con costo de ventas ni duplicar caja.
- Interfaz inicial implementada en Reportes > Compras y proveedores (carga diferida, admin), filtros por mes, altas y abonos, descarga JSON independiente, actualización manual, reintento con ID estable persistido en IndexedDB por cuenta/restaurante antes de enviar, recuperación al reabrir (QA y container QA aprobados en bf1ee5c; prueba navegador pendiente). Prueba REST emulator de concurrencia, duplicados, aislamiento y vencimiento aprobada junto con QA y container QA en c8d6063. Base de restauración no destructiva implementada: validación de identidad del restaurante, reconstrucción de abonos, rechazo de duplicados y conflictos, sin sobrescribir datos. QA y container QA de la base de restauración aprobados en f14c5d9. Restauración conectada al servidor y a interfaz, solo propietario Pro, commit atómico, límite específico 1 MB de solicitud y 900 KB de archivo. QA y contenedor aprobados en 9027923. Partición mensual, migración y respaldo mensual aprobaron QA y contenedor en 2c12104. Consulta mensual y conteo de lecturas aprobados en 3132493. Alta de proveedores optimizada para no cargar meses históricos cuando se consulta un mes; nueva prueba pendiente. Para compras/abonos queda pendiente índice de identificadores globales y escritura acotada; no sacrificar idempotencia ni integridad por reducir lecturas. Pendiente: optimización de mutaciones, pruebas de autorización de rutas y recuperación local real. No publicar antes de completar. No fusionar hasta completar.
## Hoja de ruta aprobada
1. Compras y proveedores.
2. Gastos y rentabilidad.
3. Promociones y combos.
4. Reportes avanzados.
5. Asistente inteligente con análisis local inicialmente, sin APIs pagadas.
6. Mejoras operativas, facilidad de uso e integridad de datos.
## Restricciones
Funciones avanzadas Pro vigente, preservar diseño y offline principal, minimización Firebase, historial sin eliminación al vencimiento. No fidelización, reservas ni domicilios. QA antes de main y Render. No costos adicionales sin autorización.
