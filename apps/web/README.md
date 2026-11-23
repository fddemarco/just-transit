# web — SvelteKit 3 (Svelte 5) on Vercel

- `pnpm dev`: with `OTP_URL=fixture` in `.env.local`, it serves synthetic demo routes (shown with a "Datos de ejemplo" banner).
- `pnpm check`: svelte-check + TypeScript.
- `pnpm test:e2e`: Playwright against the dev server. Set `E2E_PROD=1` to run against a production build.

Pages render in the browser only (`ssr = false`), because preferences live in localStorage. The API endpoints
`/api/plan`, `/api/lines` and `/api/geocode` run as Vercel Functions. Filtering, ranking and grouping run client-side in
`@just-transit/core`, so relaxing a limit or changing the sort order never re-queries OTP.
