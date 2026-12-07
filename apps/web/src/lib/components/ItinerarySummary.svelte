<script lang="ts">
	import type { Itinerary } from '@just-transit/core';
	import { hhmm, meters, minutes } from '#lib/client/format.ts';
	import LinePill from './LinePill.svelte';

	let { it }: { it: Itinerary } = $props();
	const transit = $derived(it.legs.filter((l) => l.transit && l.route));
	const bike = $derived(it.legs.some((l) => l.mode === 'BICYCLE'));
	const car = $derived(it.legs.some((l) => l.mode === 'CAR'));
	const approx = $derived(it.legs.some((l) => l.approximateTimes));
	/** Set on evaluated itineraries (Ranked): transfers that include walking between stops. */
	const walking = $derived('walkingTransfers' in it && typeof it.walkingTransfers === 'number' ? it.walkingTransfers : 0);
	const stops = $derived(it.legs.slice(0, -1).filter((l) => l.to.via).length);
</script>

<span class="flex flex-wrap items-center gap-1">
	{#if transit.length === 0}
		<span class="text-sm font-medium">{car ? '🚗 By car' : bike ? '🚲 By bike' : '🚶 On foot'}</span>
	{:else}
		{#if car}<span title="Car leg">🚗</span>{/if}
		{#if bike}<span title="Bike leg">🚲</span>{/if}
		{#each transit as l, i (i)}
			{#if i > 0}<span class="text-muted" aria-hidden="true">›</span>{/if}
			<LinePill label={l.route!.shortName} mode={l.route!.modeKey} color={l.route!.color} textColor={l.route!.textColor} />
		{/each}
	{/if}
</span>
<span class="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
	<span title={approx ? 'Includes a line with approximate times' : undefined}
		><strong class="font-display text-lg leading-none font-semibold text-fg">{approx ? '~' : ''}{hhmm(it.start)} – {approx ? '~' : ''}{hhmm(it.end)}</strong> ·
		{minutes(it.durationS)}</span
	>
	<span>🚶 {meters(it.walkDistanceM)}</span>
	{#if it.bikeDistanceM > 0}<span>🚲 {meters(it.bikeDistanceM)}</span>{/if}
	{#if it.carDistanceM > 0}<span>🚗 {meters(it.carDistanceM)}</span>{/if}
	{#if stops}<span>📍 {stops} {stops === 1 ? 'stop' : 'stops'}</span>{/if}
	<span title={walking ? `${walking} of the transfers ${walking === 1 ? 'includes' : 'include'} walking between stops` : undefined}
		>{it.transfers === 0 ? 'no transfers' : `${it.transfers} transfer${it.transfers > 1 ? 's' : ''}`}{walking
			? ` (${walking} on foot)`
			: ''}</span
	>
</span>
