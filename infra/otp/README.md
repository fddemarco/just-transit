# OTP routing service

OpenTripPlanner **pinned by tag and digest in `OTP_IMAGE`** (change it with `scripts/pin-otp.sh <version>`). The same image builds and serves, because graph files only load in the exact
version that wrote them. When upgrading, also replace `packages/core/test/otp-<ver>.schema.graphqls` and run the core tests.

| Step | Script | Notes |
|---|---|---|
| OSM: Geofabrik Argentina → AMBA clip → graph area (`GRAPH_BBOX`) | `scripts/fetch-osm.sh` | osmium runs in a throwaway Debian container |
| Street graph: OSM → `streetGraph.obj` | `scripts/build-street.sh` | CABA: ~15 s, ~1.5 GB RAM, ~21 MB |
| Transit graph: + GTFS (cropped to `GRAPH_BBOX`) → `graph.obj` | `scripts/build-transit.sh` | API Transporte credentials optional (see below) |
| Fetch the CI-built `graph.obj` | `scripts/download-graph.sh` | on the serving host |
| Serve `graph.obj` | `scripts/serve.sh` (`--load --serve`) | `:8080/otp/gtfs/v1`; only this step mounts `router-config.json` |

## Area: CABA by default
The graph covers CABA plus ~1.5 km (`GRAPH_BBOX` in `scripts/_common.sh`, `-58.55,-34.72,-58.32,-34.51`), so it fits a
small host. Both the streets and the timetables are cropped: the bus feed is most of the graph, so cropping only OSM
barely helps. `scripts/clip-gtfs.py` keeps each trip's longest run of stops inside the box. Trips that start or end
outside it get OTP's `OUTSIDE_BOUNDS` (the app says the trip is outside the covered area), and trips just past the edge
can be slower than on an AMBA graph, because the lines beyond the box are gone. Measured 2026-12 (OTP 2.10, open-data
feeds, one query at a time):

| Graph | graph.obj / .zst | Live heap | Smallest working `-Xmx` | Resident | Trips inside CABA (median / max) |
|---|---|---|---|---|---|
| AMBA (`GRAPH_BBOX=-59.3,-35.2,-57.8,-34.1`) | 540 / 110 MB | 1.44 GB | 2 GB | 2.3 GB | 1.1 s / 2.9 s |
| CABA | 259 / 41 MB | 0.78 GB | 1 GB | 1.25 GB | 0.76 s / 1.7 s |
| CABA + merged trips + 15-min transfers | 125 MB | 0.52 GB | 700 MB | 0.91 GB | 0.65 s / 1.4 s |
| … + bus runs as frequencies (default) | 87 MB | 0.30 GB | 400 MB (G1) | 0.60–0.71 GB | 0.6 s / 1.1 s |

Two more cuts, both in the default build:
- `scripts/dedupe-gtfs.py` merges trips that only differ in their service days (the bus feed lists the same run once per
  day type) into one trip on the union of their dates. Lossless: 321k → 207k bus trips, same results.
- `build-config.json` sets `maxTransferDuration` to 15 min (OTP's default is 30). OTP precomputes a walk between every
  pair of stops within that time, with its street path: 961k walks at 30 min, and most of the heap. So a walk between two
  rides is now at most ~1.2 km (15 min at OTP's 1.33 m/s); the walks to the first stop and from the last are not
  affected. Weekday, Saturday and Sunday test trips gave the same best times.

- `scripts/freq-gtfs.py` stores each run of 3+ identical bus trips at a constant headway as one template trip plus a
  `frequencies.txt` row with `exact_times=1`, so every departure keeps its exact time: 207k → 30k bus trips plus 17k
  runs. OTP 2.10 keeps frequencies compact (it doesn't expand them back): live heap 0.52 → 0.30 GB. OTP's `nextLegs`
  skips frequency departures, so each template's `trip_short_name` carries `headway:<seconds>`, which the app reads
  (`HEADWAY_PREFIX` in `packages/core/src/plan/normalize.ts`) to show "every N min" on bus legs. Of 21 test searches
  (weekday, Saturday, Sunday), 20 gave the same best time and one Saturday trip came out 1 min slower.

Measured "resident" includes the JVM's ~150 MB beyond the heap (metaspace ~46 MB, G1 ~50 MB, code cache ~25 MB). Capping
metaspace, code cache, thread stacks and compiler threads saved almost nothing, and class data sharing only covers the
13 MB of JDK classes, so `compose.yaml` only sets the heap and forces G1.

Not adopted: merging branches of a line whose stops are identical inside the box (1,514 → 1,068 patterns, but only
10 MB less heap, and saved line preferences point at branch ids), and dropping shapes (~7 MB; straight lines on the map).

A one-week timetable window instead of 200 days saved only ~0.16 GB more on CABA (0.62 GB live) and would make the
app map every date onto the build week, so it was not adopted.

Local setup: `cp .env.example .env` and, if you have them, fill in the API Transporte credentials. Requires Docker.

## Without API Transporte (open-data fallback)
API Transporte needs registration. Without credentials (or when the API fails, or with `TRANSIT_SOURCE=open`),
`fetch-gtfs.sh` uses the City's own open-data copies on BA Data instead: no sign-up, CC BY 2.5 AR (credit
"Buenos Aires Data" / GCBA). Like the train feed, they are older timetables, rolled onto current dates by
`roll-gtfs-calendar.py`, which marks `feed_info.feed_version` with `+rolled-<N>w`. The plan query reads the
served feeds' versions, so the app flags those legs as approximate times with no config.

| Feed | API Transporte | Fallback (BA Data) | Override |
|---|---|---|---|
| Buses (`COL`) | `colectivos/feed-gtfs`, current | `colectivos-gtfs.zip`, Sep–Dec 2019 timetable | `COLECTIVOS_GTFS_URL` |
| Subte (`SUB`) | `subtes/feed-gtfs`, current | `subte-gtfs-zip.zip`, 2024 snapshot | `SUBTES_GTFS_URL` |
| Ecobici (GBFS) | `ecobici/gbfs/...`, live | none: `serve.sh` drops the updater, so no bike share | |

Rejected as fallbacks: the national `recorridos-de-servicios-de-colectivos-amba` dataset (route lines as KML only,
no stops or schedules), Moovit and Google Maps (terms forbid reuse; paid APIs), and Mobility Database / Transitland
(mirrors of the same City feeds). Old bus timetables mean some lines may have changed route or number since 2019.

## Operator timetables (`timetables/`)
Commuter trains have no current open GTFS, so it is parsed from the operators' timetable PDFs: Belgrano Norte
(Ferrovías), Urquiza (Metrovías), and the Trenes Argentinos lines Roca, Sarmiento, Mitre, San Martín, Belgrano Sur and
Tren de la Costa. The GTFS is
**committed** under `timetables/gtfs/<LINE>/`. The build only packs it (`pack.py` → `timetables-gtfs.zip`, feedId `TT`),
so CI doesn't depend on the operator sites (Metrovías returns 403 to scripts) or on poppler. `pack.py` also removes the 2020
TRE routes listed under `replaces`, so a branch is never served twice. Only Mitre's Retiro–J. L. Suárez / Bmé. Mitre
still comes from TRE, and it stays labeled approximate. Its timetable page refuses scripted access (403), so download
that PDF in a browser, add it as a `MITRE` source, and add TRE routes 7 and 9 to `replaces`.
Suspended services are removed, not replaced: Cañuelas–Lobos (Roca), Tomás Jofré–Mercedes (Belgrano Sur). Services
limited for works are parsed as printed: Merlo–Las Heras (Sarmiento), Victoria–Los Cardales (Mitre).

When an operator publishes a new timetable:
1. Download every PDF of the line in a browser (`sources` in `timetables/lines.json`). Trains are merged across a line's
   PDFs by train number, so all of them are needed.
2. Run `python3 -I infra/otp/timetables/pdf2gtfs.py <LINE> <source>=<file.pdf> ...`. A line with a single source takes
   just the file. Needs `pdftotext` from poppler-utils.
3. Update the sources' `pdf`, `title` and `valid_from`, plus the page map and patterns if a layout changed.
4. Review the `gtfs/<LINE>/` diff and commit.

A page holds one or more tables, and each has a `pattern`: its stations in column order. Several day types stacked on
one page are split into `bands` by a heading phrase, e.g. "Trenes a Merlo". Pattern entries starting with `-` are
columns that aren't stops, such as a connection to Retiro. Day types: weekday, saturday, sunday, monday_saturday,
weekend, daily. Patterns leave out columns
that never have times, such as stations closed for works. The parser is strict: column/row counts must match the
patterns, every trip must run forward in time, and a train printed in several tables or PDFs must have the same times
at the stops they share. So a layout change or a typo fails the run. Typos in the source PDF go in `corrections` in `lines.json`. A correction only applies
while the cell still holds the wrong value, and one that no longer matches fails the run. Stops and their order come
from the OSM route relations in `osm_relation`.
Not modeled: holiday exceptions. Sunday service also runs on holidays, and per-trip footnotes such as Urquiza's
"# feriados no corre" are ignored.

## CI build (GitHub Actions)
`.github/workflows/otp-graph.yml` rebuilds the whole graph (fresh OSM + GTFS) only when an app release is published, and
only if the graph published for the pinned OTP version is missing, older than 180 days (`MAX_AGE_DAYS`), or built from
different inputs: `infra/ci/inputs-fingerprint.sh` hashes the build config, the fetch/crop/build scripts and the committed
timetables, and the build publishes that hash as `graph.inputs` next to the graph. Pushes and
pull requests never build. A manual run (with `force` to skip the age check) is a dry run: it builds and checks but
publishes nothing. Only a release publishes `graph.obj.zst` to the release `otp-graph-<version>` (public URL, never
expires, free on a public repo) and refreshes the `data-mirror` assets. Bumping `OTP_IMAGE` makes the next release build,
since no graph exists yet for the new version, and a server never loads a graph written by another version.

A newer run cancels an older run's `build` job; the `publish` job runs in its own concurrency group that is never
cancelled by a newer run, and `scripts/publish-asset.sh` uploads to `<name>.partial` and swaps it in only when complete,
so a cancelled run never leaves a half-uploaded `graph.obj.zst`.

Downloads go through `download()` in `scripts/_common.sh`: a HEAD request checks byte-range support and ETag /
Last-Modified; an unchanged file is reused from `data/cache` (kept between runs by `actions/cache`); otherwise aria2c
fetches it in 8 parallel chunks (curl in one stream if the server has no ranges), resuming after a cut-off and falling
back to this repo's `data-mirror` release (the inputs as last downloaded, refreshed by every release build) and then Mobility
Database's copies if the City CDN keeps failing. OSM falls back to openstreetmap.fr, then to the mirrored AMBA clip (cropped to `GRAPH_BBOX` like a fresh one). The City CDN supports byte ranges: the 200 MB bus feed takes ~80 s.

Repo setup (all optional): secrets `APITRANSPORTE_CLIENT_ID` and `APITRANSPORTE_CLIENT_SECRET` (without them the build uses the open-data fallback), and the variables `TRENES_GTFS_URL`, `COLECTIVOS_GTFS_URL`, `SUBTES_GTFS_URL` (override the open-data feeds).

## Open items for the data spike
- [x] BBBike `BuenosAires` stops at -58.85/-34.85 (it misses La Plata, Pilar, Luján…), so we switched to a Geofabrik clip of -59.3,-35.2,-57.8,-34.1.
- [x] Train GTFS: no current public feed exists. We use the City's copy of the Feb–Apr 2020 Trenes Argentinos feed (no Urquiza or
      Belgrano Norte), rolled forward by whole weeks with `scripts/roll-gtfs-calendar.py`, and its legs are shown as approximate.
      Real fix: request the current feed from Trenes Argentinos / Ministerio de Transporte (Ley 27.275).
- [ ] Confirm that premetro is `route_type` 0 (TRAM) in the subte feed.
- [ ] Confirm the Ecobici GBFS discovery URL in `router-config.json`. API Transporte serves GBFS under `/ecobici/gbfs/...`.
- [x] Street build measured: 42 s, ~2 GB peak, 82 MB. Graph builds moved to GitHub Actions.
- [x] Belgrano Norte and Urquiza: GTFS built from the operator PDFs (`timetables/`). Checked end to end in OTP: planned trips
      match the PDFs.
- [x] Roca core branches (La Plata, Glew/Korn, Ezeiza/Cañuelas, Bosques/Gutiérrez) parsed from the 26/10/2026 PDFs, and
      their 2020 TRE routes removed. Checked end to end in OTP.
- [x] All Roca, Sarmiento, Mitre (except J. L. Suárez / Bmé. Mitre), San Martín, Belgrano Sur and Tren de la Costa
      services parsed from the current PDFs. Checked end to end in OTP: one planned trip per line. Trains-only graph: ~1 GB
      serving.
- [ ] Mitre Retiro–J. L. Suárez / Bmé. Mitre PDF (page blocked for scripts; download it by hand).
- [ ] Holidays: Sunday service stands in, and per-trip footnotes / "días no laborables" pages are ignored.
- [x] Measure the transit build and serving RAM with real GTFS. AMBA: 2.3 GB resident; cropped to CABA: 1.25 GB (see "Area").
- [ ] Check that `itineraryFilterDebugProfile: LIMIT_TO_SEARCH_WINDOW` works with `after` paging, and that multiple
      access modes (`[WALK, BICYCLE_PARKING]`) return both kinds of itineraries.
