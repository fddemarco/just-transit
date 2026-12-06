<script lang="ts">
	import {
		BETTER,
		RIDE_CV,
		SIMILAR,
		type Better,
		type Enhancement,
		type Ranked,
		type SafetyGrid,
		type Similarity,
		type Suggestion
	} from '@just-transit/core';
	import { ars, meters, minutes, signedArs, signedMinutes } from '#lib/client/format.ts';
	import ItinerarySummary from './ItinerarySummary.svelte';

	/**
	 * "Your route": the itinerary that best follows the painted path, what it costs, and similar
	 * options that are faster, cheaper, nicer (safer streets) or steadier ("enhance").
	 */
	let {
		enhancement,
		match,
		matches,
		selectedId,
		onselect,
		onpickyours,
		oncompare,
		onrepaint,
		onclear,
		safetyGrid,
		safetyStale
	}: {
		enhancement: Enhancement<Ranked>;
		match: Similarity;
		/** Other candidates in order of how well they follow the drawing, for "not this one?". */
		matches: Array<{ itinerary: Ranked; similarity: Similarity }>;
		selectedId: string | null;
		onselect: (id: string) => void;
		onpickyours: (id: string) => void;
		/** Compare these ids side by side (yours first). */
		oncompare: (ids: string[]) => void;
		onrepaint: () => void;
		onclear: () => void;
		safetyGrid: SafetyGrid | null;
		safetyStale: boolean;
	} = $props();

	const yours = $derived(enhancement.yours);
	const c = $derived(yours.costs);
	const pct = (x: number) => `${Math.round(x * 100)}%`;
	const loose = $derived(match.score < 0.6);

	const LISTS: Array<{ key: Better; title: string; hint: string }> = [
		{ key: 'faster', title: 'Faster', hint: `Arrives at least ${BETTER.fasterByS / 60} min earlier` },
		{ key: 'cheaper', title: 'Cheaper', hint: 'Lower estimated SUBE fare' },
		{
			key: 'safer',
			title: 'Nicer: safer streets',
			hint: `Less exposure to street crime and traffic while walking and waiting, at most ${BETTER.maxLaterS / 60} min later`
		},
		{
			key: 'steadier',
			title: 'Steadier',
			hint: `Arrival time varies less from day to day, at most ${BETTER.maxLaterS / 60} min later`
		}
	];
	const pctChange = (d: number, base: number) => `${d > 0 ? '+' : '−'}${Math.round((Math.abs(d) / Math.max(1, base)) * 100)}%`;
	const spread = (s: number) => `±${Math.max(1, Math.round(s / 60))} min`;

	function commonText(s: Suggestion<Ranked>) {
		const parts: string[] = [];
		if (s.common.corridorShare >= 0.05) parts.push(`${pct(s.common.corridorShare)} along your route`);
		if (s.common.sharedLines.length) parts.push(`also rides ${s.common.sharedLines.join(', ')}`);
		if (s.common.sharedTransfers.length) parts.push(`same transfer at ${s.common.sharedTransfers[0]}`);
		return parts.join(' · ');
	}

	const allSuggested = $derived(
		[
			...new Map(
				[...enhancement.faster, ...enhancement.cheaper, ...enhancement.safer, ...enhancement.steadier].map((s) => [s.itinerary.id, s])
			).values()
		]
	);
	const bestOf = $derived(
		[enhancement.faster[0], enhancement.cheaper[0], enhancement.safer[0], enhancement.steadier[0]].filter(
			(s): s is Suggestion<Ranked> => !!s
		)
	);
	let showMatches = $state(false);
</script>

<section class="space-y-3" aria-label="Your painted route">
	<div class="rounded-lg border-2 border-paint/60 bg-surface p-3">
		<div class="mb-2 flex items-center gap-2">
			<h2 class="text-sm font-semibold"><span class="text-paint">✎</span> Your route</h2>
			<span
				class={['rounded px-1.5 py-0.5 text-[11px]', loose ? 'bg-warn-bg text-warn-fg' : 'bg-paint/15 text-paint']}
				title="Share of your drawing this route follows (within {match.toleranceM} m) and share of the route that stays on it"
			>
				follows {pct(match.drawingFollowed)} of your drawing
			</span>
			<span class="ml-auto flex gap-1 text-xs">
				<button type="button" class="rounded px-1.5 text-accent hover:bg-surface-2" onclick={onrepaint}>Repaint</button>
				<button type="button" class="rounded px-1.5 text-muted hover:bg-surface-2" onclick={onclear} aria-label="Clear painted route">✕</button>
			</span>
		</div>
		{#if loose}
			<p class="mb-2 text-xs text-warn-fg">
				No transit route closely follows your drawing. This is the closest one; try a smoother line along streets with buses or the subte, or pick another below.
			</p>
		{/if}
		<button
			type="button"
			class={['block w-full rounded-md border px-2 py-2 text-left', selectedId === yours.itinerary.id ? 'border-paint bg-paint/5' : 'border-line hover:bg-surface-2']}
			onclick={() => onselect(yours.itinerary.id)}
		>
			<ItinerarySummary it={yours.itinerary} />
		</button>

		<h3 class="mt-3 mb-1 text-xs font-medium text-muted">Estimated cost</h3>
		<dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs" data-testid="painted-costs">
			<dt class="text-muted">Time</dt>
			<dd>
				<strong>{minutes(c.durationS)}</strong>
				<span class="text-muted">= {minutes(c.rideS)} riding · {minutes(c.walkS)} walking · {minutes(c.waitS)} waiting</span>
			</dd>
			<dt class="text-muted">Walking</dt>
			<dd>{meters(c.walkM)} · {c.transfers === 0 ? 'no transfers' : `${c.transfers} transfer${c.transfers > 1 ? 's' : ''}`}</dd>
			<dt class="text-muted">Fare</dt>
			<dd>
				<strong>~{ars(c.fare.total)}</strong>
				<span class="text-muted">with a registered SUBE{c.fare.full > c.fare.total ? `, after ${ars(c.fare.full - c.fare.total)} Red SUBE discount` : ''}</span>
				<ul class="mt-0.5 text-muted">
					{#each c.fare.legs as f (f.leg)}
						<li>{f.line}: {ars(f.paid)}{f.note ? ` (${f.note})` : ''}</li>
					{/each}
				</ul>
			</dd>
			<dt class="text-muted">Street safety</dt>
			<dd data-testid="painted-safety">
				{#if c.safety}
					{@const sf = c.safety}
					<strong>{sf.avgRel < 0.8 ? 'Safer than typical' : sf.avgRel <= 1.25 ? 'Typical' : sf.avgRel <= 2.5 ? 'Riskier than typical' : 'Much riskier than typical'}</strong>
					<span class="text-muted">
						· {sf.avgRel.toFixed(1)}× the city's typical street over {minutes(sf.streetS)} on foot or waiting{sf.night ? ' (night)' : ''}
						{#if sf.hotspots.length}· passes {sf.hotspots.length} {sf.hotspots.length === 1 ? 'hotspot' : 'hotspots'}{/if}
						{#if sf.coverage < 0.9}· {pct(1 - sf.coverage)} outside the City, no data there{/if}
					</span>
				{:else}
					<span class="text-muted">No safety data loaded</span>
				{/if}
			</dd>
			<dt class="text-muted">Stability</dt>
			<dd data-testid="painted-stability">
				<strong>{spread(c.stability.sdS)}</strong>
				<span class="text-muted">
					typical day-to-day spread of the arrival time
					{#if c.stability.missRisk >= 0.05}· {pct(c.stability.missRisk)} chance of missing a connection{/if}
				</span>
			</dd>
		</dl>
		<p class="mt-1 text-[11px] text-muted">
			Fares are an estimate (prices as of {c.fare.asOf}); bus lines are priced as national lines.
			{#if safetyGrid}
				Safety: {safetyGrid.meta.source} ({safetyGrid.meta.license}).
				{#if safetyGrid.meta.coarse}Blended with {safetyGrid.meta.coarse}.{/if}
				{#if safetyStale}<strong class="text-warn-fg">These crime figures are old: load a recent year to trust them.</strong>{/if}
			{/if}
			Stability is a model{c.stability.guessedHeadways ? ' (some headways are typical values, not from the timetable)' : ''}, not measured.
		</p>

		{#if matches.length > 1}
			<button type="button" class="mt-2 text-xs text-accent hover:underline" aria-expanded={showMatches} onclick={() => (showMatches = !showMatches)}>
				{showMatches ? '▾' : '▸'} Not the route you meant? Pick another one
			</button>
			{#if showMatches}
				<ul class="mt-1 space-y-1">
					{#each matches.filter((m) => m.itinerary.id !== yours.itinerary.id).slice(0, 5) as m (m.itinerary.id)}
						<li>
							<button type="button" class="block w-full rounded border border-line px-2 py-1 text-left hover:bg-surface-2" onclick={() => onpickyours(m.itinerary.id)}>
								<ItinerarySummary it={m.itinerary} />
								<span class="text-[11px] text-muted">follows {pct(m.similarity.drawingFollowed)} of your drawing</span>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	</div>

	<div class="flex items-center gap-2">
		<h2 class="text-sm font-semibold">Enhance</h2>
		<span class="text-xs text-muted">similar routes that do better</span>
		{#if bestOf.length}
			<button
				type="button"
				class="ml-auto rounded-md border border-line bg-surface px-2 py-1 text-xs hover:bg-surface-2"
				onclick={() => oncompare([yours.itinerary.id, ...new Set(bestOf.map((s) => s.itinerary.id))].slice(0, 3))}
			>
				Compare the best with yours
			</button>
		{/if}
	</div>

	{#if !allSuggested.length}
		<p class="rounded-lg border border-line bg-surface p-3 text-sm text-muted">
			Your route is already the best among {enhancement.similar.length} similar {enhancement.similar.length === 1 ? 'option' : 'options'}: none is faster, cheaper, safer or steadier.
		</p>
	{/if}
	{#if !enhancement.hasSafety}
		<p class="text-xs text-muted">Safer alternatives aren't available: the street-safety data didn't load.</p>
	{/if}

	{#each LISTS as list (list.key)}
		{@const items = enhancement[list.key]}
		{#if items.length}
			<div class="space-y-1" data-testid="enhance-{list.key}">
				<h3 class="text-xs font-medium" title={list.hint}>
					{list.title} <span class="font-normal text-muted">· {list.hint.toLowerCase()}</span>
				</h3>
				<ul class="space-y-1">
					{#each items as s (s.itinerary.id)}
						<li class="relative">
							<button
								type="button"
								onclick={() => onselect(s.itinerary.id)}
								class={['block w-full rounded-lg border px-3 py-2 pr-20 text-left', selectedId === s.itinerary.id ? 'border-accent bg-accent/5' : 'border-line bg-surface hover:bg-surface-2']}
							>
								<ItinerarySummary it={s.itinerary} />
								<span class="mt-1 flex flex-wrap gap-1 text-[11px]">
									<span class={['rounded px-1.5 py-0.5', s.delta.arrivalS < 0 ? 'bg-accent/15 text-accent' : 'bg-surface-2 text-muted']}>arrives {signedMinutes(s.delta.arrivalS)}</span>
									<span class={['rounded px-1.5 py-0.5', s.delta.fare < 0 ? 'bg-accent/15 text-accent' : 'bg-surface-2 text-muted']}>fare {signedArs(s.delta.fare)}</span>
									{#if s.delta.exposureS !== null && c.safety}
										<span class={['rounded px-1.5 py-0.5', s.delta.exposureS < 0 ? 'bg-accent/15 text-accent' : 'bg-surface-2 text-muted']}>street risk {pctChange(s.delta.exposureS, c.safety.exposureS)}</span>
									{/if}
									<span class={['rounded px-1.5 py-0.5', s.delta.spreadS < 0 ? 'bg-accent/15 text-accent' : 'bg-surface-2 text-muted']}>spread {spread(s.costs.stability.sdS)}</span>
								</span>
								<span class="mt-0.5 block text-[11px] text-muted">In common: {commonText(s)}</span>
							</button>
							<button
								type="button"
								class="absolute top-2 right-2 rounded border border-line bg-surface px-1.5 py-0.5 text-[11px] hover:bg-surface-2"
								onclick={() => oncompare([yours.itinerary.id, s.itinerary.id])}
								aria-label="Compare with yours"
							>
								⇄ Compare
							</button>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/each}

	<details class="rounded-lg border border-line bg-surface text-xs">
		<summary class="cursor-pointer px-3 py-2">What counts as “similar”, “faster”, “cheaper”, “nicer” and “steadier”</summary>
		<ul class="list-disc space-y-1 px-3 pb-3 pl-7 text-muted">
			<li>
				<strong class="text-fg">Similar</strong>: has something in common with your route (at least {pct(SIMILAR.minCorridorShare)} of it runs along yours, on any vehicle; or it rides one of the same lines; or it changes vehicles where yours does), and doesn't stray: never more than {SIMILAR.maxDeviationM / 1000} km from your route, and at most {SIMILAR.maxLengthRatio}× as long.
				{#if enhancement.notSimilar}{enhancement.notSimilar} other {enhancement.notSimilar === 1 ? 'option was' : 'options were'} left out as not similar.{/if}
			</li>
			<li><strong class="text-fg">Faster</strong>: arrives at least {BETTER.fasterByS / 60} min earlier.</li>
			<li><strong class="text-fg">Cheaper</strong>: lower estimated fare with a registered SUBE, Red SUBE discounts included.</li>
			<li>
				<strong class="text-fg">Nicer (safer streets)</strong>: at least {pct(BETTER.saferByShare)} less exposure while walking and waiting, arriving at most {BETTER.maxLaterS / 60} min later. Exposure = each second on foot or at a stop × how many reported street crimes (robbery, theft, assault; by day or by night) and, on foot, road injuries happen around there, relative to the city's typical ~150 m block. Source: the City's Mapa del Delito and road-crash open data; only the City publishes them, so time spent in the Province counts as typical.
			</li>
			<li>
				<strong class="text-fg">Steadier</strong>: the arrival time's typical spread is at least {BETTER.steadierByS / 60} min smaller, arriving at most {BETTER.maxLaterS / 60} min later. It's a model: rides vary by {Math.round(RIDE_CV.bus * 100)}% on buses and {Math.round(RIDE_CV.subway * 100)}% on the subte, bus waits are anywhere within one headway, and a tight transfer can mean waiting for the next vehicle. There is no free history of real travel times to measure it yet.
			</li>
		</ul>
	</details>
</section>
