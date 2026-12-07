<script lang="ts">
	import { untrack } from 'svelte';
	import { LngLatBounds, Popup, type GeoJSONSource, type Map as MlMap } from 'maplibre-gl';
	import polyline from '@mapbox/polyline';
	import { sliceBetweenStops, type LinePattern } from '@just-transit/core';
	import { lineLayers } from '#lib/client/line-layers.svelte.ts';
	import { routeBuilder } from '#lib/client/route-builder.svelte.ts';

	/**
	 * Draws the lines the user put on the map (whole route of each switched-on direction or branch, with its
	 * stops), and the trip being built by hand on top of them. Everything sits under the planner's routes, so a
	 * searched trip stays readable. Clicking a stop names it and, while building a trip, lets you board or get
	 * off there.
	 */
	let { map }: { map: MlMap } = $props();

	const EMPTY = { type: 'FeatureCollection' as const, features: [] };
	const BUILDER = '#7c2d12';
	const decode = (s: string | null) => (s ? (polyline.decode(s) as Array<[number, number]>) : []);
	const lonLat = (pts: Array<[number, number]>) => pts.map(([lat, lon]) => [lon, lat] as [number, number]);
	const patternPath = (p: LinePattern) => {
		const pts = decode(p.geometry);
		return pts.length >= 2 ? pts : p.stops.map((s) => [s.lat, s.lon] as [number, number]);
	};

	const below = () => (map.getLayer('alt-line') ? 'alt-line' : undefined);

	function setup() {
		if (map.getSource('jt-lines')) return;
		for (const id of ['jt-lines', 'jt-line-stops', 'jt-builder', 'jt-builder-stops'])
			map.addSource(id, { type: 'geojson', data: EMPTY });
		const before = below();
		map.addLayer(
			{
				id: 'jt-lines-casing',
				type: 'line',
				source: 'jt-lines',
				paint: { 'line-color': '#ffffff', 'line-width': ['case', ['get', 'main'], 6, 4], 'line-offset': ['get', 'offset'] },
				layout: { 'line-cap': 'round', 'line-join': 'round' }
			},
			before
		);
		map.addLayer(
			{
				id: 'jt-lines',
				type: 'line',
				source: 'jt-lines',
				paint: {
					'line-color': ['get', 'color'],
					'line-width': ['case', ['get', 'main'], 3.5, 2.5],
					'line-opacity': ['case', ['get', 'dim'], 0.35, 0.85],
					// Each direction a few pixels to its own side, so both are visible on two-way streets.
					'line-offset': ['get', 'offset'],
					'line-dasharray': ['case', ['get', 'main'], ['literal', [1, 0]], ['literal', [2, 1.5]]]
				},
				layout: { 'line-cap': 'round', 'line-join': 'round' }
			},
			before
		);
		map.addLayer(
			{
				id: 'jt-builder-walk',
				type: 'line',
				source: 'jt-builder',
				filter: ['==', ['get', 'transit'], false],
				paint: { 'line-color': '#5b5d57', 'line-width': 3, 'line-dasharray': [1, 1.5] },
				layout: { 'line-cap': 'round', 'line-join': 'round' }
			},
			before
		);
		map.addLayer(
			{
				id: 'jt-builder-casing',
				type: 'line',
				source: 'jt-builder',
				filter: ['==', ['get', 'transit'], true],
				paint: { 'line-color': BUILDER, 'line-width': 10, 'line-opacity': 0.9 },
				layout: { 'line-cap': 'round', 'line-join': 'round' }
			},
			before
		);
		map.addLayer(
			{
				id: 'jt-builder-line',
				type: 'line',
				source: 'jt-builder',
				filter: ['==', ['get', 'transit'], true],
				paint: { 'line-color': ['get', 'color'], 'line-width': 6 },
				layout: { 'line-cap': 'round', 'line-join': 'round' }
			},
			before
		);
		map.addLayer(
			{
				id: 'jt-line-stops',
				type: 'circle',
				source: 'jt-line-stops',
				// The stops of the ride being built are always shown and larger: those are the ones to click.
				filter: ['any', ['get', 'active'], ['>=', ['zoom'], 13]],
				paint: {
					'circle-radius': ['case', ['get', 'active'], 5, 3.5],
					'circle-color': '#ffffff',
					'circle-stroke-color': ['get', 'color'],
					'circle-stroke-width': ['case', ['get', 'active'], 2.5, 1.5]
				}
			},
			before
		);
		// Stop names need the style's fonts (absent in an offline test style).
		if (map.getStyle().glyphs) map.addLayer(
			{
				id: 'jt-line-stop-names',
				type: 'symbol',
				source: 'jt-line-stops',
				minzoom: 15.5,
				layout: {
					'text-field': ['get', 'name'],
					'text-font': ['Noto Sans Regular'],
					'text-size': 11,
					'text-offset': [0, 1],
					'text-anchor': 'top',
					'text-optional': true
				},
				paint: { 'text-color': '#3b3d38', 'text-halo-color': '#ffffff', 'text-halo-width': 1.2 }
			},
			before
		);
		map.addLayer(
			{
				id: 'jt-builder-stops',
				type: 'circle',
				source: 'jt-builder-stops',
				paint: {
					'circle-radius': 7,
					'circle-color': ['case', ['==', ['get', 'end'], 'board'], '#ffffff', BUILDER],
					'circle-stroke-color': BUILDER,
					'circle-stroke-width': 3
				}
			},
			before
		);

		const popup = new Popup({ closeButton: true, closeOnClick: true, offset: 10, maxWidth: '260px' });
		map.on('click', 'jt-line-stops', (e) => {
			const f = e.features?.[0];
			if (!f) return;
			const id = String(f.properties.stopId);
			const el = document.createElement('div');
			el.className = 'space-y-1.5 text-xs';
			el.dataset.testid = 'line-stop-popup';
			const name = document.createElement('p');
			name.className = 'font-medium text-sm';
			name.textContent = String(f.properties.name);
			const lines = document.createElement('p');
			lines.className = 'text-muted';
			const serving = [...new Set(map.querySourceFeatures('jt-line-stops', { filter: ['==', ['get', 'stopId'], id] }).map((x) => String(x.properties.line)))];
			lines.textContent = `Lines shown here: ${serving.join(', ')}`;
			el.append(name, lines);
			const c = routeBuilder.choicesFor(id);
			const leg = routeBuilder.legs[routeBuilder.active];
			for (const end of ['board', 'alight'] as const) {
				const idx = c[end];
				if (idx === null || !leg) continue;
				const b = document.createElement('button');
				b.type = 'button';
				b.className = 'mr-1 rounded bg-accent px-2 py-1 font-medium text-accent-fg';
				b.textContent = `${end === 'board' ? 'Board' : 'Get off'} the ${leg.line.label} here`;
				b.onclick = () => {
					routeBuilder.setStop(routeBuilder.active, end, idx);
					popup.remove();
				};
				el.append(b);
			}
			popup.setLngLat((f.geometry as GeoJSON.Point).coordinates as [number, number]).setDOMContent(el).addTo(map);
		});
		map.on('mouseenter', 'jt-line-stops', () => (map.getCanvas().style.cursor = 'pointer'));
		map.on('mouseleave', 'jt-line-stops', () => (map.getCanvas().style.cursor = ''));
	}

	$effect(() => {
		untrack(setup);
	});

	// The lines and their stops.
	$effect(() => {
		const activePattern = routeBuilder.open ? routeBuilder.pattern(routeBuilder.active) : null;
		const building = routeBuilder.open && routeBuilder.legs.length > 0;
		const lines = [];
		const stops = new Map<string, GeoJSON.Feature>();
		const drawn = lineLayers.drawn;
		const builderPatterns = routeBuilder.open ? routeBuilder.legs.map((_, i) => routeBuilder.pattern(i)).filter((p) => !!p) : [];
		const all = [...drawn.flatMap((d) => d.patterns.map((p) => ({ d: d.detail, p })))];
		// The active ride's direction is drawn even if its line layer is switched off: you need its stops.
		if (activePattern && !all.some((x) => x.p.id === activePattern.id)) {
			const d = lineLayers.details[routeBuilder.legs[routeBuilder.active]!.line.id];
			if (d) all.push({ d, p: activePattern });
		}
		for (const { d, p } of all) {
			const color = d.line.color ?? '#475569';
			lines.push({
				type: 'Feature' as const,
				properties: {
					color,
					main: p.main,
					offset: p.direction === 1 ? 2 : p.direction === 0 ? -2 : 0,
					// While building, other lines step back so the chosen ones stand out.
					dim: building && !builderPatterns.some((b) => b.id === p.id)
				},
				geometry: { type: 'LineString' as const, coordinates: lonLat(patternPath(p)) }
			});
			const active = activePattern?.id === p.id;
			for (const s of p.stops) {
				const k = `${s.id}|${d.line.id}`;
				if (stops.has(k) && !active) continue;
				stops.set(k, {
					type: 'Feature',
					properties: { stopId: s.id, name: s.name, line: d.line.label, color, active },
					geometry: { type: 'Point', coordinates: [s.lon, s.lat] }
				});
			}
		}
		(map.getSource('jt-lines') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: lines });
		(map.getSource('jt-line-stops') as GeoJSONSource | undefined)?.setData({
			type: 'FeatureCollection',
			features: [...stops.values()]
		});
	});

	// The trip being built: the timed trip from the router once there is one, else the chosen stretch of each ride.
	$effect(() => {
		const features: GeoJSON.Feature[] = [];
		const ends: GeoJSON.Feature[] = [];
		const point = (s: { lat: number; lon: number; name: string }, end: 'board' | 'alight') =>
			ends.push({ type: 'Feature', properties: { end, name: s.name }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } });
		if (routeBuilder.open && routeBuilder.timed) {
			for (const l of routeBuilder.timed.legs) {
				const pts = decode(l.geometry);
				if (pts.length < 2) continue;
				features.push({
					type: 'Feature',
					properties: { transit: l.transit, color: l.route?.color ?? '#5b5d57' },
					geometry: { type: 'LineString', coordinates: lonLat(pts) }
				});
				if (l.transit) {
					point({ ...l.from, name: l.from.name }, 'board');
					point({ ...l.to, name: l.to.name }, 'alight');
				}
			}
		} else if (routeBuilder.open) {
			routeBuilder.legs.forEach((leg, i) => {
				const p = routeBuilder.pattern(i);
				const b = routeBuilder.stop(i, 'board');
				const a = routeBuilder.stop(i, 'alight');
				const color = lineLayers.details[leg.line.id]?.line.color ?? '#475569';
				if (b) point(b, 'board');
				if (a) point(a, 'alight');
				if (p && b && a)
					features.push({
						type: 'Feature',
						properties: { transit: true, color },
						geometry: { type: 'LineString', coordinates: lonLat(sliceBetweenStops(patternPath(p), b, a)) }
					});
				const prev = i > 0 ? routeBuilder.stop(i - 1, 'alight') : null;
				if (prev && b && prev.id !== b.id)
					features.push({
						type: 'Feature',
						properties: { transit: false, color: '#5b5d57' },
						geometry: { type: 'LineString', coordinates: [[prev.lon, prev.lat], [b.lon, b.lat]] }
					});
			});
		}
		(map.getSource('jt-builder') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
		(map.getSource('jt-builder-stops') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: ends });
	});

	// Frame a line when it is added.
	$effect(() => {
		const f = lineLayers.focus;
		const d = f ? lineLayers.details[f.id] : null;
		if (!f || !d) return;
		untrack(() => {
			const pts = d.patterns.filter((p) => p.main).flatMap((p) => lonLat(patternPath(p)));
			if (pts.length < 2) return;
			const b = pts.reduce((bb, p) => bb.extend(p), new LngLatBounds(pts[0], pts[0]));
			const left = map.getContainer().clientWidth > 640 ? 230 : 40;
			map.fitBounds(b, { padding: { top: 60, bottom: 60, right: 60, left }, maxZoom: 15, duration: 400 });
			lineLayers.focus = null;
		});
	});
</script>
