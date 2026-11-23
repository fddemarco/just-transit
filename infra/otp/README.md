# OTP routing service

OpenTripPlanner **pinned by tag and digest in `OTP_IMAGE`** (change it with `scripts/pin-otp.sh <version>`). The same image builds and serves, because graph files only load in the exact
version that wrote them. When upgrading, also replace `packages/core/test/otp-<ver>.schema.graphqls` and run the core tests.

| Step | Script | Notes |
|---|---|---|
| OSM: Geofabrik Argentina → AMBA bbox clip | `scripts/fetch-osm.sh` | osmium runs in a throwaway Debian container |
| Street graph: OSM → `streetGraph.obj` | `scripts/build-street.sh` | ~1 min, ~2 GB RAM, ~80 MB |
| Transit graph: + GTFS → `graph.obj` | `scripts/build-transit.sh` | needs the API Transporte credentials |
| Fetch the CI-built `graph.obj` | `scripts/download-graph.sh` | on the serving host |
| Serve `graph.obj` | `scripts/serve.sh` (`--load --serve`) | `:8080/otp/gtfs/v1`; only this step mounts `router-config.json` |

Local setup: `cp .env.example .env` and fill in the API Transporte credentials. Requires Docker.

## Operator timetables (`timetables/`)
Belgrano Norte (Ferrovías) and Urquiza (Metrovías) have no GTFS anywhere, so their GTFS is parsed from the operators'
timetable PDFs and **committed** under `timetables/gtfs/<LINE>/`. The build only packs it (`pack.py` → `timetables-gtfs.zip`,
feedId `TT`), so CI doesn't depend on the operator sites (Metrovías returns 403 to scripts) or on poppler.

When an operator publishes a new timetable:
1. Download the PDF in a browser (links in `timetables/lines.json` → `source`).
2. Run `python3 -I infra/otp/timetables/pdf2gtfs.py <LINE> <file.pdf>` (needs `pdftotext` from poppler-utils).
3. Update `source.pdf`, `source.title` and `source.valid_from`, plus the page map if the page layout changed.
4. Review the `gtfs/<LINE>/` diff and commit.

The parser is strict: column/row counts must match the stop list, and every trip must run forward in time, so a layout
change or a typo fails the run. Typos in the source PDF go in `corrections` in `lines.json`. A correction only applies
while the cell still holds the wrong value, and one that no longer matches fails the run. Stops and their order come
from the OSM route relations in `osm_relation`.
Not modeled: holiday exceptions. Sunday service also runs on holidays, and per-trip footnotes such as Urquiza's
"# feriados no corre" are ignored.

## CI build (GitHub Actions)
`.github/workflows/otp-graph.yml` rebuilds the whole graph (fresh OSM + GTFS) on a weekly cron, on manual dispatch, and on pushes
that touch the OTP config. It publishes `graph.obj.zst` to the release `otp-graph-<version>`, which has a public URL, never
expires, and is free on a public repo. Workflow artifacts would expire and need a token to download. Bumping the version in `OTP_IMAGE`
creates a new release automatically, so a server never loads a graph written by another version.

Repo setup: secrets `APITRANSPORTE_CLIENT_ID` and `APITRANSPORTE_CLIENT_SECRET`, plus the optional variable `TRENES_GTFS_URL` (it overrides the rolled 2020 train feed).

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
- [ ] Replace the rolled 2020 Trenes Argentinos lines with `timetables/` lines parsed from the argentina.gob.ar PDFs, one
      line at a time (Roca first). Each one also needs its stops removed from the TRE feed.
- [ ] Measure the transit build and serving RAM with real GTFS, then choose the serving host. Trains only: ~1 GB serving.
- [ ] Check that `itineraryFilterDebugProfile: LIMIT_TO_SEARCH_WINDOW` works with `after` paging, and that multiple
      access modes (`[WALK, BICYCLE_PARKING]`) return both kinds of itineraries.
