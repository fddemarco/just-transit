import { MODE_LABEL, type Leg } from '@just-transit/core';
import { MODE_ICON } from '#lib/components/LinePill.svelte';
import type { IconName } from '#lib/client/icons.ts';

/**
 * Colors and leg labels for the route comparison. Every compared route gets one color, used for
 * its lines on the map, its bars on the timeline and its column in the table.
 */

/** Matplotlib's default "tab10" categorical palette, in its usual order. */
export const TAB10 = [
	'#1f77b4',
	'#ff7f0e',
	'#2ca02c',
	'#d62728',
	'#9467bd',
	'#8c564b',
	'#e377c2',
	'#7f7f7f',
	'#bcbd22',
	'#17becf'
] as const;

/**
 * One color per route, following its rank (#1 blue, #2 orange, #3 green…) so a route keeps its
 * color while others are added or removed. Routes without a rank, or sharing one (similar
 * departures of the same option), take the first color still free.
 */
export function compareColors(ids: string[], rankOf: (id: string) => number | null): Map<string, string> {
	const out = new Map<string, string>();
	const used = new Set<number>();
	const pending: string[] = [];
	for (const id of ids) {
		const r = rankOf(id);
		const i = r === null ? -1 : (r - 1) % TAB10.length;
		if (i >= 0 && !used.has(i)) {
			used.add(i);
			out.set(id, TAB10[i]!);
		} else pending.push(id);
	}
	for (const id of pending) {
		let i = 0;
		while (used.has(i) && i < TAB10.length) i++;
		used.add(i);
		out.set(id, TAB10[i % TAB10.length]!);
	}
	return out;
}

/** The leg under the pointer, in the map or the comparison list. */
export interface HoverLeg {
	routeId: string;
	leg: number;
}

/**
 * Icon and name of a leg, for any mode: transit lines ("Bus 152", "Subway D"), walking, bike,
 * car or whatever else the planner returns.
 */
export function describeLeg(l: Leg): { icon: IconName | null; label: string } {
	if (l.transit) {
		const k = l.route?.modeKey;
		const mode = k ? MODE_LABEL[k] : titleCase(l.mode);
		return { icon: k ? MODE_ICON[k] : 'vehicle', label: l.route ? `${mode} ${l.route.shortName}` : mode };
	}
	switch (l.mode) {
		case 'WALK':
			return { icon: 'walk', label: 'Walk' };
		case 'BICYCLE':
			return { icon: 'bike', label: l.rentedBike ? 'Ecobici' : 'Bike' };
		case 'CAR':
			return { icon: 'car', label: 'Car' };
		case 'SCOOTER':
			return { icon: 'scooter', label: 'Scooter' };
		default:
			return { icon: null, label: titleCase(l.mode) };
	}
}

const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replaceAll('_', ' ');
