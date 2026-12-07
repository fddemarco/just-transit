<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import { estimateFare, safetyExposure, stability, type Itinerary, type Ranked } from '@just-transit/core';
	import { safetyState } from '#lib/client/safety.svelte.ts';
	import { ars, hhmm, meters, minutes } from '#lib/client/format.ts';
	import { describeLeg, type HoverLeg } from '#lib/client/compare.ts';
	import LinePill from './LinePill.svelte';

	/**
	 * Side-by-side comparison of 2–3 routes: a shared timeline (when each one leaves, rides, walks
	 * and arrives) and a table where the best value of each row is highlighted. Each route has its
	 * own color, the same as on the map; hovering a leg (here or on the map) shows its time.
	 */
	let {
		routes,
		rankOf,
		selectedId,
		onselect,
		onremove,
		labelOf,
		colors,
		hoverLeg = null,
		onhoverleg
	}: {
		routes: Ranked[];
		/** Position in the ranked list (1-based), shown as "#n". */
		rankOf: (id: string) => number | null;
		selectedId: string | null;
		onselect: (id: string) => void;
		onremove: (id: string) => void;
		/** Overrides "#n" for special routes (e.g. the painted one). */
		labelOf?: (id: string) => string | null;
		/** Each route's color, shared with the map. */
		colors: Map<string, string>;
		hoverLeg?: HoverLeg | null;
		onhoverleg?: (h: HoverLeg | null) => void;
	} = $props();
	const colorOf = (id: string) => colors.get(id) ?? 'var(--muted)';
	const isHovered = (id: string, i: number) => hoverLeg?.routeId === id && hoverLeg.leg === i;
	const hover = (routeId: string, leg: number) => onhoverleg?.({ routeId, leg });
	const unhover = () => onhoverleg?.(null);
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

	/** Legs worth listing: drop zero-length walks between platforms. */
	const shownLegs = (it: Itinerary) =>
		it.legs.map((l, i) => ({ l, i })).filter(({ l }) => l.transit || l.durationS >= 30);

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
		<div class="relative mr-14 mb-1 ml-12 h-4 text-[10px] text-muted">
			{#each ticks as x (x)}
				<span class="absolute -translate-x-1/2" style:left="{pct(x)}%">{hhmm(new Date(x).toISOString())}</span>
			{/each}
		</div>
		<ul class="space-y-1.5">
			{#each routes as r (r.id)}
				<li class="flex items-center gap-2" data-testid="timeline-row">
					<span class="flex min-w-6 items-center justify-end gap-1 text-xs font-semibold whitespace-nowrap">
						<span class="inline-block size-2.5 rounded-full" style:background={colorOf(r.id)} aria-hidden="true"></span>
						{name(r.id)}
					</span>
					<button
						type="button"
						class={[
							'relative h-5 flex-1 rounded',
							selectedId === r.id ? 'ring-2 ring-accent ring-offset-1 ring-offset-surface' : ''
						]}
						onclick={() => onselect(r.id)}
						onmouseleave={unhover}
						aria-label="Show route {name(r.id)} on the map"
					>
						{#each r.legs as l, i (i)}
							{@const hovered = isHovered(r.id, i)}
							<span
								class={[
									'absolute rounded-sm transition-[height,top]',
									l.transit ? 'top-0 h-full' : hovered ? 'top-[25%] h-[50%]' : 'top-[35%] h-[30%] opacity-50',
									hovered && 'z-10 outline-2 outline-fg'
								]}
								style:left="{pct(t(l.start))}%"
								style:width="{Math.max(0.6, pct(t(l.end)) - pct(t(l.start)))}%"
								style:background={colorOf(r.id)}
								onmouseenter={() => hover(r.id, i)}
								role="img"
								aria-label="{describeLeg(l).label}, {minutes(l.durationS)}"
								data-testid="timeline-leg"
							></span>
						{/each}
						{#if hoverLeg?.routeId === r.id && r.legs[hoverLeg.leg]}
							{@const l = r.legs[hoverLeg.leg]!}
							{@const d = describeLeg(l)}
							{@const mid = (pct(t(l.start)) + pct(t(l.end))) / 2}
							<span
								role="tooltip"
								class={[
									'pointer-events-none absolute bottom-full z-20 mb-1.5 rounded-md bg-fg px-2 py-1 text-left text-[11px] whitespace-nowrap text-bg shadow-lg',
									mid < 25 ? 'translate-x-0' : mid > 75 ? '-translate-x-full' : '-translate-x-1/2'
								]}
								style:left="{mid < 25 ? pct(t(l.start)) : mid > 75 ? pct(t(l.end)) : mid}%"
							>
								<span class="font-semibold">{#if d.icon}<Icon name={d.icon} />{/if} {d.label}</span> · {minutes(l.durationS)}
								<span class="opacity-75">({hhmm(l.start)}–{hhmm(l.end)})</span>
							</span>
						{/if}
					</button>
					<span class="w-12 text-right text-xs tabular-nums" title="Total time of route {name(r.id)}">{minutes(r.durationS)}</span>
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
								<span class="mt-1 inline-block size-2.5 shrink-0 rounded-full" style:background={colorOf(r.id)} aria-hidden="true"></span>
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
					<th scope="row" class="px-2 py-1.5 text-left align-top font-normal text-muted">Legs</th>
					{#each routes as r (r.id)}
						<td class={['px-1 py-1 align-top', selectedId === r.id ? 'bg-accent/10' : '']}>
							<ol class="space-y-0.5" aria-label="Legs of route {name(r.id)}">
								{#each shownLegs(r) as { l, i } (i)}
									{@const d = describeLeg(l)}
									<li
										class={[
											'flex items-center gap-1 rounded border-l-3 px-1 py-0.5',
											isHovered(r.id, i) ? 'bg-surface-2' : ''
										]}
										style:border-color={colorOf(r.id)}
										onmouseenter={() => hover(r.id, i)}
										onmouseleave={unhover}
										data-testid="compare-leg"
									>
										{#if l.transit && l.route}
											<LinePill label={l.route.shortName} mode={l.route.modeKey} color={l.route.color} textColor={l.route.textColor} />
										{:else}
											{#if d.icon}<span title={d.label}><Icon name={d.icon} label={d.label} /></span>{:else}<span class="text-xs">{d.label}</span>{/if}
										{/if}
										<span class="ml-auto text-muted whitespace-nowrap tabular-nums">{minutes(l.durationS)}</span>
									</li>
								{/each}
							</ol>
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
