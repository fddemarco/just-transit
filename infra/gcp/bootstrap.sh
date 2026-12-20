#!/usr/bin/env bash
# One-time setup so GitHub Actions can run Terraform for this project, with no keys or secrets anywhere.
# Run it in Google Cloud Shell (https://shell.cloud.google.com), which is already signed in as you. Every input is
# required and has no default, so nothing is trusted by accident:
#
#   git clone https://github.com/fddemarco/just-transit
#   PROJECT_ID=<project-id> REGION=us-east1 BUDGET_USD=10 GITHUB_REPO=fddemarco/just-transit GITHUB_REPO_ID=1485151969 \
#     GITHUB_OWNER_ID=77105949 GITHUB_ACTOR_ID=77105949 just-transit/infra/gcp/bootstrap.sh
#
# The GitHub ids are public: `curl -s https://api.github.com/repos/<owner>/<repo>` gives the repository's "id" and its
# owner's "id"; `curl -s https://api.github.com/users/<login>` gives a person's "id". The script checks them against
# GitHub before changing anything.
#
# The security boundary: the Terraform deployer (what GitHub signs in as) can provision infrastructure, but cannot
# administer identities, grant itself permissions, touch billing, or read application secrets. Everything on the other
# side of that line is done here, by you, the bootstrap administrator:
#   - the runtime service accounts (otp-vm, web-app), each with no roles; the deployer may attach only these two;
#   - the deployer's roles, reconciled on every run: roles it should not have are removed, not just left alone;
#   - a versioned, private GCS bucket for the Terraform state, with soft delete so a deleted state can be restored;
#   - the monthly budget alert on the billing account;
#   - a Workload Identity pool that trusts GitHub's OIDC tokens only from this repository's infra workflow, run by its
#     owner, from a release or a manual run on main, on a protected ref (see "GitHub OIDC trust" below);
#   - audit logs of every token exchange and impersonation;
#   - removing the auto-created default network (open SSH/RDP firewall rules) and disabling the default compute account;
# and it prints the repository variables to add in GitHub. Safe to re-run, and meant to be: after pulling a newer
# version, or to undo drift (someone widening the deployer's access by hand), run it again.
set -euo pipefail

usage() {
  sed -n '/^#   PROJECT_ID=/,/bootstrap.sh$/p' "$0" | sed 's/^#   //' >&2
}
fail() { echo "bootstrap.sh: $*" >&2; exit 1; }

# PROJECT_ID  the Google Cloud project       REGION           where the state bucket lives (= GCP_REGION in GitHub)
# BUDGET_USD  monthly budget alert, whole US dollars (alerts at 50%, 90% and 100%, and at 100% forecast)
# GITHUB_REPO owner/name of the repository   GITHUB_REPO_ID   its numeric id (survives renames; a recreated repository
# GITHUB_OWNER_ID numeric id of its owner    GITHUB_ACTOR_ID  gets a new one, so nobody can take over the name)
#                                                             the only account whose runs may sign in to Google
REQUIRED=(PROJECT_ID REGION BUDGET_USD GITHUB_REPO GITHUB_REPO_ID GITHUB_OWNER_ID GITHUB_ACTOR_ID)
[ "$#" -eq 0 ] || { usage; fail "takes no arguments; pass every input as a variable (above)."; }
MISSING=()
for name in "${REQUIRED[@]}"; do [ -n "${!name:-}" ] || MISSING+=("$name"); done
[ "${#MISSING[@]}" -eq 0 ] || { usage; fail "missing required variable(s): ${MISSING[*]}"; }
[[ "$GITHUB_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || fail "GITHUB_REPO must look like owner/name, got '$GITHUB_REPO'"
for name in GITHUB_REPO_ID GITHUB_OWNER_ID GITHUB_ACTOR_ID; do
  [[ "${!name}" =~ ^[0-9]+$ ]] || fail "$name must be a numeric GitHub id, got '${!name}'"
done
[[ "$BUDGET_USD" =~ ^[1-9][0-9]*$ ]] || fail "BUDGET_USD must be a whole number of US dollars, got '$BUDGET_USD'"

# A typo in an id would either lock GitHub out or trust the wrong repository or person: check them with GitHub first.
github_field() { # <api path> <python expression on the parsed JSON, j>
  local body
  body="$(curl -fsS -H 'Accept: application/vnd.github+json' "https://api.github.com/$1")" || return 1
  python3 -c "import json, sys; j = json.loads(sys.argv[1]); print($2)" "$body"
}
IDS="$(github_field "repos/$GITHUB_REPO" 'j["id"], j["owner"]["id"]')" || fail "couldn't read $GITHUB_REPO from GitHub"
[ "$IDS" = "$GITHUB_REPO_ID $GITHUB_OWNER_ID" ] ||
  fail "GitHub says $GITHUB_REPO has repository id and owner id '$IDS', not '$GITHUB_REPO_ID $GITHUB_OWNER_ID'"
ACTOR="$(github_field "user/$GITHUB_ACTOR_ID" 'j["login"]')" || fail "couldn't find a GitHub account with id $GITHUB_ACTOR_ID"
echo "Trusting runs of $GITHUB_REPO (id $GITHUB_REPO_ID) started by $ACTOR (id $GITHUB_ACTOR_ID)."

WORKFLOW=.github/workflows/infra.yml # the only workflow that may sign in; fixed, not an input
BUCKET="$PROJECT_ID-tfstate"
SA_NAME=terraform-deployer
SA="$SA_NAME@$PROJECT_ID.iam.gserviceaccount.com"
POOL=github
PROVIDER=github
# The workloads' own identities. Terraform reads them (data "google_service_account" in main.tf) and attaches them;
# it never creates, changes or deletes a service account. Each has no roles: neither the VM nor the web app calls a
# Google API. A new workload gets its own account here, never a shared one.
RUNTIME_SAS=("otp-vm:Just Transit OTP VM (no roles)" "web-app:Just Transit web app on Cloud Run (no roles)")
ENABLER_ROLE=justTransitServiceEnabler
BUDGET_NAME="just-transit monthly"
STATE_SOFT_DELETE=30d # how long a deleted or overwritten state stays restorable

gcloud config set project "$PROJECT_ID" >/dev/null
NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
BILLING="$(gcloud billing projects describe "$PROJECT_ID" --format='value(billingAccountName)')"
BILLING="${BILLING#billingAccounts/}"
[ -n "$BILLING" ] || { echo "Project $PROJECT_ID has no billing account linked. Link it in the console (Billing) first."; exit 1; }
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# A service account made a moment ago can take a few seconds to be visible to IAM.
retry() { local i; for i in 1 2 3 4 5; do "$@" && return 0; sleep $((i * 3)); done; return 1; }
in_list() { local x want="$1"; shift; for x in "$@"; do [ "$x" = "$want" ] && return 0; done; return 1; }

# Roles that <member> holds in a policy, one per line. <kind> is "projects", "billing accounts", "storage buckets" or
# "iam service-accounts"; <resource> the project, account, gs:// bucket or email.
roles_of() { # <kind> <resource> <member>
  # shellcheck disable=SC2086 # kind is two words on purpose
  gcloud $1 get-iam-policy "$2" --flatten='bindings[].members' --filter="bindings.members=$3" \
    --format='value(bindings.role)' | sort -u
}

echo "== APIs the deployer needs before Terraform can enable the rest"
gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com iam.googleapis.com \
  iamcredentials.googleapis.com sts.googleapis.com storage.googleapis.com billingbudgets.googleapis.com

echo "== State bucket gs://$BUCKET"
if ! gcloud storage buckets describe "gs://$BUCKET" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://$BUCKET" --location="$REGION" \
    --uniform-bucket-level-access --public-access-prevention
fi
# Bucket names are global: a bucket with this name in someone else's project must never hold our state.
OWNER="$(gcloud storage buckets describe "gs://$BUCKET" --raw --format='value(projectNumber)')"
[ "$OWNER" = "$NUMBER" ] || fail "gs://$BUCKET belongs to project number '$OWNER', not $PROJECT_ID ($NUMBER). Delete or rename it."
# Enforced on every run, so an existing bucket gets them too. Versioning keeps every earlier state; soft delete keeps a
# deleted object (even a deleted old version) restorable for $STATE_SOFT_DELETE, and only you can shorten that: the
# deployer can write and delete objects (Terraform needs it for the state and its lock file) but can't change the bucket.
gcloud storage buckets update "gs://$BUCKET" --uniform-bucket-level-access --public-access-prevention --versioning \
  --soft-delete-duration="$STATE_SOFT_DELETE" >/dev/null
CHECK="$(gcloud storage buckets describe "gs://$BUCKET" --raw \
  --format='value(iamConfiguration.uniformBucketLevelAccess.enabled,iamConfiguration.publicAccessPrevention,versioning.enabled,softDeletePolicy.retentionDurationSeconds)')"
[ "$(echo "$CHECK" | tr '\t' ' ' | tr '[:upper:]' '[:lower:]')" = "true enforced true 2592000" ] ||
  fail "gs://$BUCKET settings are '$CHECK', expected uniform access, public access prevention, versioning, 30-day soft delete."

echo "== Service accounts"
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 ||
  gcloud iam service-accounts create "$SA_NAME" --display-name="Terraform deployer (GitHub Actions)"
for entry in "${RUNTIME_SAS[@]}"; do
  name="${entry%%:*}"
  gcloud iam service-accounts describe "$name@$PROJECT_ID.iam.gserviceaccount.com" >/dev/null 2>&1 ||
    gcloud iam service-accounts create "$name" --display-name="${entry#*:}"
  # Authoritative: the deployer is the only one that may attach this account (iam.serviceAccounts.actAs, plus get, so
  # Terraform can read it). Anything else granted on it by hand, such as a token creator, is removed.
  printf '{"bindings":[{"role":"roles/iam.serviceAccountUser","members":["serviceAccount:%s"]}]}\n' "$SA" >"$TMP/sa.json"
  retry gcloud iam service-accounts set-iam-policy "$name@$PROJECT_ID.iam.gserviceaccount.com" "$TMP/sa.json" \
    --quiet >/dev/null
  # A runtime account holds no project roles. Granting one is a deliberate change to this script, not to Terraform.
  extra="$(roles_of projects "$PROJECT_ID" "serviceAccount:$name@$PROJECT_ID.iam.gserviceaccount.com")"
  [ -z "$extra" ] || echo "   note: $name holds project roles: $(echo "$extra" | tr '\n' ' ')(expected none)"
done

echo "== Deployer roles (reconciled: exactly these, nothing else)"
# Only Service Usage's enable, never disable; the read-only half comes with the compute roles below.
ENABLER_PERMISSIONS=serviceusage.services.enable,serviceusage.services.get,serviceusage.services.list,serviceusage.operations.get
if ! gcloud iam roles describe "$ENABLER_ROLE" --project="$PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam roles create "$ENABLER_ROLE" --project="$PROJECT_ID" --stage=GA --quiet \
    --title="Just Transit: enable APIs" --description="Enable and read APIs; no disable." \
    --permissions="$ENABLER_PERMISSIONS" >/dev/null
else
  [ "$(gcloud iam roles describe "$ENABLER_ROLE" --project="$PROJECT_ID" --format='value(deleted)')" != True ] ||
    gcloud iam roles undelete "$ENABLER_ROLE" --project="$PROJECT_ID" >/dev/null
  gcloud iam roles update "$ENABLER_ROLE" --project="$PROJECT_ID" --stage=GA --quiet \
    --permissions="$ENABLER_PERMISSIONS" >/dev/null
fi
# Each role and what in infra/gcp/*.tf needs it. Narrower than roles/compute.admin: no commitments or reservations (no
# spending commitments), no project-wide instance templates, images or snapshots. None of these can change project IAM,
# service accounts, secrets, billing or buckets; their resource-level IAM (the Cloud Run invoker, the IAP accessor list,
# OS Login on the VM) stays inside the resources Terraform already controls.
DEPLOYER_ROLES=(
  roles/compute.networkAdmin                          # network, subnet, router, Cloud NAT, internal address
  roles/compute.securityAdmin                         # the two firewall rules, Shielded VM settings
  roles/compute.instanceAdmin.v1                      # the OTP VM and its disk
  roles/run.admin                                     # the Cloud Run service and its invoker binding (IAP only)
  roles/artifactregistry.admin                        # the image repository and pushes to it
  roles/iap.admin                                     # IAP on the web app and its list of allowed accounts
  "projects/$PROJECT_ID/roles/$ENABLER_ROLE"          # google_project_service: enable the APIs the stack uses
)
# Not granted, on purpose: Owner/Editor, any iam.* role at project level (service accounts are attached per account,
# above), Service Usage Admin (could disable APIs), Browser (the compute roles already read the project), billing
# roles (the budget is made below, by you), Secret Manager (no secret's IAM or payload; see docs/DEPLOY.md).
for role in "${DEPLOYER_ROLES[@]}"; do
  retry gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA" --role="$role" \
    --condition=None --quiet >/dev/null
done
CURRENT="$(roles_of projects "$PROJECT_ID" "serviceAccount:$SA")"
while read -r role; do
  [ -n "$role" ] || continue
  in_list "$role" "${DEPLOYER_ROLES[@]}" && continue
  echo "   removing $role (not on the list)"
  gcloud projects remove-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA" --role="$role" \
    --all --quiet >/dev/null
done <<<"$CURRENT"

# The state: objectUser reads and writes objects (state and lock file), but can't change the bucket, its IAM or its
# soft delete policy. Older versions of this script granted objectAdmin; it is removed here.
retry gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$SA" \
  --role=roles/storage.objectUser >/dev/null
CURRENT="$(roles_of "storage buckets" "gs://$BUCKET" "serviceAccount:$SA")"
while read -r role; do
  [ -n "$role" ] && [ "$role" != roles/storage.objectUser ] || continue
  echo "   removing $role on gs://$BUCKET"
  gcloud storage buckets remove-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$SA" --role="$role" \
    --all >/dev/null
done <<<"$CURRENT"

# Nothing on the billing account. Older versions of this script granted Costs Manager there for the budget.
CURRENT="$(roles_of "billing accounts" "$BILLING" "serviceAccount:$SA")"
while read -r role; do
  [ -n "$role" ] || continue
  echo "   removing $role on billing account $BILLING"
  gcloud billing accounts remove-iam-policy-binding "$BILLING" --member="serviceAccount:$SA" --role="$role" >/dev/null
done <<<"$CURRENT"

echo "== Budget alert ($BUDGET_USD USD a month, made by you rather than by the deployer)"
# Emails the billing account's admins when this project's spend crosses 50%, 90% and 100% of the budget, or is forecast
# to cross 100%. Counts usage paid with free-trial credits too, so it protects the credits. Alerts; doesn't stop spend.
# --billing-project: the Budgets API needs a quota project when called with your own credentials.
BUDGET="$(gcloud billing budgets list --billing-account="$BILLING" --billing-project="$PROJECT_ID" \
  --filter="displayName=\"$BUDGET_NAME\"" --format='value(name)' | head -1)"
if [ -n "$BUDGET" ]; then
  gcloud billing budgets update "${BUDGET##*/}" --billing-account="$BILLING" --billing-project="$PROJECT_ID" \
    --budget-amount="${BUDGET_USD}USD" >/dev/null
else
  gcloud billing budgets create --billing-account="$BILLING" --billing-project="$PROJECT_ID" \
    --display-name="$BUDGET_NAME" --budget-amount="${BUDGET_USD}USD" --filter-projects="projects/$NUMBER" \
    --credit-types-treatment=exclude-all-credits \
    --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 --threshold-rule=percent=1.0 \
    --threshold-rule=percent=1.0,basis=forecasted-spend >/dev/null
fi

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
# Authoritative: only GitHub runs that pass the condition above may act as the deployer. A token creator or key admin
# granted on it by hand is removed.
printf '{"bindings":[{"role":"roles/iam.workloadIdentityUser","members":["%s"]}]}\n' \
  "principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository/$GITHUB_REPO" \
  >"$TMP/deployer.json"
retry gcloud iam service-accounts set-iam-policy "$SA" "$TMP/deployer.json" --quiet >/dev/null

echo "== Audit logs: GitHub token exchanges and service account impersonation"
# Changes to IAM (SetIamPolicy, new keys, new accounts) are always logged. Token exchanges (STS) and the deployer being
# impersonated (IAM Credentials) are Data Access logs, off by default: turn them on. A few entries per run, far inside
# the free 50 GiB a month. docs/DEPLOY.md, "Watching the deployer", has the queries.
gcloud projects get-iam-policy "$PROJECT_ID" --format=json >"$TMP/project.json"
if python3 - "$TMP/project.json" <<'PY'; then
import json, sys
path = sys.argv[1]
policy = json.load(open(path))
want = ["sts.googleapis.com", "iamcredentials.googleapis.com"]
types = ["ADMIN_READ", "DATA_READ", "DATA_WRITE"]
configs = policy.setdefault("auditConfigs", [])
changed = False
for service in want:
    config = next((c for c in configs if c.get("service") == service), None)
    if config is None:
        config = {"service": service, "auditLogConfigs": []}
        configs.append(config)
    have = {c.get("logType") for c in config.setdefault("auditLogConfigs", [])}
    for t in types:
        if t not in have:
            config["auditLogConfigs"].append({"logType": t})
            changed = True
json.dump(policy, open(path, "w"))
sys.exit(0 if changed else 1)
PY
  # The policy carries its etag: if anything else changed it meanwhile, this fails instead of overwriting it.
  gcloud projects set-iam-policy "$PROJECT_ID" "$TMP/project.json" --quiet >/dev/null
fi

echo "== Report: who else can administer identities in $PROJECT_ID"
# Read-only. Each of these roles can grant access or act as any service account in the project. Expect only you.
gcloud projects get-iam-policy "$PROJECT_ID" --flatten='bindings[].members' --format='value(bindings.role,bindings.members)' \
  --filter='bindings.role:(roles/owner roles/editor roles/iam.serviceAccountAdmin roles/iam.serviceAccountUser roles/iam.serviceAccountTokenCreator roles/iam.securityAdmin roles/resourcemanager.projectIamAdmin roles/secretmanager.admin)' |
  sed 's/^/   /'

cat <<EOF

Done. In GitHub: $GITHUB_REPO → Settings → Secrets and variables → Actions → Variables tab → New repository variable.
None of these are secrets. Add each one:

  GCP_PROJECT_ID       $PROJECT_ID
  GCP_WIF_PROVIDER     projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/providers/$PROVIDER
  GCP_DEPLOYER_SA      $SA
  TF_STATE_BUCKET      $BUCKET
  WEB_ALLOWED_EMAILS   <the Google accounts that may open the app, comma-separated, e.g. you@gmail.com>

GCP_BILLING_ACCOUNT is no longer used (the budget is made here): delete it if you added it before.
Then run the "infra" workflow (Actions → infra → Run workflow) to see the plan.
EOF
