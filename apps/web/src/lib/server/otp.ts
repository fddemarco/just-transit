import { OTP_URL } from '$app/env/private';
import {
	HEALTH_QUERY,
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
import { span } from './telemetry.ts';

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
	optional: readonly string[] = [],
	timeoutMs = 35_000
): Promise<T> {
	const body = await span('otp', async () => {
		let res: Response;
		try {
			res = await fetch(`${url}/otp/gtfs/v1`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'accept-language': 'en' },
				body: JSON.stringify({ query, variables }),
				// Trips with stops take OTP 15–20 s on this network (4 vCPU); its own limit is 30 s (router-config.json).
				signal: AbortSignal.timeout(timeoutMs)
			});
		} catch (e) {
			throw new OtpUnavailableError(`Could not reach the trip planner (${(e as Error).message}).`);
		}
		if (!res.ok) throw new OtpUnavailableError(`The trip planner responded ${res.status}.`);
		// Reading the body is part of OTP's time: it streams the response as it serializes it.
		return (await res.json()) as {
			data?: T;
			errors?: Array<{ message: string; path?: Array<string | number> }>;
		};
	});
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

export type OtpHealth =
	| { status: 'ready'; latencyMs: number; serviceRange: { start: string | null; end: string | null }; expired: boolean }
	| { status: 'fixture'; latencyMs: 0 }
	| { status: 'unconfigured' | 'unreachable' | 'error'; latencyMs: number | null; detail: string };

/**
 * Asks OTP for its timetable range: answers only when the graph is loaded, and tells whether the timetables still
 * cover today. Short timeout: a health check must not hang the indicator.
 */
export async function health(): Promise<OtpHealth> {
	let cfg: ReturnType<typeof config>;
	try {
		cfg = config();
	} catch (e) {
		return { status: 'unconfigured', latencyMs: null, detail: (e as Error).message };
	}
	if (cfg.source === 'fixture') return { status: 'fixture', latencyMs: 0 };
	const t0 = performance.now();
	const latencyMs = () => Math.round(performance.now() - t0);
	try {
		const data = await gql<{ serviceTimeRange: { start: number | null; end: number | null } | null }>(
			cfg.url,
			HEALTH_QUERY,
			{},
			[],
			5_000
		);
		const r = data.serviceTimeRange;
		const iso = (s: number | null | undefined) => (s ? new Date(s * 1000).toISOString() : null);
		return {
			status: 'ready',
			latencyMs: latencyMs(),
			serviceRange: { start: iso(r?.start), end: iso(r?.end) },
			expired: !!r?.end && r.end * 1000 < Date.now()
		};
	} catch (e) {
		return {
			status: e instanceof OtpUnavailableError ? 'unreachable' : 'error',
			latencyMs: latencyMs(),
			detail: (e as Error).message
		};
	}
}
