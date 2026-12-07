# Deploy and verify

Two pieces run in production:

| Piece | What | Where |
|---|---|---|
| OTP 2.10 | Routing server. Serves the graph that CI publishes as `graph.obj.zst` on the `otp-graph-<version>` release. | A VM with Docker and at least 2 GB of RAM |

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
| `apps/web` | SvelteKit UI and `/api/*` endpoints (`adapter-vercel`). Talks to OTP through `OTP_URL`. | Vercel (Hobby is free) |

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

### OTP on an Oracle Cloud Always Free VM

Oracle's Always Free Ampere A1 allowance is 2 OCPU and 12 GB of RAM in total. The OTP image is multi-arch (amd64 and
arm64), so it runs on Ampere. A 1 GB VM (e.g. Google e2-micro) runs it with
`OTP_HEAP=450m` **and a swap file** (1–2 GB): OTP takes ~0.65 GB, Docker's daemons ~0.14 GB and the OS the rest, so
without swap it is right at the limit and the kernel may kill OTP. Any VM with 2 GB or more works without swap.

1. Create a `VM.Standard.A1.Flex` instance (2 OCPU, 12 GB, Ubuntu). Open port 8080 (or 443, see step 4) in the
   subnet's security list **and** in the VM firewall (`sudo iptables -I INPUT -p tcp --dport 8080 -j ACCEPT`).
2. On the VM: install Docker, `zstd`, `git` and `python3`, then
   ```sh
   git clone https://github.com/fddemarco/just-transit && cd just-transit
   infra/otp/scripts/download-graph.sh
   docker compose up -d otp              # OTP_HEAP defaults to 512m; 450m on a 1 GB VM, ~2.5g for an AMBA graph
   ```
3. After a new graph is published (see "How the graph gets rebuilt"), refresh it on the VM:
   ```sh
   cd ~/just-transit && git pull -q && infra/otp/scripts/download-graph.sh && docker compose up -d --force-recreate otp
   ```
   Graphs are rebuilt at most every ~180 days, so a monthly cron line with the same command is plenty.
4. Optional but recommended: put Caddy in front for HTTPS (`caddy reverse-proxy --from otp.example.com --to :8080`)
   and use the `https://` URL as `OTP_URL`. Vercel can also call plain `http://<vm-ip>:8080`.

Oracle may reclaim an Always Free instance that stays idle (CPU, network and memory all under 20% for 7 days). OTP's
memory use keeps it above that line.

### Web app on Vercel

1. Import the repo in Vercel and set **Root Directory** to `apps/web`. The framework (SvelteKit) and pnpm are detected.
2. Add the environment variable `OTP_URL` = `http://<vm-ip>:8080` (or your HTTPS URL), for Production and Preview.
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
