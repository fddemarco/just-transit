import { json } from '@sveltejs/kit';
import { SAFETY_GRID_URL } from '$app/env/private';
import type { RequestHandler } from './$types';

/**
 * The street-safety grid. CI publishes it as a release asset (never committed: workflows don't modify the repo);
 * GitHub release downloads have no CORS headers, so the server fetches it and the browser asks here. When the
 * asset is missing or unreachable, the copy bundled in static/safety/ is served instead, and the response says so.
 */
const DEFAULT_URL = 'https://github.com/fddemarco/just-transit/releases/download/safety-grid/caba-grid.json';
const TTL_MS = 6 * 60 * 60 * 1000;
let cache: { at: number; body: unknown } | null = null;

const looksLikeGrid = (g: unknown): boolean =>
	!!g && typeof g === 'object' && 'meta' in g && 'cells' in g && 'bounds' in g && 'hotspot' in g;

export const GET: RequestHandler = async ({ fetch }) => {
	const headers = { 'cache-control': 'public, s-maxage=21600' };
	const url = SAFETY_GRID_URL || DEFAULT_URL;
	if (url !== 'none') {
		if (cache && Date.now() - cache.at < TTL_MS) return json(cache.body, { headers });
		try {
			const res = await globalThis.fetch(url, { signal: AbortSignal.timeout(10_000) });
			if (res.ok) {
				const body = await res.json();
				if (looksLikeGrid(body)) {
					cache = { at: Date.now(), body };
					return json(body, { headers });
				}
			}
		} catch {
			/* fall through to the bundled copy */
		}
	}
	const res = await fetch('/safety/caba-grid.json');
	if (!res.ok) return json({ error: 'No safety data available' }, { status: 503 });
	const body = (await res.json()) as { meta: Record<string, unknown> };
	body.meta = { ...body.meta, bundled: true };
	return json(body, { headers: { 'cache-control': 'public, s-maxage=600' } });
};
