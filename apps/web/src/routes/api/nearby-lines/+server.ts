import { json } from '@sveltejs/kit';
import { OtpUnavailableError } from '#lib/server/otp.ts';
import { nearbyLines } from '#lib/server/lines.ts';
import type { RequestHandler } from './$types';

/** Lines with a stop within walking distance of a point (?lat&lon&radius, radius in metres, at most 1500). */
export const GET: RequestHandler = async ({ url }) => {
	const lat = Number(url.searchParams.get('lat'));
	const lon = Number(url.searchParams.get('lon'));
	const radius = Math.min(1500, Math.max(50, Number(url.searchParams.get('radius') ?? 400) || 400));
	if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
		return json({ error: 'Invalid point' }, { status: 400 });
	}
	try {
		return json({ lines: await nearbyLines(lat, lon, Math.round(radius)) });
	} catch (e) {
		const status = e instanceof OtpUnavailableError ? 503 : 502;
		return json({ error: (e as Error).message, lines: [] }, { status });
	}
};
