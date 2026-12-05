#!/usr/bin/env bash
set -euo pipefail
PROJECT=gen-lang-client-0199498723
NUMBER=659713266150
DATABASE=ai-studio-0c9bf12b-1f60-4f9e-aeb7-368942529fcb
SA=comandero-runtime
EMAIL="$SA@$PROJECT.iam.gserviceaccount.com"
ROLE=comanderoCommercialRuntime
PERMS=datastore.databases.get,datastore.entities.get,datastore.entities.list,datastore.entities.create,datastore.entities.update,datastore.entities.delete
[[ "$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')" == "$NUMBER" ]] || { echo "Proyecto incorrecto"; exit 1; }
# This is not a deployment and does not enable billing or generate private keys.
gcloud iam service-accounts describe "$EMAIL" --project="$PROJECT" >/dev/null 2>&1 || gcloud iam service-accounts create "$SA" --project="$PROJECT" --display-name="Comandero dedicated runtime"
gcloud iam roles describe "$ROLE" --project="$PROJECT" >/dev/null 2>&1 || gcloud iam roles create "$ROLE" --project="$PROJECT" --title="Comandero commercial runtime" --permissions="$PERMS" --stage=GA
ACTUAL=$(gcloud iam roles describe "$ROLE" --project="$PROJECT" --format=json | jq -r '.includedPermissions | sort | join(",")')
EXPECTED=$(printf '%s' "$PERMS" | tr ',' '\n' | sort | paste -sd, -)
[[ "$ACTUAL" == "$EXPECTED" ]] || { echo "Rol existente diferente; revisar manualmente"; exit 1; }
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$EMAIL" --role="projects/$PROJECT/roles/$ROLE" --condition="expression=resource.name == 'projects/$PROJECT/databases/$DATABASE',title=ComanderoRuntimeOnlyDatabase,description=Only the named Comandero database"
echo "Identidad preparada: $EMAIL"
echo "No se ha adjuntado a ningún servidor. No se han modificado documentos."
