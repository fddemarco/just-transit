import { defineEnvVars } from '@sveltejs/kit/env';
import { z } from 'zod';

export const variables = defineEnvVars({
	/**
	 * Base URL of the OTP 2.10 server (no path), e.g. http://localhost:8080.
	 * "fixture" serves synthetic demo data (flagged in every response) for UI work before the
	 * graph exists. Unset → plan requests fail with a clear 503; never a silent fallback.
	 */
	OTP_URL: { schema: z.string().optional() },
	/**
	 * Set both when OTP_URL is the IAM-protected Cloud Run gateway (infra/gcp; `terraform output vercel_env`): requests
	 * then carry a Google ID token minted from the Function's Vercel OIDC token. No secret involved. Unset → plain
	 * requests (local OTP).
	 * GCP_WORKLOAD_IDENTITY_PROVIDER: projects/<number>/locations/global/workloadIdentityPools/vercel/providers/vercel
	 */
	GCP_WORKLOAD_IDENTITY_PROVIDER: { schema: z.string().optional() },
	GCP_SERVICE_ACCOUNT_EMAIL: { schema: z.string().optional() },
	/**
	 * Where the street-safety grid is published (.github/workflows/safety-grid.yml uploads it as a release asset).
	 * Defaults to this repo's `safety-grid` release; "none" serves only the copy bundled in static/safety/.
	 */
	SAFETY_GRID_URL: { schema: z.string().optional() }
});
