# OTP routing service

OpenTripPlanner **pinned in `OTP_VERSION`**. The same image builds and serves, because graph files only load in the exact
version that wrote them. When upgrading, also replace `packages/core/test/otp-<ver>.schema.graphqls` and run the core tests.

| Step | Script | Notes |
|---|---|---|
| OSM: Geofabrik Argentina → AMBA bbox clip | `scripts/fetch-osm.sh` | osmium runs in a throwaway Debian container |
| Street graph: OSM → `streetGraph.obj` | `scripts/build-street.sh` | ~1 min, ~2 GB RAM, ~80 MB |
| Transit graph: + GTFS → `graph.obj` | `scripts/build-transit.sh` | needs the API Transporte credentials |
| Fetch the CI-built `graph.obj` | `scripts/download-graph.sh` | on the serving host |
| Serve `graph.obj` | `scripts/serve.sh` (`--load --serve`) | `:8080/otp/gtfs/v1`; only this step mounts `router-config.json` |

Local setup: `cp .env.example .env` and fill in the API Transporte credentials. Requires Docker.

## CI build (GitHub Actions)
`.github/workflows/otp-graph.yml` rebuilds the whole graph (fresh OSM + GTFS) on a weekly cron, on manual dispatch, and on pushes
that touch the OTP config. It publishes `graph.obj.zst` to the release `otp-graph-<OTP_VERSION>`, which has a public URL, never
expires, and is free on a public repo. Workflow artifacts would expire and need a token to download. Bumping `OTP_VERSION`
creates a new release automatically, so a server never loads a graph written by another version.

Repo setup: secrets `APITRANSPORTE_CLIENT_ID` and `APITRANSPORTE_CLIENT_SECRET`, plus the optional variable `TRENES_GTFS_URL`.

## Open items for the data spike
- [x] BBBike `BuenosAires` stops at -58.85/-34.85 (it misses La Plata, Pilar, Luján…), so we switched to a Geofabrik clip of -59.3,-35.2,-57.8,-34.1.
- [ ] Confirm the train GTFS source (`TRENES_GTFS_URL`), and that premetro is `route_type` 0 (TRAM) in the subte feed.
- [ ] Confirm the Ecobici GBFS discovery URL in `router-config.json`. API Transporte serves GBFS under `/ecobici/gbfs/...`.
- [x] Street build measured: 42 s, ~2 GB peak, 82 MB. Graph builds moved to GitHub Actions.
- [ ] Measure the transit build and serving RAM with real GTFS, then choose the serving host.
- [ ] Check that `itineraryFilterDebugProfile: LIMIT_TO_SEARCH_WINDOW` works with `after` paging, and that multiple
      access modes (`[WALK, BICYCLE_PARKING]`) return both kinds of itineraries.
