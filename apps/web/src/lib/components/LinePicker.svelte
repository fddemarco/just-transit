<script lang="ts">
	import { MODE_LABEL, type LineRef } from '@just-transit/core';
	import { linesState } from '#lib/client/lines.svelte.ts';
	import LinePill from './LinePill.svelte';

	let {
		onpick,
		exclude = [],
		placeholder = 'Search line (e.g. 152, D, Mitre)',
		up = false,
		label = 'Search line'
	}: {
		onpick: (line: LineRef) => void;
		exclude?: string[];
		placeholder?: string;
		/** Open the suggestions above the box (for a box near the bottom of the screen). */
		up?: boolean;
		label?: string;
	} = $props();

	let q = $state('');
	linesState.ensure();

	const matches = $derived.by(() => {
		const t = q.trim().toLowerCase();
		if (!t) return [];
		return linesState.lines
			.filter(
				(l) =>
					!exclude.includes(l.id) &&
					(l.label.toLowerCase().startsWith(t) || l.longName?.toLowerCase().includes(t))
			)
			.slice(0, 8);
	});
</script>

<div class="relative">
	<input
		bind:value={q}
		placeholder={linesState.loading ? 'Loading lines…' : placeholder}
		disabled={linesState.loading}
		class="w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm"
		aria-label={label}
	/>
	{#if linesState.error}<p class="mt-1 text-xs text-warn-fg">{linesState.error}</p>{/if}
	{#if matches.length}
		<ul
			class={[
				'absolute z-20 max-h-64 w-full overflow-auto rounded-md border border-line bg-surface shadow-lg',
				up ? 'bottom-full mb-1' : 'mt-1'
			]}
		>
			{#each matches as l (l.id)}
				<li>
					<button
						type="button"
						class="flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm hover:bg-surface-2"
						onclick={() => {
							onpick({ id: l.id, label: l.label, mode: l.mode });
							q = '';
						}}
					>
						<LinePill label={l.label} mode={l.mode} color={l.color} textColor={l.textColor} />
						<span class="truncate text-muted">{MODE_LABEL[l.mode]}{l.longName ? ` · ${l.longName}` : ''}</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>
