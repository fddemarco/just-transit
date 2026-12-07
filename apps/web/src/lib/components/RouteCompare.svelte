<script lang="ts">
	import { estimateFare, safetyExposure, stability, type Itinerary, type Ranked } from '@just-transit/core';
	import { safetyState } from '#lib/client/safety.svelte.ts';
	import { ars, hhmm, meters, minutes } from '#lib/client/format.ts';
	import { LAYER_INFO, legKind } from '#lib/client/layers.svelte.ts';
	import LinePill from './LinePill.svelte';

	/**
	 * Side-by-side comparison of 2–3 routes: a shared timeline (when each one leaves, rides, walks
	 * and arrives) and a table where the best value of each row is highlighted.
	 */
	let {
		routes,
		rankOf,
		selectedId,
		onselect,
		onremove,
		labelOf
	}: {
		routes: Ranked[];
		/** Position in the ranked list (1-based), shown as "#n". */
		rankOf: (id: string) => number | null;
		selectedId: string | null;
		onselect: (id: string) => void;
		onremove: (id: string) => void;
		/** Overrides "#n" for special routes (e.g. the painted one). */
		labelOf?: (id: string) => string | null;
	} = $props();
	const name = (id: string) => labelOf?.(id) ?? `#${rankOf(id) ?? '–'}`;

	const t = (iso: string) => new Date(iso).getTime();
	const t0 = $derived(Math.min(...routes.map((r) => t(r.start))));
	const t1 = $derived(Math.max(...routes.map((r) => t(r.end))));
	const pct = (ms: number) => ((ms - t0) / Math.max(1, t1 - t0)) * 100;

	const ticks = $derived.by(() => {
		const step = 15 * 60_000;
		const out: number[] = [];
		for (let x = Math.ceil(t0 / step) * step; x <= t1; x += step) out.push(x);
		return out;
	});

	const segColor = (l: Itinerary['legs'][number]) =>
		l.route?.color ?? (l.mode === 'BICYCLE' ? 'var(--accent)' : l.mode === 'CAR' ? '#b45309' : 'var(--muted)');

	const modesOf = (it: Itinerary) => [...new Set(it.legs.map(legKind))];

	interface Row {
		label: string;
		value: (it: Ranked) => number;
		show: (it: Ranked) => string;
		/** Lower is better. Rows without it are informational. */
		best?: boolean;
	}
	const ROWS: Row[] = [
		{ label: 'Leaves', value: (it) => t(it.start), show: (it) => hhmm(it.start) },
		{ label: 'Arrives', value: (it) => t(it.end), show: (it) => hhmm(it.end), best: true },
		{ label: 'Total time', value: (it) => it.durationS, show: (it) => minutes(it.durationS), best: true },
		{ label: 'Transfers', value: (it) => it.transfers, show: (it) => String(it.transfers), best: true },
		{ label: 'Walking', value: (it) => it.walkDistanceM, show: (it) => meters(it.walkDistanceM), best: true },
		{ label: 'Waiting', value: (it) => it.waitingS, show: (it) => minutes(it.waitingS), best: true },
		{
			// SUBE fares only: a taxi or your own car's fuel and parking are not priced.
			label: 'Fare (est.)',
			// A car route's real cost is unknown, so it is never marked as the cheapest.
			value: (it) => (it.carDistanceM > 0 ? Infinity : estimateFare(it).total),
			show: (it) => `~${ars(estimateFare(it).total)}${it.carDistanceM > 0 ? ' + car' : ''}`,
			best: true
		},
		{
			label: 'Arrival spread',
			value: (it) => stability(it).sdS,
			show: (it) => `±${Math.max(1, Math.round(stability(it).sdS / 60))} min`,
			best: true
		}
	];
	/** Only when the safety grid is loaded (after painting a route). */
	const rows = $derived<Row[]>(
		safetyState.grid
			? [
					...ROWS,
					{
						label: 'Street risk',
						value: (it) => safetyExposure(it, safetyState.grid!).exposureS,
						show: (it) => `${safetyExposure(it, safetyState.grid!).avgRel.toFixed(1)}× typical`,
						best: true
					}
				]
			: ROWS
	);
	/** Only when one of the routes uses a car. */
	const CAR_ROW: Row = { label: 'By car', value: (it) => it.carDistanceM, show: (it) => meters(it.carDistanceM) };
	const shownRows = $derived(routes.some((r) => r.carDistanceM > 0) ? [...rows, CAR_ROW] : rows);
	const isBest = (row: Row, it: Ranked) =>
		!!row.best && routes.length > 1 && row.value(it) === Math.min(...routes.map(row.value)) &&
		routes.some((r) => row.value(r) !== row.value(it));
</script>

<section class="space-y-3" aria-label="Route comparison">
	<!-- Shared timeline -->
	<div class="rounded-lg border border-line bg-surface p-3">
		<h3 class="mb-2 text-xs font-medium text-muted">Timeline</h3>
		<div class="relative mb-1 ml-8 h-4 text-[10px] text-muted">
			{#each ticks as x (x)}
				<span class="absolute -translate-x-1/2" style:left="{pct(x)}%">{hhmm(new Date(x).toISOString())}</span>
			{/each}
		</div>
		<ul class="space-y-1.5">
			{#each routes as r (r.id)}
				<li class="flex items-center gap-2">
					<span class="min-w-6 text-right text-xs font-semibold whitespace-nowrap">{name(r.id)}</span>
					<button
						type="button"
						class={[
							'relative h-5 flex-1 rounded',
							selectedId === r.id ? 'ring-2 ring-accent ring-offset-1 ring-offset-surface' : ''
						]}
						onclick={() => onselect(r.id)}
						aria-label="Show route {name(r.id)} on the map"
					>
						{#each r.legs as l, i (i)}
							<span
								class={['absolute rounded-sm', l.transit ? 'top-0 h-full' : 'top-[35%] h-[30%] opacity-40']}
								style:left="{pct(t(l.start))}%"
								style:width="{Math.max(0.6, pct(t(l.end)) - pct(t(l.start)))}%"
								style:background={segColor(l)}
								title="{LAYER_INFO[legKind(l)].label}{l.route ? ` ${l.route.shortName}` : ''}: {hhmm(l.start)}–{hhmm(l.end)}"
							></span>
						{/each}
					</button>
				</li>
			{/each}
		</ul>
	</div>

	<!-- Side-by-side table -->
	<div class="overflow-x-auto rounded-lg border border-line bg-surface">
		<table class="w-full table-fixed text-xs">
			<thead>
				<tr class="border-b border-line">
					<th class="w-20"></th>
					{#each routes as r (r.id)}
						<th
							scope="col"
							class={['px-2 py-2 text-left align-top', selectedId === r.id ? 'bg-accent/10' : '']}
						>
							<div class="flex items-start gap-1">
								<button
									type="button"
									class="font-semibold text-accent hover:underline"
									onclick={() => onselect(r.id)}
									aria-pressed={selectedId === r.id}
								>
									{name(r.id)}
								</button>
								<button
									type="button"
									class="ml-auto rounded px-1 text-muted hover:bg-surface-2"
									onclick={() => onremove(r.id)}
									aria-label="Remove route {name(r.id)} from comparison"
								>
									✕
								</button>
							</div>
						</th>
					{/each}
				</tr>
			</thead>
			<tbody>
				<tr class="border-b border-line">
					<th scope="row" class="px-2 py-1.5 text-left font-normal text-muted">Lines</th>
					{#each routes as r (r.id)}
						<td class={['px-2 py-1.5', selectedId === r.id ? 'bg-accent/10' : '']}>
							<span class="flex flex-wrap gap-1">
								{#each r.legs.filter((l) => l.transit && l.route) as l, i (i)}
									<LinePill label={l.route!.shortName} mode={l.route!.modeKey} color={l.route!.color} textColor={l.route!.textColor} />
								{:else}
									<span class="text-muted">none</span>
								{/each}
							</span>
						</td>
					{/each}
				</tr>
				<tr class="border-b border-line">
					<th scope="row" class="px-2 py-1.5 text-left font-normal text-muted">Modes</th>
					{#each routes as r (r.id)}
						<td class={['px-2 py-1.5', selectedId === r.id ? 'bg-accent/10' : '']}>
							{#each modesOf(r) as k (k)}
								<span title={LAYER_INFO[k].label} class="mr-1">{LAYER_INFO[k].icon}</span>
							{/each}
						</td>
					{/each}
				</tr>
				{#each shownRows as row (row.label)}
					<tr class="border-b border-line last:border-0">
						<th scope="row" class="px-2 py-1.5 text-left font-normal text-muted">{row.label}</th>
						{#each routes as r (r.id)}
							<td class={['px-2 py-1.5 tabular-nums', selectedId === r.id ? 'bg-accent/10' : '']}>
								{#if isBest(row, r)}
									<strong class="text-accent" title="Best of these">{row.show(r)} ✓</strong>
								{:else}
									{row.show(r)}
								{/if}
							</td>
						{/each}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	{#if routes.length < 3}
		<p class="text-xs text-muted">Tick “Compare” on up to 3 routes in the list to add them here.</p>
	{/if}
</section>
