# Data sources

Every piece of outside data the app or its builds use: where it comes from, its license or terms, and where it is
used. Most of it is published by the Government of the City of Buenos Aires (GCBA) or comes from OpenStreetMap.

If you add a source, add it here, and add its credit to the map's attribution when its license asks for one
(`customAttribution` in `apps/web/src/lib/components/MapView.svelte`).

## Summary

| Data | Source | License / terms | Used in |
|---|---|---|---|
| Bus (colectivo) timetables | GCBA: API Transporte, falling back to BA Data | API Transporte terms; BA Data copy CC BY 2.5 AR | OTP graph (`fetch-gtfs.sh`) |
| Subte and premetro timetables | GCBA (SBASE): API Transporte, falling back to BA Data | API Transporte terms; BA Data copy CC BY 2.5 AR | OTP graph |
| Train timetables (2020 feed) | Trenes Argentinos feed, copy on BA Data | CC BY 2.5 AR | OTP graph (only Mitre's J. L. Suárez branch still comes from it) |
| Train timetables (current) | Operators' timetable PDFs, parsed into GTFS | Public timetables; no license stated | `infra/otp/timetables/gtfs/` (committed) |
| Station locations and order | OpenStreetMap route relations | ODbL 1.0 | `infra/otp/timetables/lines.json` |
| Feed mirrors | Mobility Database archives | Same as the City feeds they copy | Fallback downloads in `fetch-gtfs.sh` |
| Ecobici bike share | GCBA: API Transporte (GBFS) | API Transporte terms | OTP updater (`router-config.json`), only with credentials |
| Streets and paths | OpenStreetMap via Geofabrik (or openstreetmap.fr) | ODbL 1.0 | OTP graph (`fetch-osm.sh`) |
| Crime and road injuries | GCBA: "Delitos" (Mapa del Delito) on BA Data | CC BY 2.5 AR | Street-safety grid, hotspots layer |
| Address search (CABA) | GCBA: USIG `normalizar` service | GCBA public service | `/api/geocode` |
| Place search (landmarks) | Photon by Komoot, built on OpenStreetMap | ODbL 1.0 (data); public API, fair use | `/api/geocode` |
| Map tiles, style, labels | OpenFreeMap "Positron" (OpenMapTiles schema, OpenStreetMap data) | ODbL 1.0 (data), credits in the map | Base map |
| Fares | News reports of the Dec 2026 fare tables | Facts, cited by URL | Fare estimates (`packages/core/src/paint/fare.ts`) |
| Fonts | Atkinson Hyperlegible Next, Barlow Condensed (via Fontsource) | SIL Open Font License 1.1 | Whole UI |
| Icons, logo | Drawn for this project | Same as this repository | UI, `docs/brand/` |
| Demo data | Synthetic, made up for this project | Same as this repository | `OTP_URL=fixture`, end-to-end tests |

## Transit timetables (GTFS)

The routing graph is built by OpenTripPlanner from GTFS feeds. `infra/otp/scripts/fetch-gtfs.sh` downloads them, and
`infra/otp/README.md` has the details.

### Buses and subte: API Transporte, or the City's open-data copies

- **Primary: [API Transporte](https://apitransporte.buenosaires.gob.ar)** (GCBA), endpoints `colectivos/feed-gtfs` and
  `subtes/feed-gtfs`. Current timetables. It needs a free registration (`APITRANSPORTE_CLIENT_ID` and
  `APITRANSPORTE_CLIENT_SECRET`), and its use is subject to the service's terms. We never got credentials, so the
  published graph has been built from the fallback so far.
- **Fallback: [BA Data](https://data.buenosaires.gob.ar)**, the City's open-data portal (`cdn.buenosaires.gob.ar`):
  `colectivos-gtfs.zip` (a Sep–Dec 2019 timetable) and `subte-gtfs-zip.zip` (a 2024 snapshot). License
  **CC BY 2.5 AR**, credit "Buenos Aires Data" / GCBA. No sign-up. These timetables are old, so
  `roll-gtfs-calendar.py` replays them on current dates, marks the feed as rolled, and the app labels those legs as
  approximate times.
- **Mirrors, tried in order if the City CDN fails:** this repository's `data-mirror` release (the inputs as last
  downloaded by a release build), then [Mobility Database](https://mobilitydatabase.org)'s archived copies of the same
  City feeds (`mdb-1220` for buses, `mdb-6` for the subte).

Considered and rejected as fallbacks: the national `recorridos-de-servicios-de-colectivos-amba` dataset (route lines as
KML only, no stops or schedules), Moovit and Google Maps (their terms forbid reuse, and their APIs are paid), and
Transitland (a mirror of the same City feeds).

### Trains

No current open GTFS exists for the commuter trains (checked 2026-11). Two sources fill the gap:

- **Operator timetable PDFs**, parsed into GTFS by `infra/otp/timetables/pdf2gtfs.py` and committed under
  `infra/otp/timetables/gtfs/<LINE>/` (packed as feed `TT`). Each source PDF is listed with its URL, title and validity
  date in `infra/otp/timetables/lines.json`:
  - Belgrano Norte: Ferrovías ([trenbelgranonorte.com.ar](https://www.trenbelgranonorte.com.ar)).
  - Urquiza: Metrovías ([metrovias.com.ar](https://metrovias.com.ar)).
  - Roca, Sarmiento, Mitre, San Martín, Belgrano Sur and Tren de la Costa: Trenes Argentinos, published on
    [argentina.gob.ar](https://www.argentina.gob.ar).

  These are public timetables. The PDFs state no license, so the derived GTFS cites them as its source rather than
  claiming one.
- **The 2020 Trenes Argentinos feed**, as copied on BA Data (`trenes-gtfs.zip`, CC BY 2.5 AR). A Feb–Apr 2020 timetable,
  rolled onto current dates and shown as approximate. `pack.py` removes every route it replaces with a parsed PDF, so
  today only Mitre's Retiro–J. L. Suárez / Bmé. Mitre branch still comes from it (its page refuses scripted downloads).

Station names, coordinates and order for the parsed lines come from **OpenStreetMap route relations**
(`osm_relation` / `stations_from` in `lines.json`), under the ODbL.

### Bike share

The Ecobici GBFS feed from API Transporte (`ecobici/gbfs/...`, configured in `infra/otp/router-config.json`) is only
used when API Transporte credentials are set. Without them, `serve.sh` drops the updater and there is no bike share.

## Streets: OpenStreetMap

`infra/otp/scripts/fetch-osm.sh` downloads **[Geofabrik](https://download.geofabrik.de)'s Argentina extract**
(`argentina-latest.osm.pbf`), falling back to **[openstreetmap.fr](https://download.openstreetmap.fr)**'s copy, then to
the AMBA clip kept in the `data-mirror` release. It is clipped with osmium to the AMBA box and then to the graph area
(CABA plus about 1.5 km). OpenStreetMap data is © OpenStreetMap contributors, licensed under the
[Open Database License (ODbL) 1.0](https://www.openstreetmap.org/copyright). The published graph and the `data-mirror`
release are derived databases under the same license.

## Street safety: crime and road injuries

`infra/safety/fetch_delitos.py` downloads the City's **"Delitos" dataset (Mapa del Delito, Ministerio de Seguridad)**
for the two most recent years from BA Data, through its CKAN API (package `delitos`). `infra/safety/build_grid.py`
turns it into a grid of about 165 m cells with daytime crime, nighttime crime and road injuries, each relative to the
city's typical cell. License **CC BY 2.5 AR** (GCBA). The grid's own metadata names the source, years and license.

- The `safety-grid` workflow publishes the grid as the `safety-grid` release asset. `/api/safety-grid` serves it, and
  falls back to the copy bundled at `apps/web/static/safety/caba-grid.json` (2024–2025 data).
- It drives the safety part of painted-route suggestions (`packages/core/src/paint/safety.ts`) and the crime hotspots
  map layer.
- Optional inputs that the build supports but the published grid doesn't use: the City's road-crash dataset
  (Observatorio de Movilidad y Seguridad Vial, `--siniestros`) and per-barrio scores (`--barrios`, read from
  `infra/safety/barrios.csv` if one is committed). Road injuries currently come from the "Delitos" dataset itself.

## Address and place search

`apps/web/src/lib/server/geocode.ts` queries two services from the server:

- **[USIG](https://servicios.usig.buenosaires.gob.ar/normalizar/)** (GCBA), the City's address normalizer: best for
  CABA street addresses.
- **[Photon](https://photon.komoot.io)** by Komoot: places, stations and landmarks USIG doesn't know. Its results are
  OpenStreetMap data (ODbL). The public instance is a free, fair-use service, so requests are limited to the graph area
  and send an identifying User-Agent.

## Map

- **Tiles and style:** [OpenFreeMap](https://openfreemap.org)'s "Positron" style
  (`https://tiles.openfreemap.org/styles/positron`), rendered by MapLibre GL JS. The tiles follow the
  [OpenMapTiles](https://openmaptiles.org) schema and are built from OpenStreetMap data. The style carries its own
  OpenFreeMap, OpenMapTiles and OpenStreetMap credits, which MapLibre shows in the attribution control. The fonts for
  map labels are whatever the style points to, served by OpenFreeMap as well.
- **Our credit:** the map's attribution control adds
  "Transit data © GCBA · Buenos Aires Data (CC BY 2.5 AR)".
- **Your location:** the browser's Geolocation API, on request only. It stays in the browser.

## Fares

The fare estimates in `packages/core/src/paint/fare.ts` (buses by distance, CABA and Province lines, subte, premetro,
trains by section, and the Red SUBE transfer discount) were typed in from news reports of the December 2026 fare
tables. The articles are listed in the `sources` field of that file. These are facts, not copied content. They go out
of date with every fare increase.

## Fonts and icons

- **[Atkinson Hyperlegible Next](https://www.brailleinstitute.org/freefont/)** (Braille Institute) and
  **[Barlow Condensed](https://github.com/jpt/barlow)** (Jeremy Tribby), both under the
  [SIL Open Font License 1.1](https://openfontlicense.org). They are installed from npm through
  [Fontsource](https://fontsource.org) and bundled into the app, so the browser never calls a font CDN.
- The icons (`apps/web/src/lib/client/icons.ts`), logo and favicon were drawn for this project.

## Demo data

`OTP_URL=fixture` makes the app answer from `apps/web/src/lib/server/fixture.ts` and `fixture-lines.ts`: synthetic
trips and lines, not real timetables. The end-to-end tests use it.

## Not data, but worth knowing

The software that turns this data into answers is also third-party: OpenTripPlanner 2.10 (LGPL-3.0) for routing, and
MapLibre GL JS (BSD-3-Clause) for the map. Their licenses are in their own projects.
