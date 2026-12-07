<script lang="ts">
	import { onMount } from 'svelte';
	import {
		Map as MlMap,
		Marker,
		NavigationControl,
		LngLatBounds,
		Popup,
		setWorkerUrl,
		type GeoJSONSource,
		type FilterSpecification
	} from 'maplibre-gl';
	// MapLibre locates its worker with a runtime-computed URL that bundlers can't follow; let Vite
	// bundle the worker as its own module and hand MapLibre the resulting URL (dev and production).
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import polyline from '@mapbox/polyline';
	import { assistStroke, metersPerPixel, simplifyStroke, type Itinerary, type LatLon, type Leg, type SafetyGrid } from '@just-transit/core';
	import type { PlaceValue } from './PlaceInput.svelte';
	import { LEG_KINDS, layersState, legKind, type LayerId } from '#lib/client/layers.svelte.ts';
	import MapLayers from './MapLayers.svelte';
	import LineOverlay from './LineOverlay.svelte';
	import LinesPanel from './LinesPanel.svelte';
	import { describeLeg, type HoverLeg } from '#lib/client/compare.ts';
	import { hhmm, minutes } from '#lib/client/format.ts';

	/**
	 * MapLibre + OpenFreeMap tiles (free, no API key). Draws the selected itinerary in full color,
	 * the alternatives dimmed underneath (click one to select it), the stops where you board or
	 * get off, the endpoints and the trip's intermediate stops (numbered). Every kind of line can be hidden from the Layers panel.
	 */

	let {
		from,
		to,
		viaStops = [],
		itinerary,
		alternatives = [],
		onpick,
		onselect,
		paintMode = false,
		paintAssist = false,
		drawing = null,
		onpainted,
		safety = null,
		compare = null,
		hoverLeg = null,
		onhoverleg
	}: {
		from: PlaceValue | null;
		to: PlaceValue | null;
		/** Intermediate stops, in order: drawn as numbered markers. */
		viaStops?: PlaceValue[];
		itinerary: Itinerary | null;
		/** Other routes to draw dimmed (the selected one is skipped if present). */
		alternatives?: Itinerary[];
		onpick: (p: PlaceValue) => void;
		onselect?: (id: string) => void;
		/** While true, dragging on the map paints a route instead of panning. */
		paintMode?: boolean;
		/** Straighten the stroke into clean lines and corners (previewed while drawing). */
		paintAssist?: boolean;
		/** The painted route, [lat, lon]. */
		drawing?: LatLon[] | null;
		/** `points` is what to use; `exact` is the hand-drawn stroke (differs only when assisted). */
		onpainted?: (points: LatLon[], exact: LatLon[]) => void;
		/** Street-crime hotspots to shade (the city's top 10% cells), for day or night. */
		safety?: { grid: SafetyGrid; night: boolean } | null;
		/**
		 * Compare view: every route drawn at once, each in its own color, side by side where they
		 * share streets. Hovering a leg shows its mode, line and time.
		 */
		compare?: {
			routes: Itinerary[];
			colors: Map<string, string>;
			label: (id: string) => string;
			selectedId: string | null;
		} | null;
		/** The leg highlighted from the comparison list (or by hovering it here). */
		hoverLeg?: HoverLeg | null;
		onhoverleg?: (h: HoverLeg | null) => void;
	} = $props();
	/** Points of the stroke being painted right now. */
	let stroke = $state<LatLon[] | null>(null);
	/** Assisted mode: wobble under ~12 screen pixels is noise, whatever the zoom. */
	function assisted(pts: LatLon[]): LatLon[] {
		if (!map) return assistStroke(pts);
		return assistStroke(pts, { toleranceM: 12 * metersPerPixel(map.getZoom(), map.getCenter().lat) });
	}
	const PAINT = '#7c3aed';

	const STYLE = 'https://tiles.openfreemap.org/styles/positron';
	const WALK = '#5b5d57';
	const BIKE = '#0b6e5f';
	const CAR = '#b45309';
	const EMPTY = { type: 'FeatureCollection' as const, features: [] };
	let el: HTMLDivElement;
	let map = $state<MlMap | null>(null);
	let markers: Marker[] = [];

	const decode = (l: Leg) =>
		l.geometry ? polyline.decode(l.geometry).map(([lat, lon]) => [lon, lat] as [number, number]) : null;
	const legColor = (l: Leg) => l.route?.color ?? (l.mode === 'BICYCLE' ? BIKE : l.mode === 'CAR' ? CAR : WALK);

	function lineFeatures(it: Itinerary) {
		return it.legs.flatMap((l) => {
			const coords = decode(l);
			if (!coords) return [];
			return [
				{
					type: 'Feature' as const,
					// solid: rides and car legs are drawn solid, walking and cycling dotted.
					properties: { id: it.id, transit: l.transit, solid: l.transit || l.mode === 'CAR', kind: legKind(l), color: legColor(l) },
					geometry: { type: 'LineString' as const, coordinates: coords }
				}
			];
		});
	}

	function stopFeatures(it: Itinerary) {
		const seen = new Set<string>();
		return it.legs
			.filter((l) => l.transit)
			.flatMap((l) =>
				[l.from, l.to].map((p) => ({ p, l }))
			)
			.filter(({ p }) => {
				const k = `${p.lat},${p.lon}`;
				return seen.has(k) ? false : (seen.add(k), true);
			})
			.map(({ p, l }) => ({
				type: 'Feature' as const,
				properties: {
					name: p.name,
					line: l.route?.shortName ?? '',
					color: legColor(l),
					kind: legKind(l)
				},
				geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] }
			}));
	}

	const others = $derived(alternatives.filter((a) => a.id !== itinerary?.id));
	/** Layer toggles only list what is actually on the map right now. */
	const present = $derived.by(() => {
		const kinds = new Set<LayerId>();
		for (const it of [...(itinerary ? [itinerary] : []), ...others, ...(compare?.routes ?? [])])
			for (const l of it.legs) kinds.add(legKind(l));
		const ids: LayerId[] = LEG_KINDS.filter((k) => kinds.has(k));
		if (itinerary?.legs.some((l) => l.transit)) ids.push('stops');
		if (others.length) ids.push('alternatives');
		if (drawing?.length) ids.push('drawing');
		// Hotspots are a background layer: always offered, whatever is planned.
		ids.push('safety');
		return ids;
	});

	onMount(() => {
		setWorkerUrl(workerUrl);
		const m = new MlMap({
			container: el,
			style: STYLE,
			center: [-58.437, -34.6075],
			zoom: 11.3,
			attributionControl: {
				compact: true,
				// CC BY 2.5 AR: the bus, subte and train GTFS come from the City (API Transporte or its BA Data copies).
				customAttribution:
					'Transit data © <a href="https://data.buenosaires.gob.ar" target="_blank" rel="noopener">GCBA · Buenos Aires Data</a> (CC BY 2.5 AR)'
			}
		});
		m.addControl(new NavigationControl({ showCompass: false }), 'top-right');
		const hover = new Popup({ closeButton: false, closeOnClick: false, offset: 8 });
		m.on('click', (e) => {
			if (paintMode) return;
			// A stop of a line shown on the map opens its own popup (LineOverlay) instead of placing a point.
			if (m.getLayer('jt-line-stops') && m.queryRenderedFeatures(e.point, { layers: ['jt-line-stops'] }).length) return;
			// Clicking a dimmed alternative selects it instead of placing a point.
			const hit = m.getLayer('alt-hit') ? m.queryRenderedFeatures(e.point, { layers: ['alt-hit'] })[0] : undefined;
			if (hit && onselect) return onselect(String(hit.properties.id));
			const cmp = m.getLayer('compare-hit') ? m.queryRenderedFeatures(e.point, { layers: ['compare-hit'] })[0] : undefined;
			if (cmp && onselect) return onselect(String(cmp.properties.routeId));
			onpick({
				label: `${e.lngLat.lat.toFixed(5)}, ${e.lngLat.lng.toFixed(5)}`,
				lat: e.lngLat.lat,
				lon: e.lngLat.lng
			});
		});
		// Painting: pointer down → move → up draws one stroke. Pointer events cover mouse, pen and touch.
		const canvas = m.getCanvasContainer();
		const at = (e: PointerEvent): LatLon => {
			const r = canvas.getBoundingClientRect();
			const ll = m.unproject([e.clientX - r.left, e.clientY - r.top]);
			return [ll.lat, ll.lng];
		};
		canvas.addEventListener('pointerdown', (e) => {
			if (!paintMode || e.button > 0) return;
			e.preventDefault();
			canvas.setPointerCapture(e.pointerId);
			stroke = [at(e)];
		});
		canvas.addEventListener('pointermove', (e) => {
			if (stroke) stroke.push(at(e));
		});
		const finish = () => {
			if (!stroke) return;
			const exact = simplifyStroke(stroke);
			const pts = paintAssist ? assisted(stroke) : exact;
			stroke = null;
			if (pts.length >= 2) onpainted?.(pts, exact);
		};
		canvas.addEventListener('pointerup', finish);
		canvas.addEventListener('pointercancel', () => (stroke = null));
		m.on('load', () => {
			m.addSource('safety', { type: 'geojson', data: EMPTY });
			m.addLayer({
				id: 'safety-fill',
				type: 'fill',
				source: 'safety',
				paint: {
					'fill-color': '#dc2626',
					'fill-opacity': ['interpolate', ['linear'], ['get', 'rel'], 3, 0.12, 12, 0.4]
				}
			});
			m.addSource('drawing', { type: 'geojson', data: EMPTY });
			// Under everything else: a wide translucent brush stroke, so the routes stay readable on top.
			m.addLayer({
				id: 'drawing-line',
				type: 'line',
				source: 'drawing',
				paint: { 'line-color': PAINT, 'line-opacity': 0.28, 'line-width': 16, 'line-blur': 1 },
				layout: { 'line-cap': 'round', 'line-join': 'round' }
			});
			m.addLayer({
				id: 'drawing-center',
				type: 'line',
				source: 'drawing',
				paint: { 'line-color': PAINT, 'line-opacity': 0.9, 'line-width': 2, 'line-dasharray': [2, 2] },
				layout: { 'line-cap': 'round', 'line-join': 'round' }
			});
			// Assisted painting: the hand-drawn stroke stays faintly visible under the corrected line.
			m.addSource('stroke-raw', { type: 'geojson', data: EMPTY });
			m.addLayer({
				id: 'stroke-raw',
				type: 'line',
				source: 'stroke-raw',
				paint: { 'line-color': PAINT, 'line-opacity': 0.45, 'line-width': 2 },
				layout: { 'line-cap': 'round', 'line-join': 'round' }
			});
			m.addSource('alts', { type: 'geojson', data: EMPTY });
			m.addSource('route', { type: 'geojson', data: EMPTY });
			m.addSource('stops', { type: 'geojson', data: EMPTY });
			m.addLayer({
				id: 'alt-line',
				type: 'line',
				source: 'alts',
				paint: {
					'line-color': ['get', 'color'],
					'line-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.75, 0.3],
					'line-width': ['case', ['get', 'solid'], 4, 2],
					'line-dasharray': ['case', ['get', 'solid'], ['literal', [1, 0]], ['literal', [1, 1.5]]]
				},
				layout: { 'line-cap': 'round', 'line-join': 'round' }
			});
			// Wide invisible line: makes the thin dimmed routes easy to hover and click.
			m.addLayer({
				id: 'alt-hit',
				type: 'line',
				source: 'alts',
				paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 14 }
			});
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
					'line-width': ['case', ['get', 'solid'], 5, 3],
					'line-dasharray': ['case', ['get', 'solid'], ['literal', [1, 0]], ['literal', [1, 1.5]]]
				},
				layout: { 'line-cap': 'round', 'line-join': 'round' }
			});
			// Compare view: one color per route. Routes are offset sideways so shared streets show
			// every route that uses them; walking is dotted, as for a single route.
			m.addSource('compare', { type: 'geojson', data: EMPTY });
			m.addLayer({
				id: 'compare-casing',
				type: 'line',
				source: 'compare',
				paint: {
					'line-color': '#ffffff',
					'line-width': ['case', ['get', 'transit'], 8, 5],
					'line-offset': ['get', 'offset'],
					'line-opacity': ['case', ['get', 'transit'], 1, 0.8]
				},
				layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'z'] }
			});
			m.addLayer({
				id: 'compare-line',
				type: 'line',
				source: 'compare',
				paint: {
					'line-color': ['get', 'color'],
					'line-width': [
						'+',
						['case', ['get', 'transit'], 5, 3],
						['case', ['boolean', ['feature-state', 'hover'], false], 3, 0],
						['case', ['get', 'selected'], 1, 0]
					],
					'line-offset': ['get', 'offset'],
					'line-dasharray': ['case', ['get', 'transit'], ['literal', [1, 0]], ['literal', [1, 1.2]]]
				},
				layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'z'] }
			});
			m.addLayer({
				id: 'compare-hit',
				type: 'line',
				source: 'compare',
				paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 14, 'line-offset': ['get', 'offset'] }
			});
			m.addLayer({
				id: 'stops',
				type: 'circle',
				source: 'stops',
				paint: {
					'circle-radius': 5,
					'circle-color': '#ffffff',
					'circle-stroke-color': ['get', 'color'],
					'circle-stroke-width': 3
				}
			});

			let hoverId: string | number | undefined;
			const clearHover = () => {
				if (hoverId !== undefined) m.setFeatureState({ source: 'alts', id: hoverId }, { hover: false });
				hoverId = undefined;
			};
			m.on('mousemove', 'alt-hit', (e) => {
				const f = e.features?.[0];
				if (!f) return;
				m.getCanvas().style.cursor = 'pointer';
				clearHover();
				hoverId = f.id;
				if (hoverId !== undefined) m.setFeatureState({ source: 'alts', id: hoverId }, { hover: true });
			});
			m.on('mouseleave', 'alt-hit', () => {
				m.getCanvas().style.cursor = '';
				clearHover();
			});
			m.on('mouseenter', 'stops', (e) => {
				const f = e.features?.[0];
				if (!f) return;
				const p = f.properties;
				hover
					.setLngLat((f.geometry as GeoJSON.Point).coordinates as [number, number])
					.setText(p.line ? `${p.name} · ${p.line}` : p.name)
					.addTo(m);
			});
			m.on('mouseleave', 'stops', () => hover.remove());
			m.on('mousemove', 'compare-hit', (e) => {
				const f = e.features?.[0];
				if (!f) return;
				m.getCanvas().style.cursor = 'pointer';
				pointerAt = [e.lngLat.lng, e.lngLat.lat];
				legPopup.setLngLat(pointerAt);
				const h = { routeId: String(f.properties.routeId), leg: Number(f.properties.leg) };
				if (h.routeId !== hoverLeg?.routeId || h.leg !== hoverLeg?.leg) onhoverleg?.(h);
			});
			m.on('mouseleave', 'compare-hit', () => {
				m.getCanvas().style.cursor = '';
				pointerAt = null;
				onhoverleg?.(null);
			});
			map = m;
		});
		return () => m.remove();
	});

	// Data: the selected route, its stops and the dimmed alternatives. Refit only when the selected
	// route or the endpoints change, never when a layer is toggled.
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
		viaStops.forEach((p, i) => {
			const el = document.createElement('div');
			el.className =
				'grid size-6 place-items-center rounded-full border-2 border-white bg-via text-xs font-bold text-via-fg shadow';
			el.textContent = String(i + 1);
			el.title = `Stop ${i + 1}: ${p.label}`;
			el.setAttribute('data-testid', 'stop-marker');
			markers.push(new Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(m));
			pts.push([p.lon, p.lat]);
		});
		const features = itinerary ? lineFeatures(itinerary) : [];
		for (const f of features) pts.push(...f.geometry.coordinates);
		for (const [lat, lon] of drawing ?? []) pts.push([lon, lat]);
		for (const r of compare?.routes ?? []) for (const l of r.legs) pts.push(...(decode(l) ?? []));
		(m.getSource('route') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
		(m.getSource('stops') as GeoJSONSource | undefined)?.setData({
			type: 'FeatureCollection',
			features: itinerary ? stopFeatures(itinerary) : []
		});
		if (pts.length >= 2) {
			const b = pts.reduce((bb, p) => bb.extend(p), new LngLatBounds(pts[0], pts[0]));
			// Keep the route clear of the Layers panel in the top-left corner.
			const left = el.clientWidth > 640 ? 230 : 60;
			m.fitBounds(b, { padding: { top: 60, bottom: 60, right: 60, left }, maxZoom: 15, duration: 400 });
		} else if (pts.length === 1) {
			m.easeTo({ center: pts[0], zoom: 14 });
		}
	});

	$effect(() => {
		if (!map) return;
		const features = others.flatMap(lineFeatures).map((f, i) => ({ ...f, id: i }));
		(map.getSource('alts') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
	});

	// Compare view: all compared routes, in their colors. Feature ids encode route and leg so the
	// hovered leg can be highlighted from the list.
	const compareFeatures = $derived.by(() => {
		if (!compare) return [];
		const { routes, colors, selectedId } = compare;
		const n = routes.length;
		return routes.flatMap((it, r) =>
			it.legs.flatMap((l, i) => {
				const coords = decode(l);
				if (!coords) return [];
				return [
					{
						type: 'Feature' as const,
						id: r * 1000 + i,
						properties: {
							routeId: it.id,
							leg: i,
							transit: l.transit,
							kind: legKind(l),
							color: colors.get(it.id) ?? '#888',
							selected: it.id === selectedId,
							offset: (r - (n - 1) / 2) * 5,
							z: (it.id === selectedId ? 100 : r * 2) + (l.transit ? 1 : 0)
						},
						geometry: { type: 'LineString' as const, coordinates: coords }
					}
				];
			})
		);
	});
	$effect(() => {
		if (!map) return;
		(map.getSource('compare') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: compareFeatures });
	});

	// The hovered leg: thicker on the map, with its mode, line and time in a popup.
	const legPopup = new Popup({ closeButton: false, closeOnClick: false, offset: 10, className: 'leg-popup' });
	let hoveredFid: number | null = null;
	/** Where the pointer is while it hovers a compared route on the map. */
	let pointerAt: [number, number] | null = null;
	$effect(() => {
		if (!map) return;
		const m = map;
		const it = compare?.routes.find((r) => r.id === hoverLeg?.routeId);
		const l = it && hoverLeg ? it.legs[hoverLeg.leg] : undefined;
		const r = it ? compare!.routes.indexOf(it) : -1;
		const fid = l ? r * 1000 + hoverLeg!.leg : null;
		if (hoveredFid !== null && hoveredFid !== fid) m.setFeatureState({ source: 'compare', id: hoveredFid }, { hover: false });
		hoveredFid = fid;
		if (fid === null || !it || !l) {
			legPopup.remove();
			return;
		}
		void compareFeatures; // re-apply after the data is replaced
		m.setFeatureState({ source: 'compare', id: fid }, { hover: true });
		const d = describeLeg(l);
		const el = document.createElement('div');
		el.className = 'text-xs';
		el.innerHTML = `<div class="flex items-center gap-1.5 font-semibold"><span class="inline-block size-2.5 rounded-full"></span><span></span></div><div class="text-[11px]"></div>`;
		(el.querySelector('span') as HTMLElement).style.background = compare!.colors.get(it.id) ?? '#888';
		el.querySelectorAll('span')[1]!.textContent = `${compare!.label(it.id)} · ${d.icon} ${d.label}`;
		el.querySelector('div > div:last-child')!.textContent =
			`${minutes(l.durationS)} of ${minutes(it.durationS)} · ${hhmm(l.start)}–${hhmm(l.end)}`;
		el.setAttribute('data-testid', 'leg-popup');
		// Hovered in the list, there is no pointer on the map: anchor the popup at the leg's middle.
		const coords = decode(l);
		legPopup.setLngLat(pointerAt ?? coords?.[Math.floor(coords.length / 2)] ?? [l.from.lon, l.from.lat]);
		legPopup.setDOMContent(el).addTo(m);
	});

	// The painted route (or the stroke in progress).
	$effect(() => {
		if (!map) return;
		const line = (pts: LatLon[] | null) =>
			pts && pts.length >= 2
				? ({
						type: 'Feature',
						properties: {},
						geometry: { type: 'LineString', coordinates: pts.map(([lat, lon]) => [lon, lat]) }
					} as const)
				: EMPTY;
		// While painting in assisted mode, preview the corrected line over the faint hand stroke.
		const preview = stroke && paintAssist;
		const pts = stroke ? (preview ? assisted(stroke) : stroke) : drawing;
		(map.getSource('drawing') as GeoJSONSource | undefined)?.setData(line(pts));
		(map.getSource('stroke-raw') as GeoJSONSource | undefined)?.setData(line(preview ? stroke : null));
	});

	// Street-crime hotspots: one square per grid cell at or above the hotspot level.
	$effect(() => {
		if (!map) return;
		const features = [];
		if (safety) {
			const { grid, night } = safety;
			const { dLat, dLon, lat0, lon0 } = grid.meta;
			for (const [k, v] of Object.entries(grid.cells)) {
				const rel = night ? v[1] : v[0];
				if (rel < grid.hotspot) continue;
				const [r, c] = k.split(',').map(Number) as [number, number];
				const [s, w] = [lat0 + r * dLat, lon0 + c * dLon];
				features.push({
					type: 'Feature' as const,
					properties: { rel },
					geometry: {
						type: 'Polygon' as const,
						coordinates: [[[w, s], [w + dLon, s], [w + dLon, s + dLat], [w, s + dLat], [w, s]]]
					}
				});
			}
		}
		(map.getSource('safety') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
	});

	// Paint mode: dragging paints instead of panning.
	$effect(() => {
		if (!map) return;
		if (paintMode) {
			map.dragPan.disable();
			map.getCanvas().style.cursor = 'crosshair';
		} else {
			map.dragPan.enable();
			map.getCanvas().style.cursor = '';
		}
	});

	// Layer visibility: filters by leg kind, plus whole-layer toggles for stops and alternatives.
	$effect(() => {
		if (!map) return;
		const m = map;
		const kinds = LEG_KINDS.filter((k) => layersState.visible(k));
		const byKind: FilterSpecification = ['in', ['get', 'kind'], ['literal', kinds]];
		m.setFilter('route-line', byKind);
		m.setFilter('route-casing', ['all', ['==', ['get', 'transit'], true], byKind]);
		m.setFilter('stops', byKind);
		m.setFilter('alt-line', byKind);
		m.setFilter('alt-hit', byKind);
		for (const id of ['compare-casing', 'compare-line', 'compare-hit']) m.setFilter(id, byKind);
		const vis = (on: boolean) => (on ? 'visible' : 'none');
		m.setLayoutProperty('stops', 'visibility', vis(layersState.visible('stops')));
		m.setLayoutProperty('safety-fill', 'visibility', vis(layersState.visible('safety')));
		for (const id of ['drawing-line', 'drawing-center', 'stroke-raw'])
			m.setLayoutProperty(id, 'visibility', vis(layersState.visible('drawing')));
		for (const id of ['alt-line', 'alt-hit'])
			m.setLayoutProperty(id, 'visibility', vis(layersState.visible('alternatives')));
	});
</script>

<div bind:this={el} class="h-full w-full" aria-label="Map" data-paint-mode={paintMode || undefined}></div>
{#if paintMode}
	<div class="pointer-events-none absolute inset-x-0 top-2 z-10 mx-auto w-fit rounded-full bg-paint px-3 py-1 text-xs font-medium text-paint-fg shadow" role="status">
		✎ Drag on the map to paint your route, from start to end{paintAssist ? ' · assisted: wobbles become straight lines' : ''}
	</div>
{/if}
{#if present.length}
	<div class="absolute top-2 left-2 z-10">
		<MapLayers ids={present} />
	</div>
{/if}
{#if map}<LineOverlay {map} />{/if}
<div class="absolute bottom-8 left-2 z-10">
	<LinesPanel />
</div>
