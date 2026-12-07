import { browser } from '$app/env';

/**
 * How painting on the map behaves. "assisted" (the default) straightens a shaky stroke into clean
 * lines and corners; "free" keeps exactly what you drew. Kept in this browser (localStorage).
 */

export type PaintMode = 'assisted' | 'free';

const KEY = 'jt.paintMode.v1';

class PaintSettings {
	mode = $state<PaintMode>('assisted');

	constructor() {
		if (!browser) return;
		const v = localStorage.getItem(KEY);
		if (v === 'free' || v === 'assisted') this.mode = v;
	}

	get assisted() {
		return this.mode === 'assisted';
	}

	toggle() {
		this.mode = this.assisted ? 'free' : 'assisted';
		try {
			if (browser) localStorage.setItem(KEY, this.mode);
		} catch {
			// Storage blocked: the choice lasts for this visit.
		}
	}
}

export const paintSettings = new PaintSettings();
