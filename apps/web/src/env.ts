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
	 * Where the street-safety grid is published (.github/workflows/safety-grid.yml uploads it as a release asset).
	 * Defaults to this repo's `safety-grid` release; "none" serves only the copy bundled in static/safety/.
	 */
	SAFETY_GRID_URL: { schema: z.string().optional() }
});
