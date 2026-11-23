import { defineEnvVars } from '@sveltejs/kit/env';
import { z } from 'zod';

export const variables = defineEnvVars({
	/**
	 * Base URL of the OTP 2.10 server (no path), e.g. http://localhost:8080.
	 * "fixture" serves synthetic demo data (flagged in every response) for UI work before the
	 * graph exists. Unset → plan requests fail with a clear 503; never a silent fallback.
	 */
	OTP_URL: { schema: z.string().optional() }
});
