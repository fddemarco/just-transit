# just transit

An open trip planner for the City of Buenos Aires (CABA): colectivo, subte, tren, premetro, bike and walking.
Every preference is visible and editable. Every route that gets dropped is still shown, together with the reason.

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

CI workflows never modify the repository: they publish release assets only, and only on published releases. See [CLAUDE.md](CLAUDE.md).
