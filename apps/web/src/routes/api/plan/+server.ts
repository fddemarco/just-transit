import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { MAX_VIA_STOPS, Prefs, toOtp } from '@just-transit/core';
import { OtpUnavailableError, plan } from '#lib/server/otp.ts';
import type { RequestHandler } from './$types';

const Coord = z.object({
	lat: z.number().min(-90).max(90),
	lon: z.number().min(-180).max(180),
	label: z.string().max(200).optional()
});

const Body = z.object({
	prefs: Prefs,
	query: z.object({
		from: Coord,
		to: Coord,
		via: z
			.array(Coord.extend({ stayMinutes: z.number().int().min(0).max(24 * 60).optional() }))
			.max(MAX_VIA_STOPS)
			.optional(),
		dateTime: z.object({
			type: z.enum(['depart', 'arrive']),
			at: z.iso.datetime({ offset: true })
		}),
		after: z.string().max(4000).optional()
	})
});

/**
 * Prefs travel with each request (they live in the browser; no accounts yet). The response has
 * the normalized itineraries plus what was sent to the router; filtering, ranking and grouping
 * run in the browser (core/evaluatePlan) so they can change instantly.
 */
export const POST: RequestHandler = async ({ request }) => {
	const parsed = Body.safeParse(await request.json().catch(() => null));
	if (!parsed.success) {
		return json({ error: 'Invalid request', issues: parsed.error.issues }, { status: 400 });
	}
	const { prefs, query } = parsed.data;
	const { variables, applied } = toOtp(prefs, query, new Date());
	try {
		return json({ ...(await plan(variables)), applied });
	} catch (e) {
		if (e instanceof OtpUnavailableError) return json({ error: e.message }, { status: 503 });
		console.error('plan failed', e);
		return json({ error: 'The trip planner returned an error.' }, { status: 502 });
	}
};
