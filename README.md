<img src="docs/brand/logo.svg" width="56" align="left" alt="">

# just transit

[![test](https://github.com/fddemarco/just-transit/actions/workflows/test.yml/badge.svg?event=pull_request)](https://github.com/fddemarco/just-transit/actions/workflows/test.yml)
[![otp-graph](https://github.com/fddemarco/just-transit/actions/workflows/otp-graph.yml/badge.svg?event=release)](https://github.com/fddemarco/just-transit/actions/workflows/otp-graph.yml)
[![safety-grid](https://github.com/fddemarco/just-transit/actions/workflows/safety-grid.yml/badge.svg?event=release)](https://github.com/fddemarco/just-transit/actions/workflows/safety-grid.yml)
[![infra](https://github.com/fddemarco/just-transit/actions/workflows/infra.yml/badge.svg?event=release)](https://github.com/fddemarco/just-transit/actions/workflows/infra.yml)
[![infra-check](https://github.com/fddemarco/just-transit/actions/workflows/infra-check.yml/badge.svg?event=pull_request)](https://github.com/fddemarco/just-transit/actions/workflows/infra-check.yml)
[![web-image-check](https://github.com/fddemarco/just-transit/actions/workflows/web-image-check.yml/badge.svg?event=pull_request)](https://github.com/fddemarco/just-transit/actions/workflows/web-image-check.yml)

An open trip planner for the City of Buenos Aires (CABA): colectivo, subte, tren, premetro, bike and walking.
Every preference is visible and editable. Every route that gets dropped is still shown, together with the reason.

![Results for Obelisco to Plaza Italia: ranked options on the left, routes drawn on the map](docs/brand/screenshot.png)

| Path | What |
|---|---|
| `packages/core` | Pure TS: prefs schema, user-declared unavailability, prefs → OTP query, rules/ranking/grouping. Tests validate against the pinned OTP GraphQL schema. |
| `apps/web` | SvelteKit 3 UI and API endpoints (Node server on Cloud Run). |
| `infra/otp` | OpenTripPlanner 2.10: two-stage graph build (street graph on a laptop, occasionally; transit graph daily) and serving. |

```sh
pnpm install
pnpm test            # core unit tests
pnpm check           # types
pnpm dev             # http://localhost:5173 (OTP_URL=fixture → demo data)
pnpm test:e2e
```

## CI

| Workflow | Runs on | Does |
|---|---|---|
| `test` | every pull request | Type checks, core unit tests and the Playwright end-to-end suite against demo data. |
| `otp-graph` | published release, manual dry run | Rebuilds the OTP graph when it is missing, stale or built from other inputs; publishes it as a release asset. |
| `safety-grid` | published release, manual dry run | Rebuilds the street-safety grid every 180 days; publishes it as a release asset. |
| `infra` | published release, manual | Applies the GCP deployment. Manual `pause` / `clear-all` turn it off (project ID as confirmation). |
| `infra-check` | pull requests touching `infra/gcp` | Validates the infrastructure config. |
| `web-image-check` | pull requests touching the web image or dependencies | Builds the web container. |

The release badges show the last release run; the check badges show the last pull-request run.
CI workflows never modify the repository: they publish release assets only, and only on published releases. See [CLAUDE.md](CLAUDE.md).
Deploying and verifying: [docs/DEPLOY.md](docs/DEPLOY.md).

## Data and learnings

Every data source, with its license and where it is used: [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).
This is a learning experiment; what went wrong and what we would do again: [docs/LEARNINGS.md](docs/LEARNINGS.md).

## Look and feel

The identity is the colectivo's windshield sign: ink on signal yellow, condensed numerals, and quiet grey chrome so the
map and the line colors carry the color. Palette, type and rules: [docs/STYLE.md](docs/STYLE.md).
