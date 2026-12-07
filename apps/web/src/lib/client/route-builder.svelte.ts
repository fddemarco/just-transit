import { browser } from '$app/env';
import {
	MAX_COMPOSED_LEGS,
	distanceM,
	nearestStop,
	type ComposedLeg,
	type Itinerary,
	type LineDetail,
	type LineOption,
	type LinePattern,
	type LineStop
} from '@just-transit/core';
import { lineLayers } from './line-layers.svelte.ts';

/**
 * The trip the user is building by hand: a list of rides (line, direction or branch, where to board, where to
 * get off). Shared by the builder panel and the map, so a stop clicked on the map can fill the ride being edited.
 * Kept in this browser, so a half-built trip survives a reload.
 */

export interface DraftLeg {
	line: LineOption;
	patternId: string | null;
	/** Indexes into the pattern's stops. */
	board: number | null;
	alight: number | null;
}

const KEY = 'jt.routeBuilder.v1';

class RouteBuilderState {
	open = $state(false);
	legs = $state<DraftLeg[]>([]);
	/** The ride that map clicks on stops fill. */
	active = $state(0);
	/** The trip as timed by the router (the first departure), drawn on the map instead of the draft. */
	timed = $state<Itinerary | null>(null);

	constructor() {
		if (!browser) return;
		try {
			const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
			if (v && Array.isArray(v.legs)) {
				this.legs = v.legs.slice(0, MAX_COMPOSED_LEGS);
				this.open = !!v.open;
				for (const l of this.legs) void lineLayers.load(l.line.id);
			}
		} catch {
			/* start empty */
		}
	}

	save() {
		if (browser) localStorage.setItem(KEY, JSON.stringify({ open: this.open, legs: this.legs }));
	}

	pattern(i: number): LinePattern | null {
		const l = this.legs[i];
		if (!l?.patternId) return null;
		return lineLayers.details[l.line.id]?.patterns.find((p) => p.id === l.patternId) ?? null;
	}

	stop(i: number, end: 'board' | 'alight'): LineStop | null {
		const idx = this.legs[i]?.[end];
		return idx == null ? null : (this.pattern(i)?.stops[idx] ?? null);
	}

	/** Where the previous ride ends: the next one should start near it. */
	anchor(i: number, from: { lat: number; lon: number } | null): { lat: number; lon: number } | null {
		return i === 0 ? from : this.stop(i - 1, 'alight');
	}

	/**
	 * Add a ride on this line. Picks the direction or branch, and the boarding stop, closest to where the previous
	 * ride ends (or to the trip's origin); the user can change both.
	 */
	async addLine(line: LineOption, from: { lat: number; lon: number } | null, to: { lat: number; lon: number } | null) {
		if (this.legs.length >= MAX_COMPOSED_LEGS) return;
		this.legs.push({ line, patternId: null, board: null, alight: null });
		const i = this.legs.length - 1;
		this.active = i;
		lineLayers.add(line.id);
		const d = await lineLayers.load(line.id);
		if (d && this.legs[i]?.line.id === line.id) this.#autoPick(i, d, from, to);
		this.save();
	}

	#autoPick(i: number, d: LineDetail, from: { lat: number; lon: number } | null, to: { lat: number; lon: number } | null) {
		const leg = this.legs[i]!;
		const mains = d.patterns.filter((p) => p.main);
		const at = this.anchor(i, from);
		if (!at) {
			leg.patternId = mains[0]?.id ?? d.patterns[0]?.id ?? null;
			return;
		}
		// Best direction: the boarding stop near where you are, and (when the destination is known) a stop
		// further along that gets you closest to it.
		let best: { p: LinePattern; board: number; alight: number | null; cost: number } | null = null;
		for (const p of mains) {
			const b = nearestStop(p, at);
			if (!b) continue;
			const a = to ? nearestStop(p, to, b.index) : null;
			const cost = b.distanceM + (a ? a.distanceM : to ? 1e6 : 0);
			if (!best || cost < best.cost) best = { p, board: b.index, alight: a?.index ?? null, cost };
		}
		if (!best) return;
		leg.patternId = best.p.id;
		leg.board = best.board;
		// Only suggest where to get off on the last ride, and only if it brings you closer to the destination.
		if (to && i === this.legs.length - 1 && best.alight !== null) {
			const there = best.p.stops[best.alight]!;
			if (distanceM(there, to) < distanceM(best.p.stops[best.board]!, to)) leg.alight = best.alight;
		}
	}

	setPattern(i: number, patternId: string, from: { lat: number; lon: number } | null) {
		const leg = this.legs[i];
		if (!leg) return;
		leg.patternId = patternId;
		leg.board = null;
		leg.alight = null;
		const at = this.anchor(i, from);
		const p = this.pattern(i);
		if (at && p) leg.board = nearestStop(p, at)?.index ?? null;
		this.save();
	}

	setStop(i: number, end: 'board' | 'alight', index: number | null) {
		const leg = this.legs[i];
		if (!leg) return;
		leg[end] = index;
		// You can only get off after boarding.
		if (end === 'board' && index !== null && leg.alight !== null && leg.alight <= index) leg.alight = null;
		this.active = i;
		this.save();
	}

	/** A stop clicked on the map: which ends of the active ride it can be. */
	choicesFor(stopId: string): { board: number | null; alight: number | null } {
		const p = this.pattern(this.active);
		const idx = p?.stops.findIndex((s) => s.id === stopId) ?? -1;
		if (!this.open || idx < 0) return { board: null, alight: null };
		const leg = this.legs[this.active]!;
		return {
			board: idx < p!.stops.length - 1 ? idx : null,
			alight: leg.board !== null && idx > leg.board ? idx : null
		};
	}

	remove(i: number) {
		this.legs.splice(i, 1);
		this.active = Math.min(this.active, Math.max(0, this.legs.length - 1));
		this.save();
	}

	move(i: number, by: -1 | 1) {
		const j = i + by;
		if (j < 0 || j >= this.legs.length) return;
		[this.legs[i], this.legs[j]] = [this.legs[j]!, this.legs[i]!];
		this.save();
	}

	clear() {
		this.legs = [];
		this.active = 0;
		this.save();
	}

	/** The rides, once every one has a line, a direction and both stops. */
	get complete(): ComposedLeg[] | null {
		if (!this.legs.length) return null;
		const out: ComposedLeg[] = [];
		for (let i = 0; i < this.legs.length; i++) {
			const l = this.legs[i]!;
			const b = this.stop(i, 'board');
			const a = this.stop(i, 'alight');
			if (!l.patternId || !b || !a) return null;
			const s = (x: LineStop) => ({ id: x.id, name: x.name, lat: x.lat, lon: x.lon });
			out.push({ line: { id: l.line.id, label: l.line.label, mode: l.line.mode }, patternId: l.patternId, board: s(b), alight: s(a) });
		}
		return out;
	}
}

export const routeBuilder = new RouteBuilderState();
