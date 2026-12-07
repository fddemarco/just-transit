import { json } from '@sveltejs/kit';
import { geocode } from '#lib/server/geocode.ts';
import { span } from '#lib/server/telemetry.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
	const q = url.searchParams.get('q')?.trim() ?? '';
	if (q.length < 3) return json({ results: [] });
	return json(
		{ results: await span('geocode', () => geocode(q.slice(0, 120))) },
		{ headers: { 'cache-control': 'public, s-maxage=86400' } }
	);
};
