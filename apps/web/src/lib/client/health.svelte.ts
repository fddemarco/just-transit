/** What /api/health returns (routes/api/health/+server.ts). */
export interface HealthReport {
	status: 'ok' | 'degraded' | 'down';
	checkedAt: string;
	web: { status: 'ok'; startedAt: string; uptimeS: number; revision: string | null; node: string };
	otp:
		| { status: 'ready'; latencyMs: number; serviceRange: { start: string | null; end: string | null }; expired: boolean }
		| { status: 'fixture'; latencyMs: 0 }
		| { status: 'unconfigured' | 'unreachable' | 'error'; latencyMs: number | null; detail: string };
}

/** Split of one search's time, from the response's Server-Timing header plus what the browser measured. */
export interface QueryTiming {
	at: Date;
	/** Browser: from sending the request to having the parsed body. */
	clientMs: number;
	/** Server: total, the routing engine's busy time and its call count, and the web app's own share. */
	serverMs: number | null;
	otpMs: number | null;
	otpCalls: number | null;
	appMs: number | null;
}

export function parseServerTiming(header: string | null): Record<string, { dur: number; desc?: string }> {
	const out: Record<string, { dur: number; desc?: string }> = {};
	for (const part of (header ?? '').split(',')) {
		const [name, ...params] = part.trim().split(';');
		if (!name) continue;
		const entry: { dur: number; desc?: string } = { dur: NaN };
		for (const p of params) {
			const [k, v = ''] = p.trim().split('=');
			if (k === 'dur') entry.dur = Number(v);
			if (k === 'desc') entry.desc = v.replace(/^"|"$/g, '');
		}
		out[name] = entry;
	}
	return out;
}

export function queryTiming(res: Response, clientMs: number): QueryTiming {
	const t = parseServerTiming(res.headers.get('server-timing'));
	const n = (v: number | undefined) => (v === undefined || Number.isNaN(v) ? null : v);
	return {
		at: new Date(),
		clientMs,
		serverMs: n(t.total?.dur),
		otpMs: n(t.otp?.dur),
		otpCalls: t.otp?.desc ? Number.parseInt(t.otp.desc, 10) : null,
		appMs: n(t.app?.dur)
	};
}

const POLL_MS = 60_000;

/** The header's status indicator: polls /api/health while the tab is visible, and keeps the last search's timing. */
class HealthState {
	report = $state<HealthReport | null>(null);
	/** The web app did not answer (network error or non-JSON). */
	unreachable = $state(false);
	/** Browser round trip of the last health check. */
	roundTripMs = $state<number | null>(null);
	checking = $state(false);
	lastQuery = $state<QueryTiming | null>(null);
	#started = false;

	async check() {
		if (this.checking) return;
		this.checking = true;
		const t0 = performance.now();
		try {
			const res = await fetch('/api/health', { cache: 'no-store' });
			this.report = (await res.json()) as HealthReport;
			this.unreachable = false;
		} catch {
			this.unreachable = true;
		} finally {
			this.roundTripMs = Math.round(performance.now() - t0);
			this.checking = false;
		}
	}

	start() {
		if (this.#started) return;
		this.#started = true;
		void this.check();
		setInterval(() => document.visibilityState === 'visible' && void this.check(), POLL_MS);
		document.addEventListener('visibilitychange', () => {
			const stale = !this.report || Date.now() - Date.parse(this.report.checkedAt) > POLL_MS;
			if (document.visibilityState === 'visible' && stale) void this.check();
		});
	}
}

export const healthState = new HealthState();
