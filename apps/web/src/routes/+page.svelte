<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import {
		describeReason,
		describeRelax,
		evaluatePlan,
		markUnavailable,
		routerKey,
		type Applied,
		type AppliedWhere,
		type Itinerary,
		type LineRef,
		type Prefs,
		type Ranked,
		type Relax
	} from '@just-transit/core';
	import { clock, prefsState } from '#lib/client/prefs.svelte.ts';
	import { localInputValue, toBaIso } from '#lib/client/format.ts';
	import PlaceInput, { type PlaceValue } from '#lib/components/PlaceInput.svelte';
	import MapView from '#lib/components/MapView.svelte';
	import ItinerarySummary from '#lib/components/ItinerarySummary.svelte';
	import ItineraryDetail from '#lib/components/ItineraryDetail.svelte';
	import RouteCompare from '#lib/components/RouteCompare.svelte';

	interface Loaded {
		itineraries: Itinerary[];
		nextCursor: string | null;
		hasNextPage: boolean;
		applied: Applied[];
		source: 'otp' | 'fixture';
		routingErrors: Array<{ code: string; description: string }>;
	}

	// The trip lives in the URL (?from=lat,lon,name&to=…&when=…&time=…), so it survives a trip
	// to Preferences and back, reloads, and can be shared or bookmarked.
	const encodePlace = (p: PlaceValue) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)},${p.label}`;
	function decodePlace(v: string | null): PlaceValue | null {
		const m = v?.match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(.*)$/s);
		return m ? { lat: Number(m[1]), lon: Number(m[2]), label: m[3] || 'Point on the map' } : null;
	}
	// Read the real browser URL: for history entries created by shallow routing, SvelteKit's
	// page.url reports the pre-shallow URL when navigating back to them.
	const sp = new URLSearchParams(location.search);
	const initialWhen = sp.get('when');

	let from = $state<PlaceValue | null>(decodePlace(sp.get('from')));
	let to = $state<PlaceValue | null>(decodePlace(sp.get('to')));
	let whenType = $state<'now' | 'depart' | 'arrive'>(
		initialWhen === 'depart' ? 'depart' : initialWhen === 'arrive' ? 'arrive' : 'now'
	);
	let whenLocal = $state(sp.get('time') ?? localInputValue());

	$effect(() => {
		const q = new URLSearchParams();
		if (from) q.set('from', encodePlace(from));
		if (to) q.set('to', encodePlace(to));
		if (whenType !== 'now') {
			q.set('when', whenType);
			q.set('time', whenLocal);
		}
		const next = q.size ? `?${q}` : '/';
		if (location.search !== (q.size ? `?${q}` : '')) {
			goto(next, { replace: true, shallow: true, reset: false });
		}
	});

	let loaded = $state<Loaded | null>(null);
	let status = $state<'idle' | 'loading' | 'more'>('idle');
	let error = $state<string | null>(null);
	let selectedId = $state<string | null>(null);
	let expanded = $state<Record<string, boolean>>({});
	let toast = $state<{ text: string; undo: () => void } | null>(null);
	let view = $state<'list' | 'compare'>('list');
	/** Routes picked for comparison; null means "the top 3 options". */
	let compareIds = $state<string[] | null>(null);
	const MAX_COMPARE = 3;
	let reqId = 0;

	const prefs = $derived(prefsState.prefs);
	// Settings that change the router request. Filter/ranking-only changes re-evaluate locally.
	const rKey = $derived(routerKey(prefs, clock.now));
	const queryKey = $derived(
		from && to
			? JSON.stringify({ from, to, whenType, whenLocal: whenType === 'now' ? null : whenLocal })
			: null
	);

	function buildQuery(after?: string) {
		const at = toBaIso(whenType === 'now' ? localInputValue() : whenLocal);
		return {
			from: from!,
			to: to!,
			dateTime: { type: whenType === 'arrive' ? ('arrive' as const) : ('depart' as const), at },
			...(after ? { after } : {})
		};
	}

	async function request(after?: string) {
		const res = await fetch('/api/plan', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ prefs: $state.snapshot(prefs), query: buildQuery(after) })
		});
		const body = await res.json();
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
	const selected = $derived<Ranked | null>(
		all.find((i) => i.id === selectedId) ?? ev?.groups[0]?.best ?? null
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
	function toggleCompare(id: string) {
		const ids = compared.map((c) => c.id);
		compareIds = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id].slice(-MAX_COMPARE);
	}
	/** Dimmed on the map: the compared routes in compare view, the other options' best departures in the list. */
	const mapAlternatives = $derived(
		view === 'compare' ? compared : (ev?.groups.slice(0, 5).map((g) => g.best) ?? [])
	);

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

	function swap() {
		[from, to] = [to, from];
	}

	function pickOnMap(p: PlaceValue) {
		if (!from) from = p;
		else if (!to) to = p;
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

<main class="grid min-h-0 flex-1 grid-rows-[40vh_1fr] md:grid-cols-[minmax(22rem,28rem)_1fr] md:grid-rows-1">
	<div class="order-2 min-h-0 overflow-y-auto border-line bg-bg md:order-1 md:border-r">
		<form class="space-y-3 border-b border-line bg-surface p-4" onsubmit={(e) => (e.preventDefault(), queryKey && search())}>
			<PlaceInput label="From" bind:value={from} allowMyLocation />
			<div class="flex justify-end">
				<button type="button" onclick={swap} class="-my-2 rounded px-2 text-xs text-muted hover:bg-surface-2" aria-label="Swap origin and destination">⇅ swap</button>
			</div>
			<PlaceInput label="To" bind:value={to} />
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<select bind:value={whenType} class="rounded-md border border-line bg-surface px-2 py-1.5">
					<option value="now">Leave now</option>
					<option value="depart">Leave at</option>
					<option value="arrive">Arrive by</option>
				</select>
				{#if whenType !== 'now'}
					<input type="datetime-local" bind:value={whenLocal} class="rounded-md border border-line bg-surface px-2 py-1.5" />
				{/if}
				<button type="submit" disabled={!queryKey || status === 'loading'} class="ml-auto rounded-md bg-accent px-3 py-1.5 font-medium text-accent-fg disabled:opacity-40">
					{status === 'loading' ? 'Searching…' : 'Search'}
				</button>
			</div>
			{#if !from || !to}
				<p class="text-xs text-muted">Type an address or click the map to choose the {from ? 'destination' : 'origin'}.</p>
			{/if}
		</form>

		<div class="space-y-3 p-4">
			{#if loaded?.source === 'fixture'}
				<p class="rounded-md border border-warn-line bg-warn-bg px-3 py-2 text-xs text-warn-fg">
					<strong>Demo data.</strong> These routes are synthetic: the real trip planner isn't connected yet.
				</p>
			{/if}
			{#if error}
				<p class="rounded-md border border-warn-line bg-warn-bg px-3 py-2 text-sm text-warn-fg" role="alert">{error}</p>
			{/if}

			{#if ev && loaded}
				<div class="flex rounded-md border border-line bg-surface p-0.5 text-sm" role="tablist" aria-label="Results view">
					{#each [['list', 'List'], ['compare', `Compare (${compared.length})`]] as [v, label] (v)}
						<button
							type="button"
							role="tab"
							aria-selected={view === v}
							class={['flex-1 rounded px-2 py-1', view === v ? 'bg-accent text-accent-fg' : 'text-muted hover:bg-surface-2']}
							onclick={() => (view = v as typeof view)}
						>
							{label}
						</button>
					{/each}
				</div>

				{#if view === 'compare'}
					{#if compared.length}
						<RouteCompare
							routes={compared}
							{rankOf}
							selectedId={selected?.id ?? null}
							onselect={(id) => (selectedId = id)}
							onremove={toggleCompare}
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
									<ItineraryDetail it={selected!} onunavailable={unavailableToday} />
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
											<ItineraryDetail it={selected!} onunavailable={unavailableToday} />
										</div>
									{/if}
								</li>
							{/each}
						</ul>
					</details>
				{/if}
				{/if}

				<details class="rounded-lg border border-line bg-surface">
					<summary class="cursor-pointer px-3 py-2 text-sm">Why these routes?</summary>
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
			itinerary={selected}
			alternatives={mapAlternatives}
			onpick={pickOnMap}
			onselect={(id) => (selectedId = id)}
		/>
	</div>
</main>

{#if toast}
	<div class="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-lg items-center gap-3 rounded-lg bg-fg px-4 py-3 text-sm text-bg shadow-xl" role="status">
		<span class="flex-1">{toast.text}</span>
		<button type="button" class="font-medium underline" onclick={() => (toast!.undo(), (toast = null))}>Undo</button>
		<button type="button" aria-label="Dismiss" onclick={() => (toast = null)}>✕</button>
	</div>
{/if}
