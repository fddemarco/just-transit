import { browser } from '$app/env';
import type { Leg, TransitModeKey } from '@just-transit/core';
import type { IconName } from '#lib/client/icons.ts';

/**
 * Which map layers are visible. Kept in this browser (localStorage) so the map looks the same on
 * the next visit. Layers only control what is drawn; they never change which routes are found.
 */

export type LegKind = TransitModeKey | 'walk' | 'bike' | 'car';
export type LayerId = LegKind | 'stops' | 'alternatives' | 'drawing' | 'safety';

export const LEG_KINDS: LegKind[] = ['walk', 'bike', 'car', 'bus', 'subway', 'train', 'tram'];

export const LAYER_INFO: Record<LayerId, { label: string; icon: IconName }> = {
	walk: { label: 'Walking', icon: 'walk' },
	bike: { label: 'Bike', icon: 'bike' },
	car: { label: 'Car', icon: 'car' },
	bus: { label: 'Bus', icon: 'bus' },
	subway: { label: 'Subway', icon: 'subway' },
	train: { label: 'Train', icon: 'train' },
	tram: { label: 'Tram', icon: 'tram' },
	stops: { label: 'Stops', icon: 'stops' },
	alternatives: { label: 'Other routes (dimmed)', icon: 'alternatives' },
	drawing: { label: 'Your drawing', icon: 'pencil' },
	safety: { label: 'Street crime hotspots', icon: 'warning' }
};

/** Opt-in layers: always listed, but off until the user turns them on (or paints a route, for hotspots). */
export const OPT_IN: LayerId[] = ['safety'];

export function legKind(l: Leg): LegKind {
	if (l.transit) return l.route?.modeKey ?? 'bus';
	return l.mode === 'BICYCLE' ? 'bike' : l.mode === 'CAR' ? 'car' : 'walk';
}

// v2: opt-in layers start hidden. A v1 value (hidden list, everything else visible) is migrated by adding them.
const KEY = 'jt.mapLayers.v2';
const KEY_V1 = 'jt.mapLayers.v1';
const ALL: LayerId[] = [...LEG_KINDS, 'stops', 'alternatives', 'drawing', 'safety'];

class LayersState {
	hidden = $state<LayerId[]>([...OPT_IN]);

	constructor() {
		if (!browser) return;
		try {
			const v2 = localStorage.getItem(KEY);
			const v = v2 !== null ? JSON.parse(v2) : [...JSON.parse(localStorage.getItem(KEY_V1) ?? '[]'), ...OPT_IN];
			if (Array.isArray(v)) this.hidden = [...new Set(v.filter((x): x is LayerId => ALL.includes(x)))];
		} catch {
			/* corrupt value: start with the defaults */
		}
	}

	visible(id: LayerId) {
		return !this.hidden.includes(id);
	}

	toggle(id: LayerId) {
		this.set(id, !this.visible(id));
	}

	set(id: LayerId, on: boolean) {
		if (on === this.visible(id)) return;
		this.hidden = on ? this.hidden.filter((x) => x !== id) : [...this.hidden, id];
		if (browser) localStorage.setItem(KEY, JSON.stringify(this.hidden));
	}
}

export const layersState = new LayersState();
