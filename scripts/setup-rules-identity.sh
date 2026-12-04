#!/usr/bin/env bash
set -euo pipefail
PROJECT=gen-lang-client-0199498723
NUMBER=659713266150
POOL=comandero-github
SA=comandero-rules-deploy
EMAIL="$SA@$PROJECT.iam.gserviceaccount.com"
# Never create a service account key or enable billing.
ACTUAL=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
[[ "$ACTUAL" == "$NUMBER" ]] || { echo "Proyecto inesperado"; exit 1; }
gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com firebaserules.googleapis.com --project="$PROJECT"
gcloud iam service-accounts describe "$EMAIL" --project="$PROJECT" >/dev/null 2>&1 || gcloud iam service-accounts create "$SA" --display-name="Comandero GitHub rules deployment" --project="$PROJECT"
ROLE=comanderoRulesPublisher
PERMS=firebaserules.releases.get,firebaserules.releases.update,firebaserules.rulesets.create,firebaserules.rulesets.get
gcloud iam roles describe "$ROLE" --project="$PROJECT" >/dev/null 2>&1 || gcloud iam roles create "$ROLE" --project="$PROJECT" --title="Comandero rules publisher" --permissions="$PERMS" --stage=GA
gcloud iam workload-identity-pools describe "$POOL" --project="$PROJECT" --location=global >/dev/null 2>&1 || gcloud iam workload-identity-pools create "$POOL" --project="$PROJECT" --location=global --display-name="Comandero GitHub"
CONDITION="assertion.repository_id == '1480912404' && assertion.repository_owner_id == '66338402' && assertion.ref == 'refs/heads/main' && assertion.workflow_ref == 'daiberjbt/Comandero/.github/workflows/deploy-rules.yml@refs/heads/main' && assertion.event_name == 'workflow_dispatch'"
gcloud iam workload-identity-pools providers describe github --workload-identity-pool="$POOL" --location=global --project="$PROJECT" >/dev/null 2>&1 || gcloud iam workload-identity-pools providers create-oidc github --project="$PROJECT" --location=global --workload-identity-pool="$POOL" --issuer-uri=https://token.actions.githubusercontent.com --attribute-mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id" --attribute-condition="$CONDITION"
# Verify existing provider before granting permissions (do not silently reuse a wider condition).
ACTUAL_CONDITION=$(gcloud iam workload-identity-pools providers describe github --project="$PROJECT" --location=global --workload-identity-pool="$POOL" --format='value(attributeCondition)')
[[ "$ACTUAL_CONDITION" == "$CONDITION" ]] || { echo "Condición existente diferente; revisar manualmente"; exit 1; }
gcloud iam service-accounts add-iam-policy-binding "$EMAIL" --project="$PROJECT" --role=roles/iam.workloadIdentityUser --member="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository_id/1480912404"
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$EMAIL" --role="projects/$PROJECT/roles/$ROLE" --condition=None
echo "Configuración terminada. Ejecuta el flujo Publicar reglas Firestore con VERIFICAR."
