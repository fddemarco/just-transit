import { browser } from '$app/env';
import {
	defaultProfileStore,
	parseProfileStore,
	pruneUnavailable,
	type Prefs,
	type ProfileStore
} from '@just-transit/core';

/**
 * Preferences live only in this browser (localStorage) for now: one reactive store shared by all
 * components and synced across tabs. Invalid stored data is replaced by defaults and the problems
 * are surfaced in the UI (never silently).
 */

const KEY = 'jt.profiles.v1';

function activeOf(s: ProfileStore) {
	return s.profiles.find((p) => p.id === s.activeId) ?? s.profiles[0]!;
}

class PrefsState {
	store = $state<ProfileStore>(defaultProfileStore());
	loadIssues = $state<string[]>([]);

	profile = $derived(activeOf(this.store));
	prefs = $derived(this.profile.prefs);

	constructor() {
		if (!browser) return;
		this.#load();
		window.addEventListener('storage', (e) => e.key === KEY && this.#load());
	}

	#load() {
		let raw: unknown = null;
		try {
			const s = localStorage.getItem(KEY);
			raw = s ? JSON.parse(s) : null;
		} catch {
			raw = null;
		}
		if (raw === null) return;
		const res = parseProfileStore(raw);
		this.loadIssues = res.ok ? [] : res.issues;
		this.store = res.store;
	}

	#persist(next: ProfileStore) {
		const now = new Date();
		for (const p of next.profiles) p.prefs.unavailable = pruneUnavailable(p.prefs.unavailable, now);
		this.store = next;
		try {
			localStorage.setItem(KEY, JSON.stringify(next));
		} catch {
			// Storage full or blocked: keep working in memory for this session.
		}
	}

	/** Mutate a copy of the whole store (profiles), then persist. */
	setStore(fn: (draft: ProfileStore) => void) {
		const draft = $state.snapshot(this.store) as ProfileStore;
		fn(draft);
		this.#persist(draft);
	}

	/** Mutate a copy of the active profile's prefs, then persist. */
	update(fn: (draft: Prefs) => void) {
		this.setStore((s) => fn(activeOf(s).prefs));
	}

	/** Replace everything (import). Returns validation problems without applying, if any. */
	import(raw: unknown): string[] {
		const res = parseProfileStore(raw);
		if (!res.ok) return res.issues;
		this.#persist(res.store);
		return [];
	}
}

export const prefsState = new PrefsState();

/** A clock that ticks every minute, so "today" entries visibly expire at midnight without reload. */
class Clock {
	now = $state(new Date());
	constructor() {
		if (browser) setInterval(() => (this.now = new Date()), 60_000);
	}
}
export const clock = new Clock();
