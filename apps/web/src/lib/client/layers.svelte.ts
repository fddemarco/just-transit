import { browser } from '$app/env';
import type { Leg, TransitModeKey } from '@just-transit/core';

/**
 * Which map layers are visible. Kept in this browser (localStorage) so the map looks the same on
 * the next visit. Layers only control what is drawn; they never change which routes are found.
 */

export type LegKind = TransitModeKey | 'walk' | 'bike' | 'car';
export type LayerId = LegKind | 'stops' | 'alternatives' | 'drawing' | 'safety';

export const LEG_KINDS: LegKind[] = ['walk', 'bike', 'car', 'bus', 'subway', 'train', 'tram'];

export const LAYER_INFO: Record<LayerId, { label: string; icon: string }> = {
	walk: { label: 'Walking', icon: '🚶' },
	bike: { label: 'Bike', icon: '🚲' },
	car: { label: 'Car', icon: '🚗' },
	bus: { label: 'Bus', icon: '🚌' },
	subway: { label: 'Subway', icon: 'Ⓢ' },
	train: { label: 'Train', icon: '🚆' },
	tram: { label: 'Tram', icon: '🚊' },
	stops: { label: 'Stops', icon: '●' },
	alternatives: { label: 'Other routes (dimmed)', icon: '≋' },
	drawing: { label: 'Your drawing', icon: '✎' },
	safety: { label: 'Street crime hotspots', icon: '⚠' }
};

export function legKind(l: Leg): LegKind {
	if (l.transit) return l.route?.modeKey ?? 'bus';
	return l.mode === 'BICYCLE' ? 'bike' : l.mode === 'CAR' ? 'car' : 'walk';
}

const KEY = 'jt.mapLayers.v1';
const ALL: LayerId[] = [...LEG_KINDS, 'stops', 'alternatives', 'drawing', 'safety'];

class LayersState {
	hidden = $state<LayerId[]>([]);

	constructor() {
		if (!browser) return;
		try {
			const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
			if (Array.isArray(v)) this.hidden = v.filter((x): x is LayerId => ALL.includes(x));
		} catch {
			/* corrupt value: start with everything visible */
		}
	}

	visible(id: LayerId) {
		return !this.hidden.includes(id);
	}

	toggle(id: LayerId) {
		this.hidden = this.visible(id) ? [...this.hidden, id] : this.hidden.filter((x) => x !== id);
		if (browser) localStorage.setItem(KEY, JSON.stringify(this.hidden));
	}
}

export const layersState = new LayersState();
