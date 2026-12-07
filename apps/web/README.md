# web — SvelteKit 3 (Svelte 5) on Cloud Run

- `pnpm dev`: with `OTP_URL=fixture` in `.env.local`, it serves synthetic demo routes (shown with a "Demo data" banner).
- `pnpm check`: svelte-check + TypeScript.
- `pnpm test:e2e`: Playwright against the dev server. Set `E2E_PROD=1` to run against a production build.

Pages render in the browser only (`ssr = false`), because preferences live in localStorage. The API endpoints
`/api/plan`, `/api/lines` and `/api/geocode` are served by the same Node server (`adapter-node`; container: `Dockerfile`, deployed by `infra/gcp`). Filtering, ranking and grouping run client-side in
`@just-transit/core`, so relaxing a limit or changing the sort order never re-queries OTP.
