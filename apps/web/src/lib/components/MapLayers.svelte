<script lang="ts">
	import { LAYER_INFO, OPT_IN, layersState, type LayerId } from '#lib/client/layers.svelte.ts';
	import { safetyState } from '#lib/client/safety.svelte.ts';
	import { HELP, LAYER_HELP } from '#lib/client/help.ts';
	import InfoTip from './InfoTip.svelte';
	import Icon from '#lib/components/Icon.svelte';

	/** Collapsible layer switcher over the map. Lists only the layers that have something to show. */
	let { ids }: { ids: LayerId[] } = $props();
	// Open on wide screens; on phones the map is short, so the list starts folded.
	let open = $state(typeof matchMedia === 'undefined' || matchMedia('(min-width: 768px)').matches);
	// Opt-in layers are off by default, so they don't count as "hidden".
	const hiddenCount = $derived(ids.filter((id) => !OPT_IN.includes(id) && !layersState.visible(id)).length);
</script>

<div class="rounded-lg border border-line bg-surface/95 text-xs shadow-md backdrop-blur">
	<div class="flex items-center pr-2">
		<button
			type="button"
			class="flex flex-1 items-center gap-2 px-2.5 py-1.5 font-medium"
			aria-expanded={open}
			onclick={() => (open = !open)}
		>
			<span aria-hidden="true">{open ? '▾' : '▸'}</span>
			Layers
			{#if hiddenCount}<span class="rounded bg-surface-2 px-1 text-muted">{hiddenCount} hidden</span>{/if}
		</button>
		<InfoTip text={HELP.layers} label="Map layers" />
	</div>
	{#if open}
		<ul class="space-y-0.5 border-t border-line px-2.5 py-1.5" role="group" aria-label="Map layers">
			{#each ids as id (id)}
				<li class="flex items-center gap-2">
					<label class="flex flex-1 cursor-pointer items-center gap-2 py-0.5">
						<input type="checkbox" checked={layersState.visible(id)} onchange={() => layersState.toggle(id)} />
						<span class="flex w-4 justify-center text-muted"><Icon name={LAYER_INFO[id].icon} /></span>
						{LAYER_INFO[id].label}
						{#if id === 'safety' && layersState.visible(id)}
							{#if safetyState.status === 'loading'}<span class="text-muted">loading…</span>
							{:else if safetyState.status === 'missing'}<span class="text-warn-fg">unavailable</span>{/if}
						{/if}
					</label>
					<InfoTip text={LAYER_HELP[id]} label={LAYER_INFO[id].label} />
				</li>
			{/each}
		</ul>
	{/if}
</div>
