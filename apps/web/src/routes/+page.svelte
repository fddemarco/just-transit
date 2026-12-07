<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { rememberMapUrl } from '#lib/client/last-trip.ts';
	import {
		decodePolyline,
		describeReason,
		describeRelax,
		encodePolyline,
		isNight,
		enhanceRoute,
		matchDrawing,
		type LatLon,
		evaluatePlan,
		markUnavailable,
		routerKey,
		MAX_VIA_STOPS,
		type Applied,
		type AppliedWhere,
		type Itinerary,
		type LineRef,
		type Prefs,
		type Ranked,
		type Relax
	} from '@just-transit/core';
	import { clock, prefsState } from '#lib/client/prefs.svelte.ts';
	import { safetyState } from '#lib/client/safety.svelte.ts';
	import { paintSettings } from '#lib/client/paint.svelte.ts';
	import { layersState } from '#lib/client/layers.svelte.ts';
	import { healthState, queryTiming } from '#lib/client/health.svelte.ts';
	import { localInputValue, toBaIso } from '#lib/client/format.ts';
	import { compareColors, type HoverLeg } from '#lib/client/compare.ts';
	import PlaceInput, { type PlaceValue } from '#lib/components/PlaceInput.svelte';
	import MapView from '#lib/components/MapView.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import ItinerarySummary from '#lib/components/ItinerarySummary.svelte';
	import ItineraryDetail from '#lib/components/ItineraryDetail.svelte';
	import RouteCompare from '#lib/components/RouteCompare.svelte';
	import PaintedRoute from '#lib/components/PaintedRoute.svelte';
	import RouteBuilder from '#lib/components/RouteBuilder.svelte';
	import InfoTip from '#lib/components/InfoTip.svelte';
	import { HELP } from '#lib/client/help.ts';

	interface Loaded {
		itineraries: Itinerary[];
		nextCursor: string | null;
		hasNextPage: boolean;
		applied: Applied[];
		source: 'otp' | 'fixture';
		routingErrors: Array<{ code: string; description: string }>;
	}

	// The trip lives in the URL (?from=lat,lon,name&via=lat,lon,stay,name…&to=…&when=…&time=…), so it survives a trip
	// to Preferences and back, reloads, and can be shared or bookmarked.
	const encodePlace = (p: PlaceValue) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)},${p.label}`;
	function decodePlace(v: string | null): PlaceValue | null {
		const m = v?.match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(.*)$/s);
		return m ? { lat: Number(m[1]), lon: Number(m[2]), label: m[3] || 'Point on the map' } : null;
	}
	/** An intermediate stop row in the form. Empty rows (place === null) are ignored when searching. */
	interface StopRow {
		place: PlaceValue | null;
		/** Minutes to stay there; 0 = just pass by. */
		stay: number;
	}
	const encodeStop = (s: StopRow & { place: PlaceValue }) =>
		`${s.place.lat.toFixed(6)},${s.place.lon.toFixed(6)},${s.stay},${s.place.label}`;
	function decodeStop(v: string): StopRow | null {
		const m = v.match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(\d+),(.*)$/s);
		return m
			? { place: { lat: Number(m[1]), lon: Number(m[2]), label: m[4] || 'Point on the map' }, stay: Number(m[3]) }
			: null;
	}
	const STAY_OPTIONS = [0, 5, 10, 15, 30, 60, 120];

	// Read the real browser URL: for history entries created by shallow routing, SvelteKit's
	// page.url reports the pre-shallow URL when navigating back to them.
	const sp = new URLSearchParams(location.search);
	const initialWhen = sp.get('when');

	let from = $state<PlaceValue | null>(decodePlace(sp.get('from')));
	let to = $state<PlaceValue | null>(decodePlace(sp.get('to')));
	let stops = $state<StopRow[]>(
		sp.getAll('via').flatMap((v) => decodeStop(v) ?? []).slice(0, MAX_VIA_STOPS)
	);
	const filledStops = $derived(stops.filter((s): s is StopRow & { place: PlaceValue } => !!s.place));
	let whenType = $state<'now' | 'depart' | 'arrive'>(
		initialWhen === 'depart' ? 'depart' : initialWhen === 'arrive' ? 'arrive' : 'now'
	);
	let whenLocal = $state(sp.get('time') ?? localInputValue());

	/** The route painted on the map ([lat, lon]); kept in the URL as an encoded polyline (?paint=…). */
	function decodeDrawing(v: string | null): LatLon[] | null {
		if (!v) return null;
		try {
			const pts = decodePolyline(v);
			return pts.length >= 2 && pts.every(([a, b]) => Number.isFinite(a) && Number.isFinite(b)) ? pts : null;
		} catch {
			return null;
		}
	}
	const initialDrawing = decodeDrawing(sp.get('paint'));
	let drawing = $state<LatLon[] | null>(initialDrawing);
	let painting = $state(false);

	$effect(() => {
		const q = new URLSearchParams();
		if (from) q.set('from', encodePlace(from));
		for (const s of filledStops) q.append('via', encodeStop(s));
		if (to) q.set('to', encodePlace(to));
		if (drawing) q.set('paint', encodePolyline(drawing));
		if (whenType !== 'now') {
			q.set('when', whenType);
			q.set('time', whenLocal);
		}
		const next = q.size ? `?${q}` : '/';
		// While Preferences is open over the map the URL is /preferences; leave it alone.
		if (page.state.preferences) return;
		rememberMapUrl(next.startsWith('?') ? `/${next}` : next);
		if (location.search !== (q.size ? `?${q}` : '')) {
			goto(next, { replace: true, shallow: true, reset: false });
		}
	});

	let loaded = $state<Loaded | null>(null);
	let status = $state<'idle' | 'loading' | 'more'>('idle');

	/* Query timer: counts up live while a search runs, then shows the final time and its split (Server-Timing). */
	let searchStart = $state(0);
	let elapsedMs = $state(0);
	$effect(() => {
		if (status === 'idle') return;
		searchStart = performance.now();
		elapsedMs = 0;
		const t = setInterval(() => (elapsedMs = performance.now() - searchStart), 100);
		return () => clearInterval(t);
	});
	const secs = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
	let error = $state<string | null>(null);
	let selectedId = $state<string | null>(null);
	let expanded = $state<Record<string, boolean>>({});
	let toast = $state<{ text: string; undo: () => void } | null>(null);
	let view = $state<'paint' | 'list' | 'compare'>(initialDrawing ? 'paint' : 'list');
	/** The user's pick of "your route" among the matches; null = the best match. */
	let yoursId = $state<string | null>(null);
	/** Routes picked for comparison; null means "the top 3 options". */
	let compareIds = $state<string[] | null>(null);
	const MAX_COMPARE = 3;
	let reqId = 0;

	const prefs = $derived(prefsState.prefs);
	// Settings that change the router request. Filter/ranking-only changes re-evaluate locally.
	const rKey = $derived(routerKey(prefs, clock.now));
	const queryKey = $derived(
		from && to
			? JSON.stringify({ from, to, stops: filledStops, paint: !!drawing, whenType, whenLocal: whenType === 'now' ? null : whenLocal })
			: null
	);

	function buildQuery(after?: string) {
		const at = toBaIso(whenType === 'now' ? localInputValue() : whenLocal);
		return {
			from: from!,
			to: to!,
			...(filledStops.length
				? {
						via: filledStops.map((s) => ({
							...s.place,
							...(s.stay ? { stayMinutes: s.stay } : {})
						}))
					}
				: {}),
			dateTime: { type: whenType === 'arrive' ? ('arrive' as const) : ('depart' as const), at },
			...(after ? { after } : {})
		};
	}

	async function request(after?: string) {
		const t0 = performance.now();
		const res = await fetch('/api/plan', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ prefs: $state.snapshot(prefs), query: buildQuery(after), paint: !!drawing })
		});
		const body = await res.json();
		healthState.lastQuery = queryTiming(res, performance.now() - t0);
		// The routing engine failing is news for the status indicator too.
		if (res.status === 503 || res.status === 502) void healthState.check();
		if (!res.ok) throw new Error(body.error ?? `Error ${res.status}`);
		return body as Loaded;
	}

	async function search() {
		const id = ++reqId;
		status = 'loading';
		error = null;
		try {
			const r = await request();
			if (id !== reqId) return;
			loaded = r;
			selectedId = null;
			expanded = {};
			compareIds = null;
			yoursId = null;
		} catch (e) {
			if (id === reqId) error = (e as Error).message;
		} finally {
			if (id === reqId) status = 'idle';
		}
	}

	async function loadMore() {
		if (!loaded?.nextCursor) return;
		const id = reqId;
		status = 'more';
		try {
			const r = await request(loaded.nextCursor);
			if (id !== reqId || !loaded) return;
			loaded.itineraries = [...loaded.itineraries, ...r.itineraries];
			loaded.nextCursor = r.nextCursor;
			loaded.hasNextPage = r.hasNextPage;
		} catch (e) {
			error = (e as Error).message;
		} finally {
			status = 'idle';
		}
	}

	// Search when the trip or any router-affecting preference changes.
	$effect(() => {
		if (queryKey === null) return;
		void rKey;
		untrack(search);
	});

	const ev = $derived(loaded ? evaluatePlan(loaded.itineraries, prefs) : null);
	const all = $derived(
		ev ? [...ev.groups.flatMap((g) => [g.best, ...g.similar]), ...ev.hidden.map((h) => h.itinerary)] : []
	);
	/* Painted route: the best-matching itinerary is "yours"; similar shown options enhance it. */
	const matches = $derived(drawing && all.length ? matchDrawing(all, drawing) : []);
	const yourMatch = $derived(matches.find((m) => m.itinerary.id === yoursId) ?? matches[0] ?? null);
	const enhancement = $derived(
		yourMatch && ev
			? enhanceRoute(yourMatch.itinerary, ev.groups.flatMap((g) => [g.best, ...g.similar]), prefs, safetyState.grid)
			: null
	);
	const suggested = $derived(
		enhancement
			? [...new Map([...enhancement.faster, ...enhancement.cheaper, ...enhancement.safer, ...enhancement.steadier].map((s) => [s.itinerary.id, s.itinerary])).values()]
			: []
	);

	const rankOf = (id: string) => {
		const i = ev?.groups.findIndex((g) => g.best.id === id || g.similar.some((s) => s.id === id)) ?? -1;
		return i >= 0 ? i + 1 : null;
	};
	const compared = $derived<Ranked[]>(
		compareIds === null
			? (ev?.groups.slice(0, MAX_COMPARE).map((g) => g.best) ?? [])
			: compareIds.flatMap((id) => all.filter((i) => i.id === id))
	);
	const isCompared = (id: string) => compared.some((c) => c.id === id);
	// In compare view the selection is always one of the compared routes.
	const selected = $derived<Ranked | null>(
		all.find((i) => i.id === selectedId && (view !== 'compare' || isCompared(i.id))) ??
			(view === 'paint' ? yourMatch?.itinerary : null) ??
			(view === 'compare' ? compared[0] : null) ??
			ev?.groups[0]?.best ??
			null
	);

	function toggleCompare(id: string) {
		const ids = compared.map((c) => c.id);
		compareIds = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id].slice(-MAX_COMPARE);
	}
	const compareLabel = (id: string) => (id === yourMatch?.itinerary.id ? '✎ Yours' : null);
	const compareName = (id: string) => compareLabel(id) ?? `#${rankOf(id) ?? '–'}`;
	/** One color per compared route (map, timeline and table). */
	const compareColor = $derived(compareColors(compared.map((c) => c.id), rankOf));
	/** The leg under the pointer in the comparison (list or map). */
	let hoverLeg = $state<HoverLeg | null>(null);
	/** Dimmed on the map: the other options' best departures in the list. Compare view draws its own. */
	const mapAlternatives = $derived(
		view === 'compare'
			? []
			: view === 'paint'
				? [...(yourMatch ? [yourMatch.itinerary] : []), ...suggested]
				: (ev?.groups.slice(0, 5).map((g) => g.best) ?? [])
	);

	// The safety grid is fetched once the hotspots layer is on, or a painted route needs its street-safety figures.
	$effect(() => {
		if (drawing || layersState.visible('safety')) safetyState.load();
	});

	function startPainting() {
		painting = !painting;
	}
	/**
	 * After an assisted paint, the other version of the same stroke: the exact hand drawing (Ctrl+Z
	 * switches to it) or, after that, the assisted one again (Ctrl+Shift+Z / Ctrl+Y).
	 */
	let paintSwap = $state<{ other: LatLon[]; showing: 'assisted' | 'exact' } | null>(null);
	/** Same precision as the ?paint= URL, so a reload gives exactly the same trip. */
	const round5 = (pts: LatLon[]) => pts.map(([a, b]) => [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5] as LatLon);
	function useDrawing(pts: LatLon[]) {
		drawing = pts;
		layersState.set('safety', true);
		const [a, b] = [pts[0]!, pts.at(-1)!];
		from = { lat: a[0], lon: a[1], label: 'Start of your painted route' };
		to = { lat: b[0], lon: b[1], label: 'End of your painted route' };
		selectedId = null;
		yoursId = null;
	}
	function painted(stroke: LatLon[], exact: LatLon[]) {
		painting = false;
		const pts = round5(stroke);
		useDrawing(pts);
		stops = [];
		view = 'paint';
		const ex = round5(exact);
		paintSwap = paintSettings.assisted && JSON.stringify(ex) !== JSON.stringify(pts) ? { other: ex, showing: 'assisted' } : null;
		if (paintSwap) toast = { text: 'Straightened your drawing (assisted). Ctrl+Z uses exactly what you drew.', undo: () => swapPaint('exact') };
	}
	/** Switch the painted route between the assisted line and the exact drawing. */
	function swapPaint(want: 'assisted' | 'exact') {
		if (!paintSwap || !drawing || paintSwap.showing === want) return false;
		const current = drawing;
		useDrawing(paintSwap.other);
		paintSwap = { other: current, showing: want };
		toast = null;
		return true;
	}
	function onKey(e: KeyboardEvent) {
		if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
		const t = e.target as HTMLElement | null;
		// Leave undo in text fields alone.
		if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
		const k = e.key.toLowerCase();
		const want = k === 'z' && !e.shiftKey ? 'exact' : (k === 'z' && e.shiftKey) || k === 'y' ? 'assisted' : null;
		if (want && swapPaint(want)) e.preventDefault();
	}
	// Typing another origin or destination replaces the painted route with a normal trip.
	$effect(() => {
		if (!drawing) return;
		const near = (p: PlaceValue | null, q: LatLon) => !!p && Math.abs(p.lat - q[0]) < 1e-5 && Math.abs(p.lon - q[1]) < 1e-5;
		if (!near(from, drawing[0]!) || !near(to, drawing.at(-1)!)) untrack(clearDrawing);
	});

	function clearDrawing() {
		drawing = null;
		paintSwap = null;
		painting = false;
		if (view === 'paint') view = 'list';
	}

	const WHERE: Record<AppliedWhere, string> = {
		router: 'Used in the search',
		filter: 'Limits applied after searching',
		ranking: 'Result order'
	};
	const applied = $derived(loaded && ev ? [...loaded.applied, ...ev.applied] : []);

	/** Where each relaxable limit lives in Prefs. */
	const LIMIT: Record<Relax['pref'], { get: (p: Prefs) => number | null; put: (p: Prefs, v: number | null) => void }> = {
		'transfers.max': { get: (p) => p.transfers.max, put: (p, v) => void (p.transfers.max = v) },
		'transfers.maxVehicleTypes': { get: (p) => p.transfers.maxVehicleTypes, put: (p, v) => void (p.transfers.maxVehicleTypes = v) },
		'walk.maxTotalMeters': { get: (p) => p.walk.maxTotalMeters, put: (p, v) => void (p.walk.maxTotalMeters = v) },
		'walk.maxPerTransferMeters': { get: (p) => p.walk.maxPerTransferMeters, put: (p, v) => void (p.walk.maxPerTransferMeters = v) },
		'bike.maxTotalMeters': { get: (p) => p.bike.maxTotalMeters, put: (p, v) => void (p.bike.maxTotalMeters = v) }
	};

	function relax(r: Relax) {
		const prev = LIMIT[r.pref].get(prefs);
		const set = (v: number | null) => prefsState.update((p) => LIMIT[r.pref].put(p, v));
		set(r.value);
		toast = { text: `${describeRelax(r)} (was: ${prev ?? 'no limit'}). Saved to your preferences.`, undo: () => set(prev) };
	}

	function unavailableToday(line: LineRef) {
		const before = $state.snapshot(prefs.unavailable);
		prefsState.update((p) => {
			p.unavailable = markUnavailable(p.unavailable, { kind: 'line', line }, 'today', new Date());
		});
		toast = {
			text: `Line ${line.label} marked unavailable until midnight.`,
			undo: () => prefsState.update((p) => void (p.unavailable = before))
		};
	}

	// Phones: the map/results split snaps to three heights (percent of the screen).
	const MAP_SNAPS = [16, 40, 72] as const;
	let mapVh = $state<number>(40);
	let sheetDrag = $state<{ y: number; vh: number; moved: boolean } | null>(null);
	const snap = (vh: number) => MAP_SNAPS.reduce((best, s) => (Math.abs(s - vh) < Math.abs(best - vh) ? s : best));
	function sheetDown(e: PointerEvent) {
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		sheetDrag = { y: e.clientY, vh: mapVh, moved: false };
	}
	function sheetMove(e: PointerEvent) {
		if (!sheetDrag) return;
		const dy = e.clientY - sheetDrag.y;
		if (Math.abs(dy) > 4) sheetDrag.moved = true;
		mapVh = Math.min(85, Math.max(10, sheetDrag.vh + (dy / innerHeight) * 100));
	}
	function sheetUp() {
		if (!sheetDrag) return;
		// A tap cycles: default → more results → more map → default.
		if (!sheetDrag.moved) mapVh = sheetDrag.vh === 40 ? 16 : sheetDrag.vh === 16 ? 72 : 40;
		else mapVh = snap(mapVh);
		sheetDrag = null;
	}
	function sheetKey(e: KeyboardEvent) {
		const i = MAP_SNAPS.indexOf(snap(mapVh) as (typeof MAP_SNAPS)[number]);
		if (e.key === 'ArrowUp' && i > 0) mapVh = MAP_SNAPS[i - 1]!;
		else if (e.key === 'ArrowDown' && i < MAP_SNAPS.length - 1) mapVh = MAP_SNAPS[i + 1]!;
		else return;
		e.preventDefault();
	}

	function swap() {
		[from, to] = [to, from];
		stops = stops.toReversed();
	}

	function addStop() {
		if (stops.length < MAX_VIA_STOPS) stops.push({ place: null, stay: 0 });
	}

	function moveStop(i: number, by: -1 | 1) {
		const j = i + by;
		if (j < 0 || j >= stops.length) return;
		[stops[i], stops[j]] = [stops[j]!, stops[i]!];
	}

	// Map clicks fill the origin, then the destination, then any empty stop row.
	function pickOnMap(p: PlaceValue) {
		if (!from) from = p;
		else if (!to) to = p;
		else {
			const empty = stops.find((s) => !s.place);
			if (empty) empty.place = p;
		}
	}
</script>

{#snippet card(it: Ranked, compact = false)}
	<div class="relative">
	<label
		class="absolute top-1.5 right-2 z-10 flex cursor-pointer items-center gap-1 rounded bg-surface/80 px-1 text-[11px] text-muted"
		title="Add to the side-by-side comparison (up to {MAX_COMPARE})"
	>
		<input type="checkbox" checked={isCompared(it.id)} onchange={() => toggleCompare(it.id)} />
		Compare
	</label>
	<button
		type="button"
		onclick={() => (selectedId = it.id)}
		class={[
			'block w-full rounded-lg border px-3 pr-24 text-left transition-colors',
			compact ? 'py-1.5' : 'py-2.5',
			selected?.id === it.id ? 'border-accent bg-accent/5' : 'border-line bg-surface hover:bg-surface-2'
		]}
	>
		<ItinerarySummary {it} />
		{#if it.score.preferredLines.length || it.score.avoidedLines.length}
			<span class="mt-1 flex flex-wrap gap-1 text-[11px]">
				{#if it.score.preferredLines.length}
					<span class="rounded bg-accent/15 px-1.5 py-0.5 text-accent">★ uses {it.score.preferredLines.join(', ')}</span>
				{/if}
				{#if it.score.avoidedLines.length}
					<span class="rounded bg-warn-bg px-1.5 py-0.5 text-warn-fg">uses {it.score.avoidedLines.join(', ')} (avoided)</span>
				{/if}
			</span>
		{/if}
	</button>
	</div>
{/snippet}

<main
	class={[
		'grid min-h-0 flex-1 grid-rows-[var(--map-h)_1fr] md:grid-cols-[minmax(22rem,28rem)_1fr] md:grid-rows-1',
		!sheetDrag && 'transition-[grid-template-rows] duration-200 ease-out'
	]}
	style:--map-h="{mapVh}dvh"
>
	<div class="order-2 min-h-0 overflow-y-auto border-line bg-bg md:order-1 md:border-r">
		<!-- Phones: drag (or tap, or arrow keys) to give the results more room or the map more room. -->
		<button
			type="button"
			class="sticky top-0 z-20 flex w-full touch-none justify-center border-b border-line bg-surface py-2 md:hidden"
			aria-label="Resize map and results"
			aria-describedby="sheet-help"
			data-testid="sheet-handle"
			onpointerdown={sheetDown}
			onpointermove={sheetMove}
			onpointerup={sheetUp}
			onpointercancel={sheetUp}
			onkeydown={sheetKey}
		>
			<span class="h-1.5 w-10 rounded-full bg-muted/50" aria-hidden="true"></span>
			<span id="sheet-help" class="sr-only">Map uses {mapVh}% of the screen. Up arrow shows more results, down arrow more map.</span>
		</button>
		<form class="space-y-3 border-b border-line bg-surface p-4" onsubmit={(e) => (e.preventDefault(), queryKey && search())}>
			<PlaceInput label="From" bind:value={from} allowMyLocation />
			{#each stops as stop, i (stop)}
				<div class="rounded-md border-l-2 border-via pl-2" data-testid="stop-row">
					<PlaceInput label={`Stop ${i + 1}`} bind:value={stop.place} />
					<div class="mt-1 flex items-center gap-1 text-xs text-muted">
						<label class="flex items-center gap-1">
							Stay
							<select bind:value={stop.stay} class="rounded border border-line bg-surface px-1 py-0.5 text-fg" aria-label={`Time at stop ${i + 1}`}>
								{#each STAY_OPTIONS as m (m)}
									<option value={m}>{m === 0 ? 'just pass by' : m < 60 ? `${m} min` : `${m / 60} h`}</option>
								{/each}
							</select>
						</label>
						{#if i === 0}<InfoTip text={HELP.stay} label="Stay" />{/if}
						<span class="ml-auto"></span>
						<button type="button" class="rounded px-1.5 hover:bg-surface-2 disabled:opacity-30" disabled={i === 0} onclick={() => moveStop(i, -1)} aria-label={`Move stop ${i + 1} up`}>↑</button>
						<button type="button" class="rounded px-1.5 hover:bg-surface-2 disabled:opacity-30" disabled={i === stops.length - 1} onclick={() => moveStop(i, 1)} aria-label={`Move stop ${i + 1} down`}>↓</button>
						<button type="button" class="rounded px-1.5 hover:bg-surface-2" onclick={() => stops.splice(i, 1)} aria-label={`Remove stop ${i + 1}`}>✕</button>
					</div>
				</div>
			{/each}
			<div class="flex flex-wrap items-center justify-between gap-y-2 whitespace-nowrap">
				<span class="flex items-center gap-1">
				<button
					type="button"
					onclick={startPainting}
					aria-pressed={painting}
					class={['-my-2 rounded px-2 text-xs', painting ? 'bg-paint text-paint-fg' : 'text-paint hover:bg-surface-2']}
					title="Draw the route you'd like to take: we find the transit route that follows it, estimate its cost and suggest better ones"
				>✎ {painting ? 'Painting… (drag on the map)' : drawing ? 'Repaint route' : 'Paint a route'}</button>
				<button
					type="button"
					onclick={() => paintSettings.toggle()}
					aria-pressed={paintSettings.assisted}
					aria-label="Assisted painting"
					class={['-my-2 rounded px-2 text-xs', paintSettings.assisted ? 'bg-paint/15 text-paint' : 'text-muted hover:bg-surface-2']}
					title={paintSettings.assisted
						? 'Assisted painting is on: your stroke is straightened into clean lines and corners, as if you meant to go straight most of the time. Ctrl+Z after painting uses exactly what you drew. Click for free painting.'
						: 'Free painting: your stroke is used as drawn. Click to straighten it into clean lines and corners (assisted).'}
				>{#if paintSettings.assisted}<Icon name="assisted" /> Assisted{:else}<Icon name="free" /> Free{/if}</button>
				<InfoTip text={HELP.paint} label="Route painting" />
				</span>
				<span class="flex items-center gap-1">
				<button
					type="button"
					onclick={addStop}
					disabled={stops.length >= MAX_VIA_STOPS}
					class="-my-2 rounded px-2 text-xs text-accent hover:bg-surface-2 disabled:text-muted disabled:opacity-50"
					title={stops.length >= MAX_VIA_STOPS ? `Up to ${MAX_VIA_STOPS} stops` : 'Visit a place on the way'}
				>+ Add stop</button>
				<InfoTip text={HELP.via} label="Stops on the way" />
				</span>
				<button type="button" onclick={swap} class="-my-2 rounded px-2 text-xs text-muted hover:bg-surface-2" aria-label="Swap origin and destination">⇅ swap</button>
			</div>
			<PlaceInput label="To" bind:value={to} />
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<select bind:value={whenType} class="rounded-md border border-line bg-surface px-2 py-1.5">
					<option value="now">Leave now</option>
					<option value="depart">Leave at</option>
					<option value="arrive">Arrive by</option>
				</select>
				<InfoTip text={HELP.when} label="When" />
				{#if whenType !== 'now'}
					<input type="datetime-local" bind:value={whenLocal} class="rounded-md border border-line bg-surface px-2 py-1.5" />
				{/if}
				<button type="submit" disabled={!queryKey || status === 'loading'} class="ml-auto rounded-md bg-signal px-4 py-1.5 font-semibold text-signal-fg shadow-[inset_0_-2px_0_rgb(0_0_0/0.18)] hover:brightness-95 disabled:opacity-40">
					{status === 'loading' ? 'Searching…' : 'Search'}
				</button>
			</div>
			{#if painting}
				<p class="text-xs text-paint">
					Drag on the map from where you start to where you're going, along the streets or lines you'd like to take.
					{paintSettings.assisted ? 'Assisted: wobbles become straight lines and clean corners (Ctrl+Z afterwards to use your exact drawing).' : 'Free: your line is used as drawn.'}
				</p>
			{:else if !from || !to}
				<p class="text-xs text-muted">Type an address or click the map to choose the {from ? 'destination' : 'origin'}.</p>
			{:else if stops.some((s) => !s.place)}
				<p class="text-xs text-muted">Type an address or click the map to choose the stop. Empty stops are skipped.</p>
			{/if}
		</form>

		<div class="space-y-3 p-4">
			<RouteBuilder {from} {to} />
			{#if status !== 'idle'}
				<p class="text-[11px] text-muted tabular-nums" data-testid="query-timer" aria-live="off">
					{status === 'loading' ? 'Searching' : 'Loading more'}… {(elapsedMs / 1000).toFixed(1)} s
				</p>
			{:else if healthState.lastQuery && (loaded || error)}
				{@const q = healthState.lastQuery}
				<!-- Just the total; the split (routing engine, web app, network) is in the title and in the status panel. -->
				<p
					class="text-[11px] text-muted tabular-nums"
					data-testid="query-timer"
					title={q.otpMs != null || q.appMs != null
						? `Routing engine ${secs(q.otpMs ?? 0)}${q.otpCalls && q.otpCalls > 1 ? ` (${q.otpCalls} searches)` : ''} · web app ${secs(q.appMs ?? 0)} · network ${secs(Math.max(0, q.clientMs - (q.serverMs ?? q.clientMs)))}. More in the status panel (top right).`
						: undefined}
				>
					{error ? 'Failed after' : 'Searched in'} {secs(q.clientMs)}
				</p>
			{/if}
			{#if loaded?.source === 'fixture'}
				<p class="rounded-md border border-warn-line bg-warn-bg px-3 py-2 text-xs text-warn-fg">
					<strong>Demo data.</strong> These routes are synthetic: the real trip planner isn't connected yet.
				</p>
			{/if}
			{#if error}
				<p class="rounded-md border border-warn-line bg-warn-bg px-3 py-2 text-sm text-warn-fg" role="alert">{error}</p>
			{/if}
			{#if loaded?.routingErrors.some((e) => e.code === 'OUTSIDE_BOUNDS')}
				<p class="rounded-md border border-warn-line bg-warn-bg px-3 py-2 text-sm text-warn-fg" role="alert">
					This trip starts or ends outside the area the planner covers: the City of Buenos Aires and its edge.
				</p>
			{/if}

			{#if ev && loaded}
				<div class="flex rounded-md border border-line bg-surface p-0.5 text-sm" role="tablist" aria-label="Results view">
					{#each [...(drawing ? [['paint', '✎ Your route']] : []), ['list', 'List'], ['compare', `Compare (${compared.length})`]] as [v, label] (v)}
						<button
							type="button"
							role="tab"
							aria-selected={view === v}
							class={['flex-1 rounded px-2 py-1', view === v ? 'bg-ink font-medium text-bg' : 'text-muted hover:bg-surface-2']}
							onclick={() => (view = v as typeof view)}
						>
							{label}
						</button>
					{/each}
				</div>

				{#if view === 'paint'}
					{#if enhancement && yourMatch}
						<PaintedRoute
							{enhancement}
							match={yourMatch.similarity}
							{matches}
							selectedId={selected?.id ?? null}
							onselect={(id) => (selectedId = id)}
							onpickyours={(id) => ((yoursId = id), (selectedId = id))}
							oncompare={(ids) => ((compareIds = ids), (selectedId = ids[0] ?? null), (view = 'compare'))}
							onrepaint={() => (painting = true)}
							onclear={clearDrawing}
							safetyGrid={safetyState.grid}
							safetyStale={safetyState.stale}
						/>
					{:else}
						<p class="text-sm text-muted">No transit routes were found for your painted route. Try painting it again.</p>
					{/if}
					{#if selected}
						<div class="rounded-lg border border-line bg-surface p-3">
							<ItineraryDetail it={selected} onunavailable={unavailableToday} />
						</div>
					{/if}
				{:else if view === 'compare'}
					{#if compared.length}
						<RouteCompare
							routes={compared}
							{rankOf}
							labelOf={compareLabel}
							selectedId={selected?.id ?? null}
							onselect={(id) => (selectedId = id)}
							onremove={toggleCompare}
							colors={compareColor}
							{hoverLeg}
							onhoverleg={(h) => (hoverLeg = h)}
						/>
					{:else}
						<p class="text-sm text-muted">Nothing to compare yet. Tick “Compare” on routes in the list.</p>
					{/if}
					{#if selected}
						<div class="rounded-lg border border-line bg-surface p-3">
							<ItineraryDetail it={selected} onunavailable={unavailableToday} />
						</div>
					{/if}
				{:else}
				<div class="flex items-center gap-2 text-sm">
					<h2 class="font-medium">
						{ev.groups.length} {ev.groups.length === 1 ? 'option' : 'options'}
					</h2>
					<label class="ml-auto flex items-center gap-1 text-xs text-muted">
						Sort by
						<select
							value={prefs.ranking.optimizeFor}
							onchange={(e) => prefsState.update((p) => (p.ranking.optimizeFor = e.currentTarget.value as typeof p.ranking.optimizeFor))}
							class="rounded border border-line bg-surface px-1.5 py-1 text-fg"
						>
							<option value="balanced">Balanced</option>
							<option value="fastest">Arrive earliest</option>
							<option value="fewestTransfers">Fewest transfers</option>
							<option value="leastWalking">Least walking</option>
						</select>
					</label>
					<InfoTip text={HELP['ranking.optimizeFor']} label="Sort by" />
				</div>

				{#if ev.groups.length === 0}
					<p class="text-sm text-muted">
						No options meet all your preferences.
						{#if ev.hidden.length}See the hidden alternatives below: you can relax a limit with one click.{/if}
					</p>
				{/if}

				<ul class="space-y-2">
					{#each ev.groups as g (g.key)}
						<li class="space-y-1">
							{@render card(g.best)}
							{#if g.similar.length}
								<button
									type="button"
									class="px-1 text-xs text-accent hover:underline"
									onclick={() => (expanded[g.key] = !expanded[g.key])}
									aria-expanded={!!expanded[g.key]}
								>
									{expanded[g.key] ? '▾' : '▸'} {g.similar.length} {g.similar.length === 1 ? 'similar option' : 'similar options'} (same lines, other times)
								</button>
								{#if expanded[g.key]}
									<ul class="space-y-1 pl-3">
										{#each g.similar as s (s.id)}<li>{@render card(s, true)}</li>{/each}
									</ul>
								{/if}
							{/if}
							{#if selected?.id === g.best.id || g.similar.some((s) => s.id === selected?.id)}
								<div class="rounded-lg border border-line bg-surface p-3">
									<ItineraryDetail it={selected!} stops={filledStops} onunavailable={unavailableToday} />
								</div>
							{/if}
						</li>
					{/each}
				</ul>

				{#if loaded.hasNextPage}
					<button type="button" onclick={loadMore} disabled={status === 'more'} class="w-full rounded-md border border-line bg-surface py-2 text-sm hover:bg-surface-2 disabled:opacity-50">
						{status === 'more' ? 'Loading…' : 'Load more (later departures)'}
					</button>
				{/if}

				{#if ev.hidden.length}
					<details class="rounded-lg border border-line bg-hidden-bg">
						<summary class="cursor-pointer px-3 py-2 text-sm">
							{ev.hidden.length} {ev.hidden.length === 1 ? 'hidden alternative' : 'hidden alternatives'} (outside your limits or clearly worse)
							<InfoTip text={HELP.hidden} label="Hidden alternatives" />
						</summary>
						<ul class="space-y-2 px-3 pb-3">
							{#each ev.hidden as h (h.itinerary.id)}
								<li class="space-y-1">
									{@render card(h.itinerary, true)}
									<ul class="space-y-1 pl-1 text-xs">
										{#each h.reasons as r, i (i)}
											<li class="flex flex-wrap items-center gap-2">
												<span class="text-muted">Hidden: {describeReason(r)}</span>
												{#if r.kind !== 'otp'}
													<button type="button" class="rounded border border-line bg-surface px-1.5 py-0.5 hover:bg-surface-2" onclick={() => relax(r.relax)}>
														{describeRelax(r.relax)}
													</button>
												{/if}
											</li>
										{/each}
									</ul>
									{#if selected?.id === h.itinerary.id}
										<div class="rounded-lg border border-line bg-surface p-3">
											<ItineraryDetail it={selected!} stops={filledStops} onunavailable={unavailableToday} />
										</div>
									{/if}
								</li>
							{/each}
						</ul>
					</details>
				{/if}
				{/if}

				<details class="rounded-lg border border-line bg-surface">
					<summary class="cursor-pointer px-3 py-2 text-sm">Why these routes? <InfoTip text={HELP.why} label="Why these routes" /></summary>
					<div class="space-y-3 px-3 pb-3 text-xs">
						{#each Object.entries(WHERE) as [where, title] (where)}
							{@const items = applied.filter((a) => a.where === where)}
							{#if items.length}
								<section>
									<h3 class="mb-1 font-medium text-fg">{title}</h3>
									<ul class="space-y-1">
										{#each items as a, i (i)}
											<li class="flex gap-2">
												<a href={`/preferences#${a.pref}`} class="text-accent hover:underline">{a.label}</a>
												<span class="text-muted">{a.value}</span>
											</li>
										{/each}
									</ul>
								</section>
							{/if}
						{/each}
						{#if ev.outsideWindow}
							<p class="text-muted">{ev.outsideWindow} options fell outside this time window: they appear with “Load more”.</p>
						{/if}
						<p class="text-muted">Scheduled times, no real-time data. Profile: {prefsState.profile.name}.</p>
					</div>
				</details>
			{/if}
		</div>
	</div>

	<div class="relative order-1 min-h-0 md:order-2">
		<MapView
			{from}
			{to}
			viaStops={filledStops.map((s) => s.place)}
			itinerary={view === 'compare' ? null : selected}
			alternatives={mapAlternatives}
			compare={view === 'compare'
				? { routes: compared, colors: compareColor, label: compareName, selectedId: selected?.id ?? null }
				: null}
			{hoverLeg}
			onhoverleg={(h) => (hoverLeg = h)}
			onpick={pickOnMap}
			onselect={(id) => (selectedId = id)}
			paintMode={painting}
			paintAssist={paintSettings.assisted}
			{drawing}
			onpainted={painted}
			safety={safetyState.grid
				? { grid: safetyState.grid, night: isNight(selected?.start ?? new Date().toISOString()) }
				: null}
		/>
	</div>
</main>

<svelte:window onkeydown={onKey} />

{#if toast}
	<div class="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-lg items-center gap-3 rounded-lg bg-fg px-4 py-3 text-sm text-bg shadow-xl" role="status">
		<span class="flex-1">{toast.text}</span>
		<button type="button" class="font-medium underline" onclick={() => (toast!.undo(), (toast = null))}>Undo</button>
		<button type="button" aria-label="Dismiss" onclick={() => (toast = null)}>✕</button>
	</div>
{/if}
