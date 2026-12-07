import { getRequestEvent } from '$app/server';

/**
 * Per-request timing without extra dependencies: each upstream call (OTP, geocoder) is recorded as a span, and the
 * request ends with one structured JSON log line (Cloud Logging parses stdout JSON: `severity`, `message`, `httpRequest`,
 * trace correlation) plus a `Server-Timing` header the browser's devtools and the UI can read.
 *
 * "upstream" is the wall time at least one call to that upstream was in flight (parallel calls overlap, so it is the
 * union of their intervals, not the sum); "app" is the rest: parsing, validation, normalizing, JSON.
 */

export type Upstream = 'otp' | 'geocode';

interface Span {
	upstream: Upstream;
	start: number;
	end: number;
	ok: boolean;
}

export class RequestTiming {
	readonly start = performance.now();
	readonly spans: Span[] = [];

	async span<T>(upstream: Upstream, fn: () => Promise<T>): Promise<T> {
		const s: Span = { upstream, start: performance.now(), end: 0, ok: false };
		this.spans.push(s);
		try {
			const r = await fn();
			s.ok = true;
			return r;
		} finally {
			s.end = performance.now();
		}
	}

	/** Busy time of one upstream: the union of its spans' intervals. */
	busy(upstream: Upstream): number {
		const iv = this.spans
			.filter((s) => s.upstream === upstream && s.end)
			.map((s) => [s.start, s.end] as const)
			.sort((a, b) => a[0] - b[0]);
		let total = 0;
		let cur: [number, number] | null = null;
		for (const [a, b] of iv) {
			if (cur && a <= cur[1]) cur[1] = Math.max(cur[1], b);
			else {
				if (cur) total += cur[1] - cur[0];
				cur = [a, b];
			}
		}
		if (cur) total += cur[1] - cur[0];
		return total;
	}

	summary(end = performance.now()) {
		const totalMs = end - this.start;
		const upstreams = [...new Set(this.spans.map((s) => s.upstream))].map((u) => {
			const spans = this.spans.filter((s) => s.upstream === u);
			return { name: u, ms: this.busy(u), calls: spans.length, failed: spans.filter((s) => !s.ok).length };
		});
		// Different upstreams can overlap too; never report negative app time.
		const appMs = Math.max(0, totalMs - upstreams.reduce((t, u) => t + u.ms, 0));
		return { totalMs, appMs, upstreams };
	}
}

/** Times `fn` as a call to `upstream` within the current request (untimed outside one). */
export function span<T>(upstream: Upstream, fn: () => Promise<T>): Promise<T> {
	let timing: RequestTiming | undefined;
	try {
		timing = getRequestEvent().locals.timing;
	} catch {
		// Not inside a request (e.g. a test): run untimed.
	}
	return timing ? timing.span(upstream, fn) : fn();
}

const r1 = (ms: number) => Math.round(ms * 10) / 10;

export function serverTimingHeader(s: ReturnType<RequestTiming['summary']>): string {
	return [
		...s.upstreams.map((u) => `${u.name};dur=${r1(u.ms)};desc="${u.calls} call${u.calls === 1 ? '' : 's'}"`),
		`app;dur=${r1(s.appMs)}`,
		`total;dur=${r1(s.totalMs)}`
	].join(', ');
}

type Severity = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR';

/**
 * One JSON object per line on stdout. Cloud Run's agent maps `severity`, `message`, `httpRequest` and
 * `logging.googleapis.com/trace` to LogEntry fields; everything else lands in jsonPayload (queryable in Logs Explorer).
 */
export function log(severity: Severity, message: string, fields: Record<string, unknown> = {}): void {
	const line = JSON.stringify({ severity, message, time: new Date().toISOString(), ...fields });
	if (severity === 'ERROR') console.error(line);
	else console.log(line);
}

/**
 * Cloud Run adds `traceparent` / `X-Cloud-Trace-Context` to every request. With the project id (Cloud Run does not set
 * one; GOOGLE_CLOUD_PROJECT is the conventional variable) the log line is grouped under the request in Logs Explorer;
 * without it the trace id is still logged as a plain field.
 */
export function traceFields(headers: Headers): Record<string, string> {
	const trace =
		headers.get('traceparent')?.split('-')[1] ?? headers.get('x-cloud-trace-context')?.split('/')[0] ?? undefined;
	if (!trace) return {};
	const project = process.env.GOOGLE_CLOUD_PROJECT;
	return project ? { 'logging.googleapis.com/trace': `projects/${project}/traces/${trace}` } : { traceId: trace };
}
