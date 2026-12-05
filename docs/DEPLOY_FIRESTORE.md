# Despliegue manual de reglas Firestore

El flujo .github/workflows/deploy-rules.yml se ejecuta únicamente por solicitud manual en main. Primero ejecuta las pruebas con emulador, luego verifica la identidad federada y descarga las reglas vigentes de la base nombrada como respaldo. Solo publica si se escribe PUBLICAR. No modifica índices, documentos, facturación ni otras bases. Utiliza la API Firebase Rules y no claves JSON.

## Autorización inicial (propietario del proyecto)

Revisar scripts/setup-rules-identity.sh antes de ejecutarlo en Google Cloud Shell. Ejecutar con bash desde una copia del repositorio. El script habilita APIs de IAM/STS/Rules y crea una cuenta de servicio exclusiva, un rol personalizado y un proveedor OIDC restringido al ID numérico del repositorio, propietario, rama main y workflow manual. No activa facturación. Si el proyecto restringe estas operaciones, detenerse; no ampliar permisos a Editor/Owner.

El rol personalizado de publicación tiene alcance de proyecto (las reglas pueden cambiar el acceso de aplicaciones); el workflow fija la base concreta. Restringir el acceso de escritura a main y revisar cambios al workflow. No usar esta cuenta como identidad del backend de licencias.

## Ejecución

En GitHub Actions → Publicar reglas Firestore → Run workflow, elegir main y VERIFICAR. Si pasa, revisar el respaldo descargable, confirmar que corresponde a Comandero y ejecutar nuevamente con PUBLICAR. El flujo verifica la versión activa tras publicar. Para restaurar, recuperar las reglas del artefacto anterior y revisarlas antes de publicar mediante el mismo flujo.

La persistencia comercial transaccional y la identidad del servidor son tareas separadas. No se han migrado datos ni publicado reglas al crear estos archivos.

Destino vigente: comandero-ce9eb (558376867851), base (default). La release REST de la base predeterminada es cloud.firestore, sin sufijo. Ejecutar nuevamente setup-rules-identity.sh y setup-runtime-identity.sh solo en el nuevo proyecto; no reutilizar claves anteriores. Verificar antes de publicar. Los índices no se publican con este workflow.
