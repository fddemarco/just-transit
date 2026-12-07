import type { Handle } from '@sveltejs/kit/hooks';
import { RequestTiming, log, serverTimingHeader, traceFields } from '#lib/server/telemetry.ts';

/**
 * Times every API request: a `Server-Timing` header on the response and one structured log line with the split between
 * the web app and the upstreams it called (see lib/server/telemetry.ts). Health checks log only when something fails,
 * so an open tab polling them does not fill the logs.
 */
export const handle: Handle = async ({ event, resolve }) => {
	if (!event.url.pathname.startsWith('/api/')) return resolve(event);
	const timing = (event.locals.timing = new RequestTiming());
	let response: Response | undefined;
	try {
		response = await resolve(event);
		return response;
	} finally {
		const s = timing.summary();
		try {
			response?.headers.set('server-timing', serverTimingHeader(s));
		} catch {
			// Immutable headers (a fetched Response passed through): skip the header, keep the log.
		}
		const status = response?.status ?? 500;
		const failed = status >= 500 || s.upstreams.some((u) => u.failed);
		if (event.url.pathname !== '/api/health' || failed) {
			const ms = (n: number) => Math.round(n);
			const parts = s.upstreams.map((u) => `${u.name} ${ms(u.ms)}ms×${u.calls}`);
			log(status >= 500 ? 'ERROR' : failed ? 'WARNING' : 'INFO', `${event.request.method} ${event.url.pathname} ${status} ${ms(s.totalMs)}ms (${[...parts, `app ${ms(s.appMs)}ms`].join(', ')})`, {
				httpRequest: {
					requestMethod: event.request.method,
					requestUrl: event.url.pathname,
					status,
					latency: `${(s.totalMs / 1000).toFixed(3)}s`
				},
				timing: {
					totalMs: ms(s.totalMs),
					appMs: ms(s.appMs),
					...Object.fromEntries(s.upstreams.map((u) => [`${u.name}Ms`, ms(u.ms)])),
					upstreams: s.upstreams.map((u) => ({ ...u, ms: ms(u.ms) }))
				},
				...traceFields(event.request.headers)
			});
		}
	}
};
