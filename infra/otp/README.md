# OTP routing service

OpenTripPlanner **pinned in `OTP_VERSION`**. The same image builds and serves, because graph files only load in the exact
version that wrote them. When upgrading, also replace `packages/core/test/otp-<ver>.schema.graphqls` and run the core tests.

| Step | Script | Where / how often |
|---|---|---|
| Street graph: OSM → `streetGraph.obj` | `scripts/build-street.sh` | laptop, occasionally (slow, RAM-heavy) |
| Transit graph: + GTFS → `graph.obj` | `scripts/build-transit.sh` | daily (CI/cron), fast |
| Serve `graph.obj` | `scripts/serve.sh` (`--load --serve`) | always-on host, `:8080/otp/gtfs/v1` |

Setup: `cp .env.example .env` and fill in API Transporte credentials. Requires Docker.

## Open items for the data spike
- [ ] Confirm the BBBike `BuenosAires` extract covers every AMBA partido we need. If it doesn't, clip from Geofabrik with osmium.
- [ ] Confirm the train GTFS source (`TRENES_GTFS_URL`), and that premetro is `route_type` 0 (TRAM) in the subte feed.
- [ ] Confirm the Ecobici GBFS discovery URL in `router-config.json`. API Transporte serves GBFS under `/ecobici/gbfs/...`.
- [ ] Measure build RAM/time and serving RAM (the WSL box has ~7 GB, so the heap is 6 g), then choose the serving host.
- [ ] Check that `itineraryFilterDebugProfile: LIMIT_TO_SEARCH_WINDOW` works with `after` paging, and that multiple
      access modes (`[WALK, BICYCLE_PARKING]`) return both kinds of itineraries.
