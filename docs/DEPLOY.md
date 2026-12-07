# Deploy and verify

Two pieces run in production:

| Piece | What | Where |
|---|---|---|
| OTP 2.10 | Routing server. Serves the graph that CI publishes as `graph.obj.zst` on the `otp-graph-<version>` release. | A VM with Docker: 1 GB with swap, 2 GB without. Deployed as a private Google Cloud VM (`infra/gcp`) |
| `apps/web` | SvelteKit UI and `/api/*` endpoints (`adapter-vercel`). Talks to OTP through `OTP_URL`. | Vercel (Hobby is free) |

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

Needs Docker, Node 22 and pnpm.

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

## 2. Deploy for free

### OTP on Google Cloud (private, managed with Terraform)

`infra/gcp` describes the whole setup in Terraform, and `.github/workflows/infra.yml` applies it. Nothing runs on your
computer and there are no keys or secrets anywhere: every link authenticates with short-lived OIDC tokens.

```
Vercel Function ──(Google ID token)──▶ Cloud Run gateway ──(VPC)──▶ VM :8080 (OTP)
  Vercel OIDC → Workload Identity     IAM: only the Vercel           no public IP; firewall admits only
  Federation → ID token                service account may call       the gateway subnet and IAP SSH
```

- **VM:** Always Free `e2-micro` (1 GB, 30 GB standard disk, `us-east1`), Debian, Docker, 2 GB swap, `OTP_HEAP=450m`. It
  has no public IP and accepts no traffic from the internet; it reaches out (apt, Docker Hub, the graph release) through
  Cloud NAT. A startup script installs everything on first boot, downloads the graph, starts `docker compose up otp`, and
  adds a monthly timer that pulls the repo, downloads the published graph and recreates OTP.
- **Gateway:** a Cloud Run service running the official Caddy image as a reverse proxy to the VM. Only the `vercel-web`
  service account may invoke it, so Google rejects bot traffic before it reaches anything of yours. It scales to zero
  and starts in about a second.
- **Vercel → Google:** Workload Identity Federation trusts Vercel's OIDC tokens, but only for this Vercel project's
  `production` and `preview` environments. The app exchanges the token for a one-hour ID token
  (`apps/web/src/lib/server/google-id-token.ts`).
- **GitHub → Google:** Workload Identity Federation trusts GitHub's OIDC tokens, but only from this repo's `infra.yml`.
  The `terraform-deployer` service account has a fixed list of roles (no Owner or Editor). The state lives in a private,
  versioned GCS bucket.
- **Budget alert:** emails you at 50%, 90% and 100% of `budget_amount_usd` (US$10 by default), counting usage paid with
  free-trial credits. It alerts; it doesn't stop anything.

**Cost.** The VM, its disk and the gateway fit the Always Free tier. Cloud NAT is not free: about US$1/month for the
gateway plus US$3.65/month for its external IP, plus US$0.045/GB processed (a graph download is ~40 MB). During the
free trial this comes out of the credits; afterwards it is about US$5/month. If the e2-micro is too slow, set
`machine_type = "e2-small"`, `otp_heap = "512m"` and `swap_gb = 0` (about US$12/month more).

**When it runs.** A manual run of the `infra` workflow is a dry run: it shows the Terraform plan and changes nothing.
Publishing an app release plans and then applies, in the `gcp` environment (add yourself as a required reviewer in
Settings → Environments → gcp to approve each apply). A release with no infra changes applies nothing. Pull requests
that touch `infra/gcp` get offline checks (`infra-check.yml`: fmt, validate, the mocked plan tests in
`infra/gcp/tests`, Checkov). Dependabot proposes monthly PRs for the pinned actions and the Terraform provider.

#### First-time setup (about 15 minutes, all in the browser)

1. **Project.** In the [Google Cloud console](https://console.cloud.google.com/projectcreate), create a project, e.g.
   `just-transit`. Note its **project ID** (it can have a numeric suffix). Make sure it is linked to your free-trial
   billing account (Billing → Link a billing account).
2. **Bootstrap.** Open [Cloud Shell](https://shell.cloud.google.com/?show=terminal), which is already signed in as you,
   and run:
   ```sh
   git clone https://github.com/fddemarco/just-transit && just-transit/infra/gcp/bootstrap.sh <project-id>
   ```
   It creates the state bucket, the deployer service account and the GitHub trust, and prints six repository variables.
   It is safe to run again.
3. **GitHub variables.** In the repo: Settings → Secrets and variables → Actions → **Variables** tab. Add the six values
   it printed (`GCP_PROJECT_ID`, `GCP_BILLING_ACCOUNT`, `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA`, `TF_STATE_BUCKET`,
   `VERCEL_TEAM_SLUG`). None is a secret. If the Vercel project isn't named `just-transit`, also add
   `VERCEL_PROJECT_NAME`.
4. **Vercel OIDC.** In the Vercel project: Settings → Security → **Secure backend access with OIDC federation**: make
   sure it is enabled and the issuer mode is **Team**. Your team slug is the part after `vercel.com/` in the dashboard
   URL.
5. **Dry run.** Actions → **infra** → Run workflow. The run summary shows the plan (about 25 resources to add).
6. **Apply.** Publish a release (Releases → Draft a new release → new tag such as `v0.3.0` → Publish). The `infra` run
   applies the plan in ~5 minutes and prints the three Vercel values in its summary. The same release also runs the
   graph and safety-grid checks, which do nothing unless their data is stale.
7. **Vercel variables.** Add `OTP_URL`, `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_SERVICE_ACCOUNT_EMAIL` from that
   summary to the Vercel project (Production and Preview), and redeploy. The VM needs about 5 minutes after the apply to
   install Docker, download the graph and start OTP.
8. **Check.** `node --experimental-strip-types scripts/smoke-live.mts https://<your-app>.vercel.app`. To look at the VM,
   use the `ssh` command from the run summary in Cloud Shell
   (`gcloud compute ssh just-transit-otp --zone us-east1-b --tunnel-through-iap`), then
   `sudo journalctl -u google-startup-scripts` for the setup log and `cd /opt/just-transit && sudo docker compose logs otp`.

**A new graph** is picked up by the monthly timer. To load it right away, SSH in and run
`sudo systemctl start just-transit-refresh`.

**Tear down:** shut down the project (IAM & Admin → Settings → Shut down). That removes everything, including the
state bucket, and stops all charges.

### OTP on any other VM

Any VM with Docker works the same way. On 1 GB use `OTP_HEAP=450m` **and a swap file** (1–2 GB): OTP takes ~0.65 GB,
Docker's daemons ~0.14 GB and the OS the rest, so without swap it is right at the limit and the kernel may kill OTP.
With 2 GB or more, no swap is needed. Install Docker, `zstd`, `git` and `python3`, then
```sh
git clone https://github.com/fddemarco/just-transit && cd just-transit
infra/otp/scripts/download-graph.sh
docker compose up -d otp              # OTP_HEAP defaults to 512m; 450m on a 1 GB VM, ~2.5g for an AMBA graph
```
and refresh after a new graph is published with
`git pull -q && infra/otp/scripts/download-graph.sh && docker compose up -d --force-recreate otp`. Expose it only behind
HTTPS and some form of authentication; `OTP_URL` without the `GCP_*` variables sends plain requests.

### Web app on Vercel

1. Import the repo in Vercel and set **Root Directory** to `apps/web`. The framework (SvelteKit) and pnpm are detected.
2. Add the environment variables for Production and Preview: the three values from the `infra` run summary
   (`OTP_URL`, `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_SERVICE_ACCOUNT_EMAIL`; see above).
   `SAFETY_GRID_URL` is optional: by default the app reads the grid from this repo's `safety-grid` release and falls
   back to the copy bundled in `static/safety/`.
3. Deploy. Trips with stops take up to ~20 s, which fits Hobby's 300 s function limit.
4. Run the smoke test against it: `node --experimental-strip-types scripts/smoke-live.mts https://<your-app>.vercel.app`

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
