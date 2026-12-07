<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import { untrack } from 'svelte';
	import {
		MAX_COMPOSED_LEGS,
		MODE_LABEL,
		distanceM,
		followsComposition,
		type Itinerary,
		type LineRef,
		type NearbyLine
	} from '@just-transit/core';
	import { hhmm, localInputValue, meters, minutes, toBaIso } from '#lib/client/format.ts';
	import { lineLayers } from '#lib/client/line-layers.svelte.ts';
	import { linesState } from '#lib/client/lines.svelte.ts';
	import { prefsState } from '#lib/client/prefs.svelte.ts';
	import { routeBuilder as rb } from '#lib/client/route-builder.svelte.ts';
	import LinePicker from './LinePicker.svelte';
	import LinePill from './LinePill.svelte';
	import type { PlaceValue } from './PlaceInput.svelte';

	/**
	 * "Build your own route": pick the lines you want to ride, in order, and where to board and get off each one.
	 * The map shows the chosen stretches as you go (and a stop clicked on the map fills the ride being edited);
	 * once every ride is complete, the router puts real times on it.
	 */
	let { from = null, to = null }: { from?: PlaceValue | null; to?: PlaceValue | null } = $props();

	let leave = $state<'now' | 'at'>('now');
	let leaveAt = $state(localInputValue());
	let timed = $state<Itinerary[]>([]);
	let status = $state<'idle' | 'loading'>('idle');
	let error = $state<string | null>(null);
	let saved = $state(false);
	let nearby = $state<{ key: string; lines: NearbyLine[] } | null>(null);
	let req = 0;

	linesState.ensure();
	const option = (l: LineRef) => linesState.lines.find((x) => x.id === l.id) ?? { ...l, longName: null, color: null, textColor: null };
	const complete = $derived(rb.complete);
	const fits = $derived(timed.filter((it) => complete && followsComposition(it, complete)));
	const first = $derived(fits[0] ?? null);

	/** Where the next ride would start from: the last stop you get off at, else the trip's origin. */
	const anchor = $derived.by(() => {
		const n = rb.legs.length;
		const s = n ? rb.stop(n - 1, 'alight') : null;
		if (s) return { lat: s.lat, lon: s.lon, name: s.name };
		return n === 0 && from ? { lat: from.lat, lon: from.lon, name: from.label } : null;
	});

	// Lines that stop near where the next ride would start.
	$effect(() => {
		if (!rb.open || !anchor || rb.legs.length >= MAX_COMPOSED_LEGS) return;
		const key = `${anchor.lat.toFixed(5)},${anchor.lon.toFixed(5)}`;
		if (untrack(() => nearby?.key) === key) return;
		fetch(`/api/nearby-lines?lat=${anchor.lat}&lon=${anchor.lon}&radius=400`)
			.then((r) => r.json())
			.then((r: { lines?: NearbyLine[] }) => (nearby = { key, lines: r.lines ?? [] }))
			.catch(() => (nearby = { key, lines: [] }));
	});
	const used = $derived(new Set(rb.legs.map((l) => l.line.id)));
	const nearbyLines = $derived(
		anchor && nearby?.key === `${anchor.lat.toFixed(5)},${anchor.lon.toFixed(5)}`
			? nearby.lines.filter((n) => !used.has(n.line.id)).slice(0, 10)
			: []
	);
	const preferred = $derived(prefsState.prefs.lines.preferred.filter((l) => !used.has(l.id)).slice(0, 6));

	// Time the trip whenever it is complete (or the departure time or preferences change).
	const timingKey = $derived(
		rb.open && complete
			? JSON.stringify({ complete, at: leave === 'now' ? null : leaveAt, walk: prefsState.prefs.walk, t: prefsState.prefs.transfers.costSeconds })
			: null
	);
	$effect(() => {
		if (!timingKey) {
			untrack(() => {
				timed = [];
				rb.timed = null;
				error = null;
			});
			return;
		}
		const id = ++req;
		const t = setTimeout(() => untrack(() => time(id)), 250);
		return () => clearTimeout(t);
	});

	async function time(id: number) {
		if (!complete) return;
		status = 'loading';
		error = null;
		try {
			const res = await fetch('/api/compose', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					prefs: $state.snapshot(prefsState.prefs),
					query: { legs: complete, departAt: toBaIso(leave === 'now' ? localInputValue() : leaveAt) }
				})
			});
			const body = await res.json();
			if (id !== req) return;
			if (!res.ok) throw new Error(body.error ?? `Error ${res.status}`);
			timed = body.itineraries as Itinerary[];
			rb.timed = timed.find((it) => followsComposition(it, complete)) ?? null;
		} catch (e) {
			if (id === req) {
				error = (e as Error).message;
				timed = [];
				rb.timed = null;
			}
		} finally {
			if (id === req) status = 'idle';
		}
	}

	function add(l: LineRef) {
		void rb.addLine(option(l), from, to);
		saved = false;
	}

	function savePreferred() {
		prefsState.update((p) => {
			for (const l of rb.legs) {
				if (p.lines.preferred.some((x) => x.id === l.line.id)) continue;
				// A line lives in at most one list.
				for (const k of ['avoided', 'banned'] as const) p.lines[k] = p.lines[k].filter((x) => x.id !== l.line.id);
				p.lines.preferred.push({ id: l.line.id, label: l.line.label, mode: l.line.mode });
			}
		});
		saved = true;
	}

	const walkBetween = (i: number) => {
		const a = rb.stop(i - 1, 'alight');
		const b = rb.stop(i, 'board');
		return a && b ? (a.id === b.id ? 0 : distanceM(a, b) * 1.25) : null;
	};
	const toStop = (s: { lat: number; lon: number } | null, p: PlaceValue | null) => (s && p ? distanceM(s, p) : null);
</script>

<section class="rounded-lg border border-line bg-surface" data-testid="route-builder">
	<button
		type="button"
		class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium"
		aria-expanded={rb.open}
		onclick={() => ((rb.open = !rb.open), rb.save())}
	>
		<span aria-hidden="true">{rb.open ? '▾' : '▸'}</span>
		Build your own route
		{#if !rb.open && rb.legs.length}
			<span class="flex gap-1">
				{#each rb.legs as l, i (i)}{@const o = option(l.line)}<LinePill label={l.line.label} mode={l.line.mode} color={o.color} textColor={o.textColor} />{/each}
			</span>
		{/if}
	</button>
	{#if rb.open}
		<div class="space-y-3 border-t border-line px-3 pt-2 pb-3 text-sm">
			<p class="text-xs text-muted">
				Pick the lines you want to ride, in order, and where to board and get off. Click a stop on the map to choose it.
				The times come from the timetable, walking between rides included.
			</p>

			{#each rb.legs as leg, i (i)}
				{@const p = rb.pattern(i)}
				{@const d = lineLayers.details[leg.line.id]}
				{@const o = option(leg.line)}
				{#if i > 0}
					{@const w = walkBetween(i)}
					<p class="pl-2 text-xs text-muted" data-testid="builder-walk">
						{#if w !== 0}<Icon name="walk" />{/if}
						{w === null ? 'then walk to the next line' : w === 0 ? '↔ change at the same stop' : `walk about ${meters(w)}`}
					</p>
				{/if}
				<div
					class={['space-y-1.5 rounded-md border p-2', rb.active === i ? 'border-accent bg-accent/5' : 'border-line']}
					data-testid="builder-leg"
					role="group"
					aria-label={`Ride ${i + 1}: ${leg.line.label}`}
					onfocusin={() => (rb.active = i)}
				>
					<div class="flex items-center gap-1.5">
						<span class="text-xs text-muted">{i + 1}.</span>
						<LinePill label={leg.line.label} mode={leg.line.mode} color={o.color} textColor={o.textColor} />
						<span class="min-w-0 flex-1 truncate text-xs text-muted">{o.longName ?? MODE_LABEL[leg.line.mode]}</span>
						<button type="button" class="rounded px-1 text-xs hover:bg-surface-2 disabled:opacity-30" disabled={i === 0} onclick={() => rb.move(i, -1)} aria-label={`Move ride ${i + 1} up`}>↑</button>
						<button type="button" class="rounded px-1 text-xs hover:bg-surface-2 disabled:opacity-30" disabled={i === rb.legs.length - 1} onclick={() => rb.move(i, 1)} aria-label={`Move ride ${i + 1} down`}>↓</button>
						<button type="button" class="rounded px-1 text-xs hover:bg-surface-2" onclick={() => rb.remove(i)} aria-label={`Remove ride ${i + 1}`}>✕</button>
					</div>
					{#if lineLayers.errors[leg.line.id]}
						<p class="text-xs text-warn-fg">{lineLayers.errors[leg.line.id]}</p>
					{:else if !d}
						<p class="text-xs text-muted">Loading the line…</p>
					{:else}
						<label class="flex items-center gap-2 text-xs">
							<span class="w-16 shrink-0 text-muted">Towards</span>
							<select
								class="min-w-0 flex-1 rounded border border-line bg-surface px-1 py-0.5"
								value={leg.patternId ?? ''}
								onchange={(e) => rb.setPattern(i, e.currentTarget.value, from)}
								aria-label={`Direction of ride ${i + 1}`}
							>
								{#if !leg.patternId}<option value="" disabled>Choose a direction</option>{/if}
								{#each d.patterns as pt (pt.id)}
									<option value={pt.id}>{pt.towards}{pt.main ? '' : ' (short service)'} · {pt.stops.length} stops</option>
								{/each}
							</select>
						</label>
						{#if p}
							{@const prev = rb.anchor(i, from)}
							<label class="flex items-center gap-2 text-xs">
								<span class="w-16 shrink-0 text-muted">Board at</span>
								<select
									class="min-w-0 flex-1 rounded border border-line bg-surface px-1 py-0.5"
									value={leg.board ?? -1}
									onchange={(e) => rb.setStop(i, 'board', Number(e.currentTarget.value))}
									aria-label={`Boarding stop of ride ${i + 1}`}
								>
									{#if leg.board === null}<option value={-1} disabled>Choose a stop</option>{/if}
									{#each p.stops.slice(0, -1) as s, k (k)}
										<option value={k}>{s.name}{prev ? ` · ${meters(distanceM(s, prev))}${i === 0 ? ' from start' : ' away'}` : ''}</option>
									{/each}
								</select>
							</label>
							<label class="flex items-center gap-2 text-xs">
								<span class="w-16 shrink-0 text-muted">Get off at</span>
								<select
									class="min-w-0 flex-1 rounded border border-line bg-surface px-1 py-0.5"
									value={leg.alight ?? -1}
									disabled={leg.board === null}
									onchange={(e) => rb.setStop(i, 'alight', Number(e.currentTarget.value))}
									aria-label={`Stop to get off ride ${i + 1}`}
								>
									{#if leg.alight === null}<option value={-1} disabled>Choose a stop</option>{/if}
									{#each p.stops as s, k (k)}
										{#if leg.board !== null && k > leg.board}
											{@const dist = i === rb.legs.length - 1 ? toStop(s, to) : null}
											<option value={k}>{s.name} · {k - leg.board} {k - leg.board === 1 ? 'stop' : 'stops'}{dist !== null ? ` · ${meters(dist)} to destination` : ''}</option>
										{/if}
									{/each}
								</select>
							</label>
							{#if rb.active === i && (leg.board === null || leg.alight === null)}
								<p class="text-xs text-accent">Or click one of its stops on the map.</p>
							{/if}
						{/if}
					{/if}
				</div>
			{/each}

			{#if rb.legs.length < MAX_COMPOSED_LEGS}
				<div class="space-y-1.5 rounded-md border border-dashed border-line p-2">
					<p class="text-xs font-medium">{rb.legs.length ? 'Then ride…' : 'First ride'}</p>
					{#if nearbyLines.length}
						<div class="flex flex-wrap items-center gap-1 text-xs" data-testid="nearby-lines">
							<span class="text-muted">Near {anchor?.name}:</span>
							{#each nearbyLines as n (n.line.id)}
								<button type="button" class="rounded hover:opacity-80" title={`Stop ${n.stop.name}, ${meters(n.distanceM)} walk`}
									aria-label={`Ride the ${n.line.label} from ${n.stop.name} (${meters(n.distanceM)} walk)`} onclick={() => add(n.line)}>
									<LinePill label={n.line.label} mode={n.line.mode} color={n.line.color} textColor={n.line.textColor} />
								</button>
							{/each}
						</div>
					{/if}
					{#if preferred.length}
						<div class="flex flex-wrap items-center gap-1 text-xs">
							<span class="text-muted">★ Yours:</span>
							{#each preferred as l (l.id)}
								{@const o = option(l)}
								<button type="button" class="rounded hover:opacity-80" aria-label={`Ride the ${l.label}`} onclick={() => add(l)}>
									<LinePill label={l.label} mode={l.mode} color={o.color} textColor={o.textColor} />
								</button>
							{/each}
						</div>
					{/if}
					<LinePicker label="Add a ride on this line" placeholder="Any line (e.g. 152, D, Mitre)" exclude={[...used]} onpick={add} />
				</div>
			{:else}
				<p class="text-xs text-muted">Up to {MAX_COMPOSED_LEGS} rides.</p>
			{/if}

			{#if rb.legs.length}
				<div class="flex flex-wrap items-center gap-2 text-xs">
					<select bind:value={leave} class="rounded border border-line bg-surface px-1 py-0.5" aria-label="When to leave">
						<option value="now">Leave now</option>
						<option value="at">Leave at</option>
					</select>
					{#if leave === 'at'}<input type="datetime-local" bind:value={leaveAt} class="rounded border border-line bg-surface px-1 py-0.5" />{/if}
					<button type="button" class="ml-auto rounded px-1.5 text-muted hover:bg-surface-2" onclick={() => (rb.clear(), (saved = false))}>Clear</button>
				</div>
			{/if}

			{#if rb.legs.length && !complete}
				<p class="text-xs text-muted">Choose where to board and get off every ride to see the times.</p>
			{:else if status === 'loading' && !first}
				<p class="text-xs text-muted">Timing your route…</p>
			{:else if error}
				<p class="rounded-md border border-warn-line bg-warn-bg px-2 py-1.5 text-xs text-warn-fg" role="alert">{error}</p>
			{:else if complete && first}
				<div class={['space-y-2 rounded-md border border-accent/40 bg-accent/5 p-2', status === 'loading' && 'opacity-60']} data-testid="builder-result">
					<p class="font-medium">
						{hhmm(first.start)} → {hhmm(first.end)} · {minutes(first.durationS)}
						<span class="font-normal text-muted">· {meters(first.walkDistanceM)} walking</span>
					</p>
					<ol class="space-y-1 text-xs">
						{#each first.legs as l, k (k)}
							<li class="flex gap-2">
								<span class="w-10 shrink-0 text-muted tabular-nums">{hhmm(l.start)}</span>
								{#if l.transit && l.route}
									<span class="min-w-0">
										<LinePill label={l.route.shortName} mode={l.route.modeKey} color={l.route.color} textColor={l.route.textColor} />
										{l.from.name} → {l.to.name} <span class="text-muted">({minutes(l.durationS)}{l.approximateTimes ? ', approximate times' : ''})</span>
									</span>
								{:else}
									<span class="text-muted"><Icon name="walk" /> Walk {meters(l.distanceM)} ({minutes(l.durationS)})</span>
								{/if}
							</li>
						{/each}
						<li class="flex gap-2"><span class="w-10 shrink-0 text-muted tabular-nums">{hhmm(first.end)}</span> Arrive</li>
					</ol>
					{#if fits.length > 1}
						<p class="text-xs text-muted">Later: {fits.slice(1).map((it) => hhmm(it.start)).join(', ')}</p>
					{/if}
					<div class="flex flex-wrap gap-2 text-xs">
						<button type="button" class="rounded border border-line bg-surface px-2 py-1 hover:bg-surface-2 disabled:opacity-50" disabled={saved} onclick={savePreferred}>
							{saved ? '★ Saved as preferred lines' : '★ Save these lines as preferred'}
						</button>
					</div>
				</div>
			{:else if complete && status === 'idle'}
				<p class="rounded-md border border-warn-line bg-warn-bg px-2 py-1.5 text-xs text-warn-fg" role="alert">
					No departures ride exactly these lines between these stops at this time. Try another time, or check the direction of each ride.
				</p>
			{/if}
		</div>
	{/if}
</section>
