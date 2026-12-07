import { browser } from '$app/env';
import type { LineDetail, LinePattern } from '@just-transit/core';

/**
 * Lines the user put on the map, each its own layer: the whole route (shape and stops) of every direction and
 * branch, which can be switched on and off one by one. Kept in this browser (localStorage) so they are still
 * there on the next visit. Like the other layers, they only change what is drawn, never which routes are found.
 */

export interface ShownLine {
	id: string;
	visible: boolean;
	/** Patterns switched off by the user. */
	hidden: string[];
	/** Patterns switched on by the user although they are short services (hidden by default). */
	extra: string[];
}

const KEY = 'jt.lineLayers.v1';
/** Each line adds a few thousand points to the map; beyond this the map gets crowded and slow. */
export const MAX_SHOWN_LINES = 12;

class LineLayersState {
	shown = $state<ShownLine[]>([]);
	details = $state<Record<string, LineDetail>>({});
	errors = $state<Record<string, string>>({});
	/** Bumped to ask the map to frame a line. */
	focus = $state<{ id: string; n: number } | null>(null);
	#loading = new Map<string, Promise<LineDetail | null>>();

	constructor() {
		if (!browser) return;
		try {
			const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
			if (Array.isArray(v))
				this.shown = v
					.filter((x) => typeof x?.id === 'string')
					.slice(0, MAX_SHOWN_LINES)
					.map((x) => ({
						id: x.id,
						visible: x.visible !== false,
						hidden: Array.isArray(x.hidden) ? x.hidden.map(String) : [],
						extra: Array.isArray(x.extra) ? x.extra.map(String) : []
					}));
		} catch {
			/* corrupt value: start empty */
		}
		for (const l of this.shown) void this.load(l.id);
	}

	#save() {
		if (browser) localStorage.setItem(KEY, JSON.stringify(this.shown));
	}

	/** Fetch a line's directions, branches and stops (once per page load). */
	load(id: string): Promise<LineDetail | null> {
		if (this.details[id]) return Promise.resolve(this.details[id]!);
		let p = this.#loading.get(id);
		if (!p) {
			p = fetch(`/api/lines/${encodeURIComponent(id)}`)
				.then(async (r) => {
					const body = await r.json();
					if (!r.ok) throw new Error(body.error ?? `Error ${r.status}`);
					this.details[id] = body as LineDetail;
					delete this.errors[id];
					return body as LineDetail;
				})
				.catch((e: Error) => {
					this.errors[id] = e.message || 'Could not load this line';
					this.#loading.delete(id);
					return null;
				});
			this.#loading.set(id, p);
		}
		return p;
	}

	has(id: string) {
		return this.shown.some((l) => l.id === id);
	}

	/** Put a line on the map (or show it again) and frame it. */
	add(id: string, frame = true) {
		const l = this.shown.find((x) => x.id === id);
		if (l) l.visible = true;
		else {
			if (this.shown.length >= MAX_SHOWN_LINES) this.shown.shift();
			this.shown.push({ id, visible: true, hidden: [], extra: [] });
		}
		this.#save();
		void this.load(id);
		if (frame) this.focus = { id, n: (this.focus?.n ?? 0) + 1 };
	}

	remove(id: string) {
		this.shown = this.shown.filter((l) => l.id !== id);
		this.#save();
	}

	toggle(id: string) {
		const l = this.shown.find((x) => x.id === id);
		if (!l) return;
		l.visible = !l.visible;
		this.#save();
	}

	isPatternOn(id: string, p: LinePattern) {
		const l = this.shown.find((x) => x.id === id);
		if (!l) return false;
		return p.main ? !l.hidden.includes(p.id) : l.extra.includes(p.id);
	}

	togglePattern(id: string, p: LinePattern) {
		const l = this.shown.find((x) => x.id === id);
		if (!l) return;
		const list = p.main ? 'hidden' : 'extra';
		l[list] = l[list].includes(p.id) ? l[list].filter((x) => x !== p.id) : [...l[list], p.id];
		this.#save();
	}

	/** What to draw: visible lines and their switched-on patterns. */
	get drawn(): Array<{ detail: LineDetail; patterns: LinePattern[] }> {
		return this.shown.flatMap((l) => {
			const d = this.details[l.id];
			if (!l.visible || !d) return [];
			return [{ detail: d, patterns: d.patterns.filter((p) => this.isPatternOn(l.id, p)) }];
		});
	}
}

export const lineLayers = new LineLayersState();
