import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { MAX_COMPOSED_LEGS, Prefs, TransitModeKey } from '@just-transit/core';
import { OtpUnavailableError } from '#lib/server/otp.ts';
import { compose } from '#lib/server/lines.ts';
import type { RequestHandler } from './$types';

const Stop = z.object({
	id: z.string().min(1).max(120),
	name: z.string().max(200),
	lat: z.number().min(-90).max(90),
	lon: z.number().min(-180).max(180)
});

const Body = z.object({
	prefs: Prefs,
	query: z.object({
		legs: z
			.array(
				z.object({
					line: z.object({ id: z.string().min(1).max(120), label: z.string().max(100), mode: TransitModeKey }),
					patternId: z.string().max(200),
					board: Stop,
					alight: Stop
				})
			)
			.min(1)
			.max(MAX_COMPOSED_LEGS),
		departAt: z.iso.datetime({ offset: true })
	})
});

/** Put times on a trip the user built by hand: the chosen lines, boarding and getting off at the chosen stops. */
export const POST: RequestHandler = async ({ request }) => {
	const parsed = Body.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return json({ error: 'Invalid request', issues: parsed.error.issues }, { status: 400 });
	try {
		return json(await compose(parsed.data.prefs, parsed.data.query));
	} catch (e) {
		if (e instanceof OtpUnavailableError) return json({ error: e.message }, { status: 503 });
		console.error('compose failed', e);
		return json({ error: 'The trip planner returned an error.' }, { status: 502 });
	}
};
