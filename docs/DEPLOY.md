# Deploy and verify

Two pieces run in production:

| Piece | What | Where |
|---|---|---|
| OTP 2.10 | Routing server. Serves the graph that CI publishes as `graph.obj.zst` on the `otp-graph-<version>` release. | A VM with Docker: 1 GB with swap, 2 GB without. Deployed as a private Google Cloud VM |
| `apps/web` | SvelteKit UI and `/api/*` endpoints (`adapter-node`, `apps/web/Dockerfile`). Talks to OTP through `OTP_URL`. | Google Cloud Run, free tier |

## How the graph gets rebuilt

`.github/workflows/otp-graph.yml` runs only when an app release is published (and manually, as a dry run that never
publishes). It rebuilds only when the published graph for the pinned OTP version is **missing, older than 180 days, or
built from different inputs**; otherwise the run is a no-op. Merging a PR never rebuilds anything, and workflows never
commit to the repo.

"Different inputs" means the `graph.inputs` fingerprint published next to the graph no longer matches
`infra/ci/inputs-fingerprint.sh` on the release's commit: it covers `OTP_IMAGE`, `build-config.json`, the fetch, crop and
build scripts, and the committed timetables. So after merging a change to any of them:

1. Publish an app release (e.g. tag `v0.2.0`). The check sees the changed inputs and builds and publishes a new graph
   (~20–30 min). The serving host keeps its downloaded copy meanwhile, so nothing goes down.
2. On the serving host, run `download-graph.sh` and recreate the OTP container (below).

Fresh upstream data (new GTFS or OSM with no change in the repo) still waits for the 180 days. To refresh it sooner,
delete the `graph.obj.zst` asset from the `otp-graph-<version>` release before publishing the app release.

Alternatively build it yourself (`build-street.sh` then `build-transit.sh`; the CABA transit stage built with an 8 GB
heap, `OTP_HEAP=8g`, and AMBA needs ~12 GB) and serve that `graph.obj` directly.

The graph covers CABA plus ~1.5 km (see `infra/otp/README.md`, "Area"). Measured on it (Dec 2026, limited to 2 CPUs,
4 concurrent searches): it unpacks to 87 MB, OTP loads it in ~10 s and needs about 0.3 GB of live heap. With the default
`OTP_HEAP=512m` it uses ~0.71 GB resident and answers in ~0.7 s; with `450m`, ~0.65 GB and ~0.9 s; with `400m`, ~0.6 GB and
~1.2 s. A trip without stops inside CABA answers in 0.15–1.2 s one at a time. The previous AMBA graph needed a 2 GB heap (~2.3 GB resident).

## 1. Run everything locally

Needs Docker, Node 26 and pnpm.

```sh
infra/otp/scripts/download-graph.sh            # graph.obj + router-config.serve.json into infra/otp/data
docker compose up -d otp                       # http://localhost:8080/otp/gtfs/v1, ready in 1–2 min
docker compose logs -f otp                     # wait for "Grizzly server running"

pnpm install
echo "OTP_URL=http://localhost:8080" > apps/web/.env.local
pnpm dev                                       # http://localhost:5173

node --experimental-strip-types scripts/smoke-live.mts http://localhost:5173
```

`smoke-live.mts` plans real trips through the web API and exits 1 if a check fails (see the checklist below). Without
API Transporte credentials the graph uses the City's open-data feeds: bus times are approximate (shown with `~`), and
there is no Ecobici.

## 2. Deploy

### Deploy on Google Cloud (managed with Terraform)

`infra/gcp` describes the whole deployment in Terraform, and `.github/workflows/infra.yml` builds and applies it. Nothing
runs on your computer and there are no keys or secrets anywhere: GitHub authenticates to Google with short-lived OIDC
tokens.

```
browser ──HTTPS──▶ Google sign-in (IAP) ──▶ Cloud Run "just-transit" (SvelteKit) ──Direct VPC egress──▶ VM 10.10.0.10:8080 (OTP)
                   only WEB_ALLOWED_EMAILS     scales to zero                                          no public IP; firewall admits
                                                                                                       only the private subnet + IAP SSH
```

- **Sign-in:** Identity-Aware Proxy (IAP) on the Cloud Run service. Opening the app's URL asks for a Google sign-in, and
  only the accounts in the `WEB_ALLOWED_EMAILS` repository variable get through. Everyone else, bots included, is turned
  away by Google before the app starts, so they cost nothing. IAP itself is free.
- **Web app:** Cloud Run service `just-transit`, built from `apps/web/Dockerfile` (`adapter-node` on a distroless Node
  image, non-root). It reaches OTP over the VPC at its private address; `OTP_URL` is set by Terraform. It scales to zero
  (the first page after a pause takes a second or two more) and to at most `web_max_instances` (2), which caps the cost
  even if something got through. Its service account has no roles. Images go to an Artifact Registry repository with immutable
  tags (the commit SHA), keeping the newest 3.
- **OTP VM:** Always Free `e2-micro` (1 GB, 30 GB standard disk, `us-east1`), Debian, Docker, 2 GB swap,
  `OTP_HEAP=450m`. It has no public IP and accepts no traffic from the internet; it reaches out (apt, Docker Hub, the
  graph release) through Cloud NAT. A startup script installs everything on first boot, downloads the graph, starts
  `docker compose up otp`, and adds a monthly timer that pulls the repo, downloads the published graph and recreates OTP.
- **GitHub → Google:** Workload Identity Federation trusts GitHub's OIDC tokens only when all of these hold: this
  repository (by numeric id) and owner, `infra.yml`, started by the owner's account (`actor_id`), from a published
  release on a `v*` tag or a manual run on `main`, and on a protected ref (`ref_protected`, which needs the rulesets in
  step 3 below). Anything else, such as a pull request, a collaborator, a bot, or an `infra.yml` edited on another
  branch, is refused by Google before it gets a credential. Before any plan, the workflow's `guard` job also checks
  that GitHub still enforces this (below).
- **What the deployer may do:** the `terraform-deployer` service account can provision the infrastructure, but cannot
  administer identities, grant itself permissions, touch billing or read application secrets. Those are done by
  `bootstrap.sh`, run by you in Cloud Shell. Details in "The deployer's permissions" below. The state lives in a private,
  versioned GCS bucket with 30-day soft delete.
- **Budget alert:** emails you at 50%, 90% and 100% of `BUDGET_USD` (the bootstrap input; US$10 in the example),
  counting usage paid with free-trial credits. It alerts; it doesn't stop anything.

**Cost.** The VM, its disk, the web app (Cloud Run's free tier: 2 million requests, 180,000 vCPU-seconds a month) and
the image storage (under 0.5 GB) fit the Always Free tier. Cloud NAT is not free: about US$1/month for the gateway plus
US$3.65/month for its external IP, plus US$0.045/GB processed (a graph download is ~40 MB). During the free trial this
comes out of the credits; afterwards it is about US$5/month. If the e2-micro is too slow, set
`machine_type = "e2-small"`, `otp_heap = "512m"` and `swap_gb = 0` in `variables.tf` (about US$12/month more).

**When it runs.** A manual run of the `infra` workflow with the default action `plan` is a dry run: it builds the image and shows the Terraform plan,
and pushes and changes nothing. Publishing an app release builds and pushes the image for that commit, then plans and
applies, in the `gcp` environment (add yourself as a required reviewer in Settings → Environments → gcp to approve each
deploy). A release of a commit that is already deployed changes nothing. Pull requests that touch
`infra/gcp` get offline checks (`infra-check.yml`: fmt, validate, the mocked plan tests in `infra/gcp/tests`, Checkov),
and those that change the `Dockerfile`, `.dockerignore` or dependencies (`package.json`, `pnpm-lock.yaml`) get a build
of the image that must serve pages (`web-image-check.yml`). Other pull requests run neither. Dependabot proposes monthly PRs for the pinned actions, the Terraform
provider and the base images.

#### First-time setup (about 15 minutes, all in the browser)

1. **Project.** In the [Google Cloud console](https://console.cloud.google.com/projectcreate), create a project, e.g.
   `just-transit`. Note its **project ID** (it can have a numeric suffix). Make sure it is linked to your free-trial
   billing account (Billing → Link a billing account).
2. **Bootstrap.** Open [Cloud Shell](https://shell.cloud.google.com/?show=terminal), which is already signed in as you,
   and run:
   ```sh
   git clone https://github.com/fddemarco/just-transit
   PROJECT_ID=<project-id> REGION=us-east1 BUDGET_USD=10 GITHUB_REPO=fddemarco/just-transit GITHUB_REPO_ID=1485151969 \
     GITHUB_OWNER_ID=77105949 GITHUB_ACTOR_ID=77105949 just-transit/infra/gcp/bootstrap.sh
   ```
   Every variable is required and has no default; the script stops and names any that is missing. The ids are this
   repository's, its owner's and the account allowed to deploy (yours); for a fork, read them from
   `https://api.github.com/repos/<owner>/<repo>` (`id`, `owner.id`) and `https://api.github.com/users/<login>` (`id`).
   The script checks them against GitHub before changing anything. `REGION` must match `GCP_REGION` (default
   `us-east1`).
   It creates the state bucket, the deployer and the two runtime service accounts, the budget alert and the GitHub
   trust, turns on audit logs for token exchanges, removes the default network that enabling Compute creates (its
   firewall admits SSH and RDP from anywhere) and disables the default compute service account, and prints five
   repository variables. On a fresh project, run it once more after the first deploy, because
   the default network only appears once Compute is enabled. It is safe to run again (`cd just-transit && git pull` first if you cloned it before).
3. **Protect `main` and the release tags, and require approval.** Settings → Rules → Rulesets:
   - a branch ruleset for `main` that restricts deletions, blocks force pushes and requires a pull request (turn on
     "Require review from Code Owners" too, so `.github/CODEOWNERS` is enforced);
   - a tag ruleset targeting `v*` (include pattern `refs/tags/v*`) that restricts creations, updates and deletions;
   - in both, only **Repository admin** in the bypass list (so you can still publish releases): no apps, teams or
     deploy keys.

   Then Settings → Environments → New environment `gcp`, with yourself as a required reviewer. Google only accepts
   tokens from protected refs, so without the tag ruleset a release's deploy fails at "Authenticate to Google Cloud",
   and the `infra` workflow's `guard` job stops the run before that, naming what is missing.
4. **GitHub variables.** In the repo: Settings → Secrets and variables → Actions → **Variables** tab. Add the five
   values it printed (`GCP_PROJECT_ID`, `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA`, `TF_STATE_BUCKET`, and
   `WEB_ALLOWED_EMAILS`: your Google account, plus anyone else who may open the app, separated by commas). None is a
   secret; the emails are hidden in the run logs.
5. **Dry run.** Actions → **infra** → Run workflow. The run summary shows the plan (about 25 resources to add).
6. **Deploy.** Publish a release (Releases → Draft a new release → new tag such as `v0.3.0` → Publish). The `infra`
   run builds and pushes the image and applies the plan in ~10 minutes; its summary shows the web app's URL
   (`https://just-transit-….run.app`). The same release also runs the graph and safety-grid checks, which do nothing
   unless their data is stale. The VM needs about 5 more minutes to install Docker, download the graph and start OTP.
7. **Sign-in client (once).** IAP needs its own Google sign-in client, because a personal account (Gmail) is outside
   the project's organization. Google has no command for creating one for an External app, so part of this happens in
   the console. In Cloud Shell, run:
   ```sh
   PROJECT_ID=<project-id> REGION=us-east1 just-transit/infra/gcp/iap-oauth.sh
   ```
   It links to the console pages and walks you through them:
   - the consent screen: user type **External**, left in **Testing**, with every `WEB_ALLOWED_EMAILS` address as a test user;
   - a **Web application** OAuth client, and the redirect URI to add to it.

   It then asks for the client ID and secret and applies them to IAP. The secret isn't shown, isn't saved in your
   shell history, and only touches a private temp file that is deleted right away. Run it again to rotate the secret.
8. **Check.** Open the URL: Google asks you to sign in, then the app loads. In a private window with another account
   you get "You don't have access". To look at the VM, open Cloud Shell and run `gcloud compute ssh just-transit-otp --zone us-east1-b --tunnel-through-iap`, then
   `sudo journalctl -u google-startup-scripts` for the setup log and `cd /opt/just-transit && sudo docker compose logs otp`.
   The web app's logs are in the console under Cloud Run → just-transit → Logs.

**Adding or removing a user.** Edit `WEB_ALLOWED_EMAILS` (Settings → Secrets and variables → Actions → Variables),
add the address as a test user on the OAuth consent screen (Google Auth Platform → Audience), and publish a release.
The list is authoritative: an address you remove loses access on that release.

**Updates.** Merge to `main` and publish a release: the image for that commit is built and deployed. A new graph is
picked up by the VM's monthly timer; to load it right away, SSH in and run `sudo systemctl start just-transit-refresh`.

**Turning it off.** Actions → **infra** → Run workflow, pick an action, and type the project ID in **confirm**. The
`teardown-plan` job runs first and shows in its run summary exactly what will be destroyed. The `teardown` job then waits
for your approval (with yourself as a required reviewer of the `gcp` environment) before destroying anything:

| Action | Removes | Costs while off | Back on |
|---|---|---|---|
| `pause` | Cloud NAT and the OTP VM. The web app stays up (sign-in works) but can't plan trips. | Nothing | Publish a release (~15 min for the VM to set itself up) |
| `clear-all` | Everything Terraform made: web app, images, VM, network. | Nothing | Publish a release |

Both keep what `bootstrap.sh` made (state bucket, service accounts, budget alert, GitHub trust), which costs nothing, so a release
rebuilds everything without redoing the setup. The first `clear-all` usually ends with the subnet and network left
over ("already being used by … serverless-ipv4-cloudrun-…"). That's expected: Cloud Run keeps its addresses in the
subnet for 1–2 hours after the web app is deleted
([Google's docs](https://docs.cloud.google.com/run/docs/configuring/vpc-direct-vpc)). The leftovers cost nothing; run
`clear-all` again after a couple of hours to remove them.

To remove absolutely everything, including the bootstrap pieces, shut down the project (IAM & Admin → Settings → Shut
down).

**Updating the GitHub trust or the deployer's roles on an existing project.** `bootstrap.sh` rewrites the trust
condition and reconciles every grant it owns each time it runs, so after pulling a newer version run it again in Cloud
Shell (`cd just-transit && git pull`, then the command in step 2 from that folder, with `infra/gcp/bootstrap.sh` as the
path). Run it the same way to change the budget (`BUDGET_USD`). To check what Google enforces now:
`gcloud iam workload-identity-pools providers describe github --location=global --workload-identity-pool=github
--format='value(attributeCondition)'`.

**Locking it down in an emergency.** Disabling the deployer account cuts GitHub off from Google at once and changes
nothing else: `gcloud iam service-accounts disable terraform-deployer@<project-id>.iam.gserviceaccount.com`. Disabling
Actions (Settings → Actions → General) stops every workflow too. To turn things back on, go in this order, so nothing
can reach Google before the trust is tight: (1) update the trust condition and check it (above); (2) make sure the
`main` and `v*` rulesets exist; (3) re-enable Actions (the account is still disabled, so no run can sign in); (4)
re-enable the account with `gcloud iam service-accounts enable …`; (5) run the `infra` dry run from `main` to confirm
sign-in works. To see what the account did: `gcloud logging read
'protoPayload.authenticationInfo.principalEmail="terraform-deployer@<project-id>.iam.gserviceaccount.com"'
--freshness=30d --format='table(timestamp,protoPayload.methodName)'`, and the event and actor of every past run in
Actions → infra.

#### The deployer's permissions

The rule: **the deployer can provision infrastructure, but cannot administer identities, grant itself permissions,
touch billing or directly read application secrets.** `bootstrap.sh` is the only place that changes IAM, and it
reconciles on every run: a grant it doesn't list is removed, so re-running it also undoes drift.

| Identity | Holds | Made by |
|---|---|---|
| `terraform-deployer` (GitHub Actions, through WIF) | Project: `compute.networkAdmin`, `compute.securityAdmin`, `compute.instanceAdmin.v1`, `run.admin`, `artifactregistry.admin`, `iap.admin`, and `justTransitServiceEnabler` (custom: enable and read APIs, never disable). State bucket: `storage.objectUser`. On `otp-vm` and `web-app` only: Service Account User (attach them). Nothing on the billing account. | `bootstrap.sh` |
| `otp-vm`, `web-app` (runtime) | No roles. Neither calls a Google API. | `bootstrap.sh` |
| You (bootstrap administrator) | Owner. Service accounts, all IAM, the budget, the GitHub trust, state recovery. | the project |

What it does **not** hold, and why: no Owner or Editor; no project-wide Service Account Admin or User (it could create
an account, or act as any account, including one with more access); no Service Usage Admin (it could disable APIs); no
Browser (the compute roles already read the project); no billing role (Costs Manager reaches the whole billing
account); no `objectAdmin` on the state (it can't change the bucket, its IAM or its soft delete); no Secret Manager
access of any kind. The roles it does hold set IAM only on resources Terraform already controls: who may invoke the
web app, who IAP lets in, OS Login on the VM. That is real power over the app (a compromised pipeline could deploy any
image, or open the app to anyone), which is why deploys need your approval in the `gcp` environment, but none of it
reaches other identities, other buckets, secrets or billing. `infra-check.yml` fails a pull request whose Terraform
tries to manage IAM, service accounts, billing or secrets, so such a change can't merge by accident.

The Compute roles were checked against the resources in `infra/gcp/*.tf`: the network, subnet, router, NAT and internal
address need `networkAdmin`, the two firewall rules `securityAdmin`, the VM and its disk `instanceAdmin.v1`. Compared
with `compute.admin` this drops spending commitments, reservations, images, snapshots and instance templates.

**Secrets, if the app ever needs one.** Create the secret and its IAM in `bootstrap.sh`, not in Terraform: grant
`roles/secretmanager.secretAccessor` on that one secret to the one runtime account that reads it, and give the deployer
at most `roles/secretmanager.viewer` (metadata, no payload) if Terraform must reference it. Never give the deployer
`secretmanager.secrets.setIamPolicy` or any admin role: it could grant itself the payload. A new workload gets its own
runtime account in `RUNTIME_SAS`, never a shared one.

**Recovering the state.** The bucket keeps every version, and a deleted object stays restorable for 30 days (soft
delete), which only you can shorten. To see and restore one:
`gcloud storage ls --all-versions gs://<project-id>-tfstate/otp/` and
`gcloud storage ls --soft-deleted gs://<project-id>-tfstate/otp/`, then `gcloud storage restore <url>#<generation>`.

**Separation of duties.** With one person, the `gcp` approval is a pause to read the plan before it runs, not an
independent check, and the `guard` job says so in a warning. For real independence, add a second reviewer to the `gcp`
environment and turn on Prevent self-review; the guard job then stops warning.

#### Watching the deployer

`bootstrap.sh` turns on Data Access audit logs for the Security Token Service (GitHub tokens exchanged through WIF) and
IAM Credentials (the deployer being impersonated). Changes to IAM are always logged. In Cloud Shell:

```sh
# Every sign-in of GitHub Actions as the deployer, and from which workflow run
gcloud logging read 'protoPayload.serviceName="iamcredentials.googleapis.com" AND protoPayload.resourceName:"terraform-deployer"' \
  --freshness=30d --format='table(timestamp,protoPayload.methodName,protoPayload.authenticationInfo.principalSubject)'
# Every IAM change in the project, and who made it (the deployer should never appear here except on the web app's invoker and IAP lists)
gcloud logging read 'protoPayload.methodName:"SetIamPolicy" OR protoPayload.methodName:"CreateServiceAccount" OR protoPayload.methodName:"CreateServiceAccountKey"' \
  --freshness=30d --format='table(timestamp,protoPayload.methodName,protoPayload.resourceName,protoPayload.authenticationInfo.principalEmail)'
```

Re-running `bootstrap.sh` is the drift check: it prints every role it removes, and ends with who in the project can
administer identities (expect only you).

### Elsewhere

Any VM with Docker runs OTP the same way. On 1 GB use `OTP_HEAP=450m` **and a swap file** (1–2 GB): OTP takes
~0.65 GB, Docker's daemons ~0.14 GB and the OS the rest, so without swap it is right at the limit and the kernel may
kill OTP. With 2 GB or more, no swap is needed. Install Docker, `zstd`, `git` and `python3`, then
```sh
git clone https://github.com/fddemarco/just-transit && cd just-transit
infra/otp/scripts/download-graph.sh
docker compose up -d otp              # OTP_HEAP defaults to 512m; 450m on a 1 GB VM, ~2.5g for an AMBA graph
```
and refresh after a new graph is published with
`git pull -q && infra/otp/scripts/download-graph.sh && docker compose up -d --force-recreate otp`. OTP has no
authentication of its own, so keep port 8080 reachable only from the web app.

The web app image runs anywhere containers run: `docker build -f apps/web/Dockerfile -t just-transit-web .` at the
repo root, then run it with `OTP_URL` set (and optionally `SAFETY_GRID_URL`: by default the app reads the grid from
this repo's `safety-grid` release and falls back to the copy bundled in `static/safety/`). It listens on `PORT`
(8080). Trips with stops take up to ~20 s, so allow request timeouts of at least 60 s.

## Health and query timing

- **In the app:** the dot in the header shows whether the routing engine is ready (green), serving demo data (blue),
  ready but with expired timetables (amber) or unreachable (red). Clicking it shows latencies, the timetable range and how
  the last search's time splits between the routing engine, the web app and the network.
- **`GET /api/health`:** the same as JSON. Always 200 while the web app serves (the body's `status` is `ok`, `degraded`
  or `down`), so an OTP outage never restarts the web app if it is used as a probe. The OTP check is cached 15 s per
  instance.
- **Every `/api/*` response** has a `Server-Timing` header (`otp;dur=…`, `app;dur=…`, `total;dur=…`), visible in the
  browser devtools' Network → Timing tab.
- **Logs:** one JSON line per API request on stdout, which Cloud Logging parses. In Logs Explorer:
  `resource.type="cloud_run_revision" jsonPayload.timing.totalMs>0`, or `jsonPayload.timing.otpMs>5000` for slow
  routing. Fields: `timing.totalMs`, `timing.appMs`, `timing.otpMs`, `timing.upstreams[]` (calls, failures). Health checks
  are logged only when they fail. Setting `GOOGLE_CLOUD_PROJECT` on the service groups each line under its request.
  A line is about 0.5 KB, far inside the free 50 GiB/month.

## 3. Verification checklist

Automated: `pnpm test` (core), `pnpm test:e2e` (UI flows on fixture data), and `scripts/smoke-live.mts` (real graph).
Then check these by hand in the deployed app, with a weekday trip such as Obelisco → Juramento y Cabildo.

| Feature | How to check | Pass when |
|---|---|---|
| Ranking | Search a trip, switch "optimize for" between balanced / fastest / fewer transfers / less walking in Preferences | The order changes, the first option matches the choice, similar options are grouped |
| Mode filter | Preferences: turn buses off | Only subte/train options; subte D appears for Obelisco → Juramento (smoke: "a subte option") |
| Lines | Mark a line preferred / avoided / banned; use "Not running today" on a result | Preferred rises, avoided sinks, banned disappears; "1 service unavailable" shows and can be undone |
| Walking limits | Set max walk per transfer to 300 m, and a max total walk | Options over the limit move to "hidden alternatives" with the reason and a one-click relax |
| Transfers / vehicle types | Max transfers 0; max 1 vehicle type | Shown options obey them; hidden ones say why |
| Stops (0 to 5) | Add 1 and 2 intermediate stops with a stay time | Every option passes each stop in order, waits the stay time, and getting off at a stop is not counted as a transfer. Expect 10–20 s |
| Layers | Open the map's Layers switcher; toggle Walking, Bus, Subway, Train, Stops, Other routes (dimmed), Street crime hotspots | Only layers with something to show are listed, the selected itinerary is in full color, and each layer hides on its own |
| Compare | Pick 2–3 options to compare | Side-by-side table (leaves, arrives, total time, transfers, walking, waiting) with the best value marked |
| Paint | Draw a route on the map | Returns options near the drawn line, with fare, street safety and stability |
| Safety | Look at "Street safety" on a painted route in CABA | Shows a score (data: Delitos 2016–2018); outside CABA it says no data |
| Stability | Look at "Stability" on a painted route | Shows the spread of trip time across departures |
| Approximate times | Any bus or subte leg | Marked `~` (older open-data timetables) |
| Geocoding | Type "Corrientes 1000" | Suggestions from USIG / Photon |

## 4. Known limits

- Bus (2019) and subte (2014–2021) timetables are the City's open-data copies replayed on current dates. Routes and
  stops are real, times are approximate. Registering for API Transporte and adding the secrets fixes both.
- Trips with stops are slow (12–20 s) because OTP's via search is expensive on 1,000+ bus routes. Planning each
  segment separately would be faster; not done yet.
- The subte weekday fix in `roll-gtfs-calendar.py` (Dec 2026) needs a fresh graph. The graph published on
  2026-12-06 predates it, so force a rebuild once (see "How the graph gets rebuilt"); until then the subte runs on
  weekends only.
- The graph only loads in the exact OTP version that wrote it. `scripts/pin-otp.sh` updates `OTP_IMAGE` and
  `compose.yaml` together, and CI publishes a new release per version.
