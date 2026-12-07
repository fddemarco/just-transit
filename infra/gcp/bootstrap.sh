#!/usr/bin/env bash
# One-time setup so GitHub Actions can run Terraform for this project, with no keys or secrets anywhere.
# Run it in Google Cloud Shell (https://shell.cloud.google.com), which is already signed in as you:
#
#   git clone https://github.com/fddemarco/just-transit && just-transit/infra/gcp/bootstrap.sh <project-id>
#
# It creates (and is safe to re-run; existing pieces are left as they are):
#   - a versioned, private GCS bucket for the Terraform state;
#   - a "terraform-deployer" service account with only the roles the Terraform in this folder needs;
#   - a Workload Identity pool that trusts GitHub's OIDC tokens, but only from this repository's infra workflow;
# and prints the repository variables to add in GitHub. Re-run it after pulling a newer version: it only adds what is
# missing (for example a role the Terraform now needs).
set -euo pipefail

PROJECT_ID="${1:?usage: bootstrap.sh <project-id> [region]}"
REGION="${2:-us-east1}"
GITHUB_REPO="${GITHUB_REPO:-fddemarco/just-transit}"
GITHUB_OWNER_ID="${GITHUB_OWNER_ID:-77105949}" # numeric id of the repo owner: survives a rename of the account
WORKFLOW="${WORKFLOW:-.github/workflows/infra.yml}"
BUCKET="$PROJECT_ID-tfstate"
SA_NAME=terraform-deployer
SA="$SA_NAME@$PROJECT_ID.iam.gserviceaccount.com"
POOL=github
PROVIDER=github

gcloud config set project "$PROJECT_ID" >/dev/null
NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
BILLING="$(gcloud billing projects describe "$PROJECT_ID" --format='value(billingAccountName)')"
BILLING="${BILLING#billingAccounts/}"
[ -n "$BILLING" ] || { echo "Project $PROJECT_ID has no billing account linked. Link it in the console (Billing) first."; exit 1; }

echo "== APIs the deployer needs before Terraform can enable the rest"
gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com iam.googleapis.com \
  iamcredentials.googleapis.com sts.googleapis.com storage.googleapis.com billingbudgets.googleapis.com

echo "== State bucket gs://$BUCKET"
if ! gcloud storage buckets describe "gs://$BUCKET" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://$BUCKET" --location="$REGION" \
    --uniform-bucket-level-access --public-access-prevention
fi
gcloud storage buckets update "gs://$BUCKET" --versioning >/dev/null

echo "== Service account $SA"
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 ||
  gcloud iam service-accounts create "$SA_NAME" --display-name="Terraform deployer (GitHub Actions)"

# What infra/gcp/*.tf manages, and nothing else (no Owner/Editor).
for role in \
  roles/compute.admin \
  roles/run.admin \
  roles/iam.serviceAccountAdmin \
  roles/iam.serviceAccountUser \
  roles/artifactregistry.admin \
  roles/iap.admin \
  roles/serviceusage.serviceUsageAdmin \
  roles/browser; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA" --role="$role" \
    --condition=None --quiet >/dev/null
done
gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$SA" \
  --role=roles/storage.objectAdmin >/dev/null
# The budget alert lives on the billing account.
gcloud billing accounts add-iam-policy-binding "$BILLING" --member="serviceAccount:$SA" \
  --role=roles/billing.costsManager >/dev/null

echo "== GitHub OIDC trust ($GITHUB_REPO, $WORKFLOW only)"
gcloud iam workload-identity-pools describe "$POOL" --location=global >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub Actions"
gcloud iam workload-identity-pools providers describe "$PROVIDER" --location=global \
  --workload-identity-pool="$POOL" >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --location=global \
    --workload-identity-pool="$POOL" --display-name="GitHub" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.workflow_ref=assertion.workflow_ref" \
    --attribute-condition="assertion.repository == '$GITHUB_REPO' && assertion.repository_owner_id == '$GITHUB_OWNER_ID' && assertion.workflow_ref.startsWith('$GITHUB_REPO/$WORKFLOW@')"
gcloud iam service-accounts add-iam-policy-binding "$SA" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository/$GITHUB_REPO" \
  >/dev/null

cat <<EOF

Done. In GitHub: $GITHUB_REPO → Settings → Secrets and variables → Actions → Variables tab → New repository variable.
None of these are secrets. Add each one:

  GCP_PROJECT_ID       $PROJECT_ID
  GCP_BILLING_ACCOUNT  $BILLING
  GCP_WIF_PROVIDER     projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/providers/$PROVIDER
  GCP_DEPLOYER_SA      $SA
  TF_STATE_BUCKET      $BUCKET
  WEB_ALLOWED_EMAILS   <the Google accounts that may open the app, comma-separated, e.g. you@gmail.com>

Then run the "infra" workflow (Actions → infra → Run workflow) to see the plan.
EOF
