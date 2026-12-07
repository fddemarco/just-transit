import { OTP_URL } from '$app/env/private';
import {
	PLAN_QUERY,
	ROUTES_QUERY,
	approximateFeedsOf,
	normalizePlan,
	toLineOptions,
	type LineOption,
	type NormalizedPlan,
	type OtpFeed,
	type OtpPlanConnection,
	type OtpRoute
} from '@just-transit/core';
import { fixturePlan, fixtureRoutes } from './fixture.ts';

export type Source = 'otp' | 'fixture';

export class OtpUnavailableError extends Error {}

export function config(): { source: Source; url: string } {
	if (!OTP_URL) throw new OtpUnavailableError('OTP_URL is not configured on the server.');
	if (OTP_URL === 'fixture') return { source: 'fixture', url: OTP_URL };
	return { source: 'otp', url: OTP_URL.replace(/\/$/, '') };
}

/**
 * `optional` names top-level fields whose errors are tolerated (the field's value is then partly or wholly null).
 * OTP 2.10 throws on `feeds { version }` for a feed without feed_info.txt (the operator timetables, the subte
 * feed); that must not fail the whole plan, since `version` only flags approximate times.
 */
export async function gql<T>(
	url: string,
	query: string,
	variables: Record<string, unknown>,
	optional: readonly string[] = []
): Promise<T> {
	let res: Response;
	try {
		res = await fetch(`${url}/otp/gtfs/v1`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'accept-language': 'en' },
			body: JSON.stringify({ query, variables }),
			// Trips with stops take OTP 15–20 s on this network (4 vCPU); its own limit is 30 s (router-config.json).
			signal: AbortSignal.timeout(35_000)
		});
	} catch (e) {
		throw new OtpUnavailableError(`Could not reach the trip planner (${(e as Error).message}).`);
	}
	if (!res.ok) throw new OtpUnavailableError(`The trip planner responded ${res.status}.`);
	const body = (await res.json()) as {
		data?: T;
		errors?: Array<{ message: string; path?: Array<string | number> }>;
	};
	const fatal = (body.errors ?? []).filter((e) => !optional.includes(String(e.path?.[0])));
	if (fatal.length || !body.data) {
		throw new Error((fatal.length ? fatal : body.errors ?? []).map((e) => e.message).join('; ') || 'No data');
	}
	return body.data as T;
}

export async function plan(
	variables: Record<string, unknown>
): Promise<NormalizedPlan & { source: Source }> {
	const { source, url } = config();
	if (source === 'fixture') return { ...normalizePlan(fixturePlan(variables)), source };
	const data = await gql<{ planConnection: OtpPlanConnection; feeds: OtpFeed[] | null }>(
		url,
		PLAN_QUERY,
		variables,
		['feeds']
	);
	// A graph built without API Transporte serves older open-data timetables; the feeds say which.
	return { ...normalizePlan(data.planConnection, approximateFeedsOf(data.feeds)), source };
}

/** Lines change at most daily (graph rebuild); keep them per instance for an hour. */
const LINES_TTL_MS = 60 * 60 * 1000;
let linesCache: { at: number; lines: LineOption[] } | null = null;

export async function lines(): Promise<{ lines: LineOption[]; source: Source }> {
	const { source, url } = config();
	if (source === 'fixture') return { lines: toLineOptions(fixtureRoutes()), source };
	if (!linesCache || Date.now() - linesCache.at > LINES_TTL_MS) {
		const data = await gql<{ routes: OtpRoute[] }>(url, ROUTES_QUERY, {});
		linesCache = { at: Date.now(), lines: toLineOptions(data.routes) };
	}
	return { lines: linesCache.lines, source };
}
