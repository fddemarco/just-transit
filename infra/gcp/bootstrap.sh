#!/usr/bin/env bash
# One-time setup so GitHub Actions can run Terraform for this project, with no keys or secrets anywhere.
# Run it in Google Cloud Shell (https://shell.cloud.google.com), which is already signed in as you:
#
#   git clone https://github.com/fddemarco/just-transit && just-transit/infra/gcp/bootstrap.sh <project-id>
#
# It creates (and is safe to re-run; existing pieces are left as they are):
#   - a versioned, private GCS bucket for the Terraform state;
#   - a "terraform-deployer" service account with only the roles the Terraform in this folder needs;
#   - a Workload Identity pool that trusts GitHub's OIDC tokens only from this repository's infra workflow, run by its
#     owner, from a release or a manual run on main, on a protected ref (see "GitHub OIDC trust" below);
#   - removes the auto-created default network (open SSH/RDP firewall rules) and disables the default compute account;
# and prints the repository variables to add in GitHub. Re-run it after pulling a newer version: it adds what is missing
# (for example a role the Terraform now needs) and resets the GitHub trust condition to the one below.
set -euo pipefail

PROJECT_ID="${1:?usage: bootstrap.sh <project-id> [region]}"
REGION="${2:-us-east1}"
GITHUB_REPO="${GITHUB_REPO:-fddemarco/just-transit}"
GITHUB_REPO_ID="${GITHUB_REPO_ID:-1485151969}"  # numeric ids survive renames, and a deleted-and-recreated repository
GITHUB_OWNER_ID="${GITHUB_OWNER_ID:-77105949}" # gets a new one, so nobody can take over the name
GITHUB_ACTOR_ID="${GITHUB_ACTOR_ID:-77105949}" # the only account whose runs may sign in to Google (the owner)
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

echo "== Hardening: the auto-created default network and default compute service account (Just Transit uses neither)"
# Enabling Compute creates a "default" network in every region, with firewall rules that admit SSH, RDP and ICMP from
# anywhere, and a default service account that may hold Editor. Nothing runs on them. If Compute wasn't enabled yet
# (a fresh project), run this script again after the first deploy to remove them.
if gcloud compute networks describe default >/dev/null 2>&1; then
  for rule in $(gcloud compute firewall-rules list --filter="network ~ /global/networks/default$" --format="value(name)"); do
    gcloud compute firewall-rules delete "$rule" --quiet
  done
  gcloud compute networks delete default --quiet
fi
DEFAULT_SA="$NUMBER-compute@developer.gserviceaccount.com"
if gcloud iam service-accounts describe "$DEFAULT_SA" >/dev/null 2>&1; then
  gcloud projects remove-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$DEFAULT_SA" --role=roles/editor \
    --condition=None --quiet >/dev/null 2>&1 || true # not bound when the org enforces no automatic grants
  gcloud iam service-accounts disable "$DEFAULT_SA" --quiet
fi

echo "== GitHub OIDC trust ($GITHUB_REPO, $WORKFLOW only)"
# Google only accepts a GitHub token when every check holds. Each one closes a way in:
#   - repository_id, repository_owner_id: this repository, not one that later takes its name;
#   - actor_id: started by the owner. Pull requests from forks, collaborators, bots and Dependabot are refused;
#   - workflow_ref + event_name: infra.yml from a published release (a v* tag) or a manual run on main. A branch whose
#     infra.yml was edited to run on push or pull_request is refused, and so is a manual run of another branch;
#   - ref_protected: main and the v* tags must be protected by a ruleset in GitHub, so only the owner can move them.
# GitHub sends every claim as a string. Fails closed: if a check doesn't hold (say the tag ruleset is missing), the
# Google sign-in step fails and nothing is deployed.
CONDITION="assertion.repository_id == '$GITHUB_REPO_ID' && assertion.repository_owner_id == '$GITHUB_OWNER_ID'"
CONDITION+=" && assertion.actor_id == '$GITHUB_ACTOR_ID' && assertion.ref_protected == 'true'"
CONDITION+=" && ((assertion.event_name == 'workflow_dispatch'"
CONDITION+=" && assertion.workflow_ref == '$GITHUB_REPO/$WORKFLOW@refs/heads/main')"
CONDITION+=" || (assertion.event_name == 'release' && assertion.ref_type == 'tag'"
CONDITION+=" && assertion.workflow_ref.startsWith('$GITHUB_REPO/$WORKFLOW@refs/tags/v')))"
MAPPING="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.workflow_ref=assertion.workflow_ref,attribute.actor_id=assertion.actor_id"
gcloud iam workload-identity-pools describe "$POOL" --location=global >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub Actions"
if gcloud iam workload-identity-pools providers describe "$PROVIDER" --location=global \
  --workload-identity-pool="$POOL" >/dev/null 2>&1; then
  # Always rewrite it, so a provider made by an older version of this script gets the current condition.
  gcloud iam workload-identity-pools providers update-oidc "$PROVIDER" --location=global \
    --workload-identity-pool="$POOL" --attribute-mapping="$MAPPING" --attribute-condition="$CONDITION"
else
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --location=global \
    --workload-identity-pool="$POOL" --display-name="GitHub" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="$MAPPING" --attribute-condition="$CONDITION"
fi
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
