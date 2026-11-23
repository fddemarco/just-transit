<script lang="ts">
	import { MODE_LABEL, type LineRef, type Ranked } from '@just-transit/core';
	import { hhmm, meters, minutes } from '#lib/client/format.ts';
	import LinePill from './LinePill.svelte';

	/** Step by step, with a one-click "Not running today" for each line. */
	let { it, onunavailable }: { it: Ranked; onunavailable: (line: LineRef) => void } = $props();
	const APPROX_HINT =
		'No current public timetable exists for this line: times come from an older official timetable and can be off. The route and stops are real.';
</script>

<div class="space-y-3">
	<ol class="space-y-2 text-sm">
		{#each it.legs as l, i (i)}
			<li class="flex gap-3">
				<span class="w-11 shrink-0 pt-0.5 text-xs text-muted tabular-nums" title={l.approximateTimes ? APPROX_HINT : undefined}
					>{l.approximateTimes ? '~' : ''}{hhmm(l.start)}</span
				>
				<div class="min-w-0 flex-1 border-l-2 pl-3" style:border-color={l.route?.color ?? 'var(--line)'}>
					{#if l.transit && l.route}
						<div class="flex flex-wrap items-center gap-2">
							<LinePill label={l.route.shortName} mode={l.route.modeKey} color={l.route.color} textColor={l.route.textColor} />
							{#if l.headsign}<span class="text-muted">towards {l.headsign}</span>{/if}
							{#if l.route.modeKey}
								<button
									type="button"
									class="ml-auto rounded border border-line px-1.5 py-0.5 text-[11px] text-muted hover:bg-surface-2 hover:text-fg"
									title="Exclude this line from searches for today"
									onclick={() => onunavailable({ id: l.route!.id, label: l.route!.shortName, mode: l.route!.modeKey! })}
								>
									Not running today
								</button>
							{/if}
						</div>
						<div class="mt-0.5">{l.from.name} → {l.to.name}</div>
						<div class="text-xs text-muted">
							{minutes(l.durationS)} · {l.route.modeKey ? MODE_LABEL[l.route.modeKey] : l.mode}
							{#if l.approximateTimes}
								· <span class="text-warn-fg underline decoration-dotted" title={APPROX_HINT}>approximate times</span>
							{:else if l.scheduled}
								· scheduled time
							{/if}
						</div>
					{:else}
						<div>
							{l.mode === 'BICYCLE' ? (l.rentedBike ? '🚲 Ecobici' : '🚲 Bike') : '🚶 Walk'}
							{meters(l.distanceM)}
							<span class="text-muted"> · {minutes(l.durationS)} · to {l.to.name || 'destination'}</span>
						</div>
					{/if}
				</div>
			</li>
		{/each}
		<li class="flex gap-3">
			<span class="w-11 shrink-0 text-xs text-muted tabular-nums">{hhmm(it.end)}</span>
			<span class="pl-3.5 font-medium">Arrival</span>
		</li>
	</ol>
	<details class="text-xs text-muted">
		<summary class="cursor-pointer">How this option was scored</summary>
		<ul class="mt-1 space-y-0.5 pl-4">
			<li>Router cost (time weighted by walking and transfers): {minutes(it.score.base)}</li>
			{#if it.score.preferredBonus > 0}<li>Preferred-line bonus: −{minutes(it.score.preferredBonus)}</li>{/if}
			{#if it.score.avoidedPenalty > 0}<li>Avoided-line penalty: +{minutes(it.score.avoidedPenalty)}</li>{/if}
			<li>Final score: {minutes(it.score.adjusted)}</li>
		</ul>
	</details>
</div>
