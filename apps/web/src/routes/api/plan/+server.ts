import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { MAX_VIA_STOPS, Prefs, mergePaintResults, paintSearchPrefs, toOtp } from '@just-transit/core';
import { OtpUnavailableError, plan, planAll } from '#lib/server/otp.ts';
import { log } from '#lib/server/telemetry.ts';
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
	}),
	/** Painted route: search with three weightings and merge (see core/paint/search.ts). */
	paint: z.boolean().optional()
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
	const { prefs, query, paint } = parsed.data;
	const req = toOtp(prefs, query, new Date());
	const { applied } = req;
	try {
		if (paint) {
			// Load more pages only the "yours" search; the cursor of the others is not kept.
			const others = query.after ? [] : paintSearchPrefs(prefs).slice(1);
			const results = await Promise.all([
				planAll(req),
				...others.map((v) => plan(toOtp(v.prefs, query, new Date()).variables))
			]);
			const first = results[0]!;
			return json({
				...first,
				itineraries: mergePaintResults(results.map((r) => r.itineraries), prefs),
				applied: [
					...applied,
					{
						where: 'ranking',
						pref: 'walk.reluctance',
						label: 'Painted route',
						value:
							'Searched 3 ways (your weights, fewer walks and transfers, quickest) and re-costed with your weights'
					}
				]
			});
		}
		return json({ ...(await planAll(req)), applied });
	} catch (e) {
		if (e instanceof OtpUnavailableError) return json({ error: e.message }, { status: 503 });
		log('ERROR', `plan failed: ${(e as Error).message}`, { stack: (e as Error).stack });
		return json({ error: 'The trip planner returned an error.' }, { status: 502 });
	}
};
