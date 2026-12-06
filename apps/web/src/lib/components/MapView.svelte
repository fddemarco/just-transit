<script lang="ts">
	import { onMount } from 'svelte';
	import {
		Map as MlMap,
		Marker,
		NavigationControl,
		LngLatBounds,
		setWorkerUrl,
		type GeoJSONSource
	} from 'maplibre-gl';
	// MapLibre locates its worker with a runtime-computed URL that bundlers can't follow; let Vite
	// bundle the worker as its own module and hand MapLibre the resulting URL (dev and production).
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import polyline from '@mapbox/polyline';
	import type { Itinerary } from '@just-transit/core';
	import type { PlaceValue } from './PlaceInput.svelte';

	/** MapLibre + OpenFreeMap tiles (free, no API key). Draws the selected itinerary, endpoints and intermediate stops. */

	let {
		from,
		to,
		stops = [],
		itinerary,
		onpick
	}: {
		from: PlaceValue | null;
		to: PlaceValue | null;
		/** Intermediate stops, in order: drawn as numbered markers. */
		stops?: PlaceValue[];
		itinerary: Itinerary | null;
		onpick: (p: PlaceValue) => void;
	} = $props();

	const STYLE = 'https://tiles.openfreemap.org/styles/positron';
	let el: HTMLDivElement;
	let map = $state<MlMap | null>(null);
	let markers: Marker[] = [];

	onMount(() => {
		setWorkerUrl(workerUrl);
		const m = new MlMap({
			container: el,
			style: STYLE,
			center: [-58.437, -34.6075],
			zoom: 11.3,
			attributionControl: { compact: true }
		});
		m.addControl(new NavigationControl({ showCompass: false }), 'top-right');
		m.on('click', (e) =>
			onpick({
				label: `${e.lngLat.lat.toFixed(5)}, ${e.lngLat.lng.toFixed(5)}`,
				lat: e.lngLat.lat,
				lon: e.lngLat.lng
			})
		);
		m.on('load', () => {
			m.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
			m.addLayer({
				id: 'route-casing',
				type: 'line',
				source: 'route',
				filter: ['==', ['get', 'transit'], true],
				paint: { 'line-color': '#ffffff', 'line-width': 8 },
				layout: { 'line-cap': 'round', 'line-join': 'round' }
			});
			m.addLayer({
				id: 'route-line',
				type: 'line',
				source: 'route',
				paint: {
					'line-color': ['get', 'color'],
					'line-width': ['case', ['get', 'transit'], 5, 3],
					'line-dasharray': ['case', ['get', 'transit'], ['literal', [1, 0]], ['literal', [1, 1.5]]]
				},
				layout: { 'line-cap': 'round', 'line-join': 'round' }
			});
			map = m;
		});
		return () => m.remove();
	});

	$effect(() => {
		if (!map) return;
		const m = map;
		markers.forEach((k) => k.remove());
		markers = [];
		const pts: [number, number][] = [];
		for (const [p, color] of [
			[from, '#0b6e5f'],
			[to, '#b42318']
		] as const) {
			if (!p) continue;
			markers.push(new Marker({ color }).setLngLat([p.lon, p.lat]).addTo(m));
			pts.push([p.lon, p.lat]);
		}
		stops.forEach((p, i) => {
			const el = document.createElement('div');
			el.className =
				'grid size-6 place-items-center rounded-full border-2 border-white bg-via text-xs font-bold text-via-fg shadow';
			el.textContent = String(i + 1);
			el.title = `Stop ${i + 1}: ${p.label}`;
			el.setAttribute('data-testid', 'stop-marker');
			markers.push(new Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(m));
			pts.push([p.lon, p.lat]);
		});
		const features = (itinerary?.legs ?? []).flatMap((l) => {
			if (!l.geometry) return [];
			const coords = polyline.decode(l.geometry).map(([lat, lon]) => [lon, lat] as [number, number]);
			pts.push(...coords);
			return [
				{
					type: 'Feature' as const,
					properties: {
						transit: l.transit,
						color: l.route?.color ?? (l.mode === 'BICYCLE' ? '#0b6e5f' : '#5b5d57')
					},
					geometry: { type: 'LineString' as const, coordinates: coords }
				}
			];
		});
		(m.getSource('route') as GeoJSONSource | undefined)?.setData({
			type: 'FeatureCollection',
			features
		});
		if (pts.length >= 2) {
			const b = pts.reduce((bb, p) => bb.extend(p), new LngLatBounds(pts[0], pts[0]));
			m.fitBounds(b, { padding: 60, maxZoom: 15, duration: 400 });
		} else if (pts.length === 1) {
			m.easeTo({ center: pts[0], zoom: 14 });
		}
	});
</script>

<div bind:this={el} class="h-full w-full" aria-label="Map"></div>
