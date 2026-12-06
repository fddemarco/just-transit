import { browser } from '$app/env';
import type { SafetyGrid } from '@just-transit/core';

/**
 * The street-safety grid (published by .github/workflows/safety-grid.yml as a release asset; /api/safety-grid falls back to the copy in static/safety/).
 * Loaded once, on first use; null until loaded or if missing (then "safer" is not offered).
 */
class SafetyState {
	grid = $state<SafetyGrid | null>(null);
	status = $state<'idle' | 'loading' | 'ready' | 'missing'>('idle');

	load() {
		if (!browser || this.status !== 'idle') return;
		this.status = 'loading';
		fetch('/api/safety-grid')
			.then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
			.then((g: SafetyGrid) => {
				this.grid = g;
				this.status = 'ready';
			})
			.catch(() => (this.status = 'missing'));
	}

	/** True when the newest year in the data is more than 2 years old. */
	get stale() {
		const last = Number(this.grid?.meta.years.match(/(\d{4})\D*$/)?.[1] ?? 0);
		return !!last && new Date().getFullYear() - last > 2;
	}
}

export const safetyState = new SafetyState();
