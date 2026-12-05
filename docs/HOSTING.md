# Alojamiento de producción: propuesta Cloud Run

No se ha habilitado facturación, creado servicio, desplegado imagen ni importado datos. Cloud Run requiere facturación activa aunque disponga de cuota gratuita. Los costos de compilación, registro de imágenes, secretos, tráfico y Firestore pueden ser adicionales. Consultar precios antes de autorizar. Render gratuito no proporciona el metadata server de Google; no usar el backend actual allí sin un mecanismo de identidad compatible.

## Preparación
Dockerfile y workflow container-qa.yml construyen y prueban el servidor en un contenedor aislado, con claves desechables. /healthz verifica solo proceso HTTP, no IAM ni Firestore. En Cloud Run el servidor rechaza modo local/V1 para evitar perder datos en disco efímero.

## Bloqueos antes de desplegar
1. Confirmar facturación y región de la base nombrada. No crear recursos sin aprobación.
2. Confirmar dónde están los dos archivos comerciales y la clave de firma original. Respaldar y detener escritores anteriores. No incluir archivos privados en la imagen ni GitHub.
3. Verificar acceso IAM de comandero-runtime a la base real con prueba de lectura y posteriormente prueba de escritura aislada autorizada. No dar permisos nuevos a la identidad de GitHub.
4. Ejecutar importación V2 desde runtime autorizado con archivos reales congelados; si instalación nueva, inicializar explícitamente tras verificar ausencia de datos. No activar V2 ni aceptar pagos hasta confirmar importación.
5. Guardar la clave ECDSA original y secreto HMAC en Secret Manager o mecanismo seguro del runtime, sin imprimirlos ni rotarlos sin plan. Autorizar acceso solo a secretos concretos.
6. Desplegar imagen con identidad dedicada, puerto 8080, facturación por solicitud, mínimo 0 instancias y máximo inicialmente 1; revisar presupuesto/alertas (no son límite duro) y cuotas. No usar claves JSON. Autorizar dominio de Firebase Auth y comprobar PWA, usuarios, revocación, sincronización y consumo. Habilitar tráfico público solo para la aplicación con autenticación interna.
7. Automatizar despliegue GitHub mediante otra identidad dedicada, después de elegir el proyecto/registro y autorizar permisos específicos. La identidad actual de publicación de reglas no se amplía.

La prueba de contenedor utiliza datos locales desechables, no certifica operación real de Firestore. Mantener la versión actual como respaldo y no mezclar escritores locales/cloud.

## Render Free (alternativa seleccionada)
Modo COMMERCIAL_AUTH_MODE=service-account, credencial JSON dedicada en COMMERCIAL_SERVICE_ACCOUNT_JSON (secreto privado del servidor, no compartir en chat ni repositorio). El proveedor valida proyecto, base, correo, endpoint y clave RSA; solicita tokens OAuth de corta duración con alcance datastore y cachea en memoria. No se amplían permisos IAM. No crear clave si la política de organización lo prohíbe; no deshabilitar esa política. Render requiere LICENSING_BACKEND=firestore-v2, inicialización verificada y clave de firma persistente original. No activar hasta verificar cuota gratuita de la base nombrada, horas disponibles del workspace y restauración de datos. Render free suspende por inactividad y disco efímero. No usar keep-alives artificiales. La prueba de autenticación es simulada, no demuestra acceso real.

## Proyecto Spark independiente (nuevo destino)
Cliente y backend: comandero-ce9eb, número 558376867851, base (default). Las credenciales del proyecto anterior no sirven en el nuevo. No borrar ni modificar la base anterior. Antes de desplegar: confirmar freeTier, reglas publicadas, índices necesarios, cuenta dedicada, usuarios y datos previos a migrar, UID de administrador y clave de firma original. El login Google ya utiliza popup; autorizar dominio real Render en Firebase Authentication. No asumir que los UIDs coinciden entre proyectos. No copiar usuarios por correo ni asignar roles automáticamente. No activar sincronización de datos anteriores sin inventario y migración explícita. No se ha desplegado Render.
