# Arquitectura de Consumo y Optimización de Firestore — Comandero

Comandero adopta un enfoque **local-first**: **IndexedDB** es la base de datos operativa principal de toda la interfaz y **Cloud Firestore** actúa únicamente como canal de sincronización selectiva y respaldo entre dispositivos.

## 1. Operaciones que generan lecturas y escrituras

### Al iniciar sesión / abrir la aplicación (modo nube vinculado)
- **Lecturas iniciales**:
  - `1` lectura del documento del restaurante (`/restaurants/{id}`).
  - `N` lecturas de mesas configuradas (`/restaurants/{id}/tables`, típico: 10–30).
  - `M` lecturas del catálogo activo (`/restaurants/{id}/products`, típico: 20–80).
  - `K` lecturas **únicamente de pedidos activos** (`status in ['open', 'pending', 'preparing', 'ready', 'delivered']`). **No se descarga el historial de ventas cerradas al arrancar.**
  - `0–1` lectura del turno de caja abierto (`status == 'open'`).

### Durante la operación diaria
- **Cambiar de pantalla, abrir una mesa o consultar indicadores del panel**: **0 lecturas / 0 escrituras** en Firestore (todo se lee desde IndexedDB).
- **Editar el plano de mesas**: **0 escrituras durante el arrastre, rotación o redimensionado**. Solo se escriben los nodos modificados cuando el administrador presiona **Guardar distribución**.
- **Tomar pedidos, enviar tanda a cocina, cambiar estado en cocina o cobrar**: `1` escritura por actualización agrupada en la cola `outbox`, con fusión por `itemId` e idempotencia por `paymentId`.
- **Consultar reportes históricos**: **0 lecturas** por defecto (se calculan localmente). Si el usuario presiona *Sincronizar histórico*, consulta por rango de fechas paginado (`limit(50)`).
- **Imágenes y comprobantes PDF**: **0 bytes en Firestore / Firebase Storage**. Logotipos y fotos se comprimen localmente en IndexedDB; los comprobantes `58mm`, `80mm` y `Carta` se generan en el navegador.

## 2. Estimación orientativa de consumo diario

> Nota: Las cuotas gratuitas de Firebase (plan Spark) pueden variar según las condiciones vigentes de Google Cloud/Firebase y no garantizan cobertura ilimitada para restaurantes de altísimo volumen.

| Escenario | Pedidos/día | Dispositivos | Lecturas estimadas/día | Escrituras estimadas/día |
| :--- | :---: | :---: | :---: | :---: |
| **Cafetería pequeña** | 25 | 2 | ~250 – 500 | ~120 – 200 |
| **Restaurante mediano** | 70 | 4 | ~800 – 1.800 | ~350 – 650 |
| **Bar / Gastrobar alto tráfico** | 200 | 6 | ~3.000 – 6.500 | ~1.000 – 1.800 |
