import { json } from '@sveltejs/kit';
import { health, type OtpHealth } from '#lib/server/otp.ts';
import type { RequestHandler } from './$types';

const startedAt = new Date();

/**
 * One OTP probe per instance every 15 s at most: every open tab polls this, and the router runs on a small VM.
 * Concurrent callers share the probe in flight.
 */
const OTP_TTL_MS = 15_000;
let cached: { at: number; result: Promise<OtpHealth> } | null = null;

function otpHealth(): Promise<OtpHealth> {
	if (!cached || Date.now() - cached.at > OTP_TTL_MS) cached = { at: Date.now(), result: health() };
	return cached.result;
}

/**
 * Web app liveness plus routing-engine readiness, for the header's status indicator and for uptime checks.
 * Always 200 while the web app serves (the body says whether routing works), so it is safe as a Cloud Run probe:
 * an OTP outage must not restart the web app.
 */
export const GET: RequestHandler = async () => {
	const otp = await otpHealth();
	const status =
		otp.status === 'ready' ? (otp.expired ? 'degraded' : 'ok') : otp.status === 'fixture' ? 'ok' : 'down';
	return json(
		{
			status,
			checkedAt: new Date().toISOString(),
			web: {
				status: 'ok',
				startedAt: startedAt.toISOString(),
				uptimeS: Math.round(process.uptime()),
				// Set by Cloud Run; absent locally.
				revision: process.env.K_REVISION ?? null,
				node: process.version
			},
			otp
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
