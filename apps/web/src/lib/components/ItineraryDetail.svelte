<script lang="ts">
	import { MODE_LABEL, type LineRef, type Ranked } from '@just-transit/core';
	import { hhmm, meters, minutes } from '#lib/client/format.ts';
	import LinePill from './LinePill.svelte';

	/** Step by step, with a one-click "No funciona hoy" for each line. */
	let { it, onunavailable }: { it: Ranked; onunavailable: (line: LineRef) => void } = $props();
</script>

<div class="space-y-3">
	<ol class="space-y-2 text-sm">
		{#each it.legs as l, i (i)}
			<li class="flex gap-3">
				<span class="w-11 shrink-0 pt-0.5 text-xs text-muted tabular-nums">{hhmm(l.start)}</span>
				<div class="min-w-0 flex-1 border-l-2 pl-3" style:border-color={l.route?.color ?? 'var(--line)'}>
					{#if l.transit && l.route}
						<div class="flex flex-wrap items-center gap-2">
							<LinePill label={l.route.shortName} mode={l.route.modeKey} color={l.route.color} textColor={l.route.textColor} />
							{#if l.headsign}<span class="text-muted">hacia {l.headsign}</span>{/if}
							{#if l.route.modeKey}
								<button
									type="button"
									class="ml-auto rounded border border-line px-1.5 py-0.5 text-[11px] text-muted hover:bg-surface-2 hover:text-fg"
									title="Excluir esta línea de las búsquedas por hoy"
									onclick={() => onunavailable({ id: l.route!.id, label: l.route!.shortName, mode: l.route!.modeKey! })}
								>
									No funciona hoy
								</button>
							{/if}
						</div>
						<div class="mt-0.5">{l.from.name} → {l.to.name}</div>
						<div class="text-xs text-muted">
							{minutes(l.durationS)} · {l.route.modeKey ? MODE_LABEL[l.route.modeKey] : l.mode}{l.scheduled ? ' · horario programado' : ''}
						</div>
					{:else}
						<div>
							{l.mode === 'BICYCLE' ? (l.rentedBike ? '🚲 Ecobici' : '🚲 Bici') : '🚶 Caminar'}
							{meters(l.distanceM)}
							<span class="text-muted"> · {minutes(l.durationS)} · hasta {l.to.name || 'destino'}</span>
						</div>
					{/if}
				</div>
			</li>
		{/each}
		<li class="flex gap-3">
			<span class="w-11 shrink-0 text-xs text-muted tabular-nums">{hhmm(it.end)}</span>
			<span class="pl-3.5 font-medium">Llegada</span>
		</li>
	</ol>
	<details class="text-xs text-muted">
		<summary class="cursor-pointer">Cómo se puntuó esta opción</summary>
		<ul class="mt-1 space-y-0.5 pl-4">
			<li>Costo del planificador (tiempo ponderado por caminata y transbordos): {minutes(it.score.base)}</li>
			{#if it.score.preferredBonus > 0}<li>Bonus por líneas preferidas: −{minutes(it.score.preferredBonus)}</li>{/if}
			{#if it.score.avoidedPenalty > 0}<li>Penalidad por líneas a evitar: +{minutes(it.score.avoidedPenalty)}</li>{/if}
			<li>Puntaje final: {minutes(it.score.adjusted)}</li>
		</ul>
	</details>
</div>
