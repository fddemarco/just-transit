import {
	LINE_QUERY,
	NEARBY_LINES_QUERY,
	PLAN_QUERY,
	approximateFeedsOf,
	normalizePlan,
	toLineDetail,
	toOtpCompose,
	toNearbyLines,
	type NearbyLine,
	type OtpStopsByRadius,
	type ComposeQuery,
	type LineDetail,
	type NormalizedPlan,
	type OtpFeed,
	type OtpLineRoute,
	type OtpPlanConnection,
	type Prefs
} from '@just-transit/core';
import { config, gql, type Source } from './otp.ts';
import { fixtureCompose, fixtureLine, fixtureNearby } from './fixture-lines.ts';

/** Shapes and stops change at most daily (graph rebuild): keep each line per instance for an hour. */
const TTL_MS = 60 * 60 * 1000;
const MAX_CACHED = 400;
const cache = new Map<string, { at: number; detail: LineDetail | null }>();

export async function lineDetail(id: string): Promise<{ detail: LineDetail | null; source: Source }> {
	const { source, url } = config();
	if (source === 'fixture') return { detail: fixtureLine(id), source };
	const hit = cache.get(id);
	if (hit && Date.now() - hit.at < TTL_MS) return { detail: hit.detail, source };
	const data = await gql<{ route: OtpLineRoute | null }>(url, LINE_QUERY, { id });
	const detail = data.route ? toLineDetail(data.route) : null;
	if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
	cache.set(id, { at: Date.now(), detail });
	return { detail, source };
}

/** Times for a trip built by hand (see core/lines/compose.ts). */
export async function compose(prefs: Prefs, q: ComposeQuery): Promise<NormalizedPlan & { source: Source }> {
	const { source, url } = config();
	if (source === 'fixture') return { ...normalizePlan(fixtureCompose(q, prefs.walk.speedKmh / 3.6)), source };
	const data = await gql<{ planConnection: OtpPlanConnection; feeds: OtpFeed[] | null }>(
		url,
		PLAN_QUERY,
		toOtpCompose(prefs, q, new Date()),
		['feeds']
	);
	return { ...normalizePlan(data.planConnection, approximateFeedsOf(data.feeds)), source };
}

export async function nearbyLines(lat: number, lon: number, radius: number): Promise<NearbyLine[]> {
	const { source, url } = config();
	if (source === 'fixture') return fixtureNearby(lat, lon, radius);
	const data = await gql<{ stopsByRadius: OtpStopsByRadius | null }>(url, NEARBY_LINES_QUERY, { lat, lon, radius });
	return toNearbyLines(data.stopsByRadius);
}
