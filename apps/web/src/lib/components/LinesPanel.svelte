<script lang="ts">
	import { MODE_LABEL } from '@just-transit/core';
	import { lineLayers, MAX_SHOWN_LINES } from '#lib/client/line-layers.svelte.ts';
	import { linesState } from '#lib/client/lines.svelte.ts';
	import { prefsState } from '#lib/client/prefs.svelte.ts';
	import LinePicker from './LinePicker.svelte';
	import LinePill from './LinePill.svelte';

	/**
	 * "Lines" over the map: search any bus, subte or train line and add it as its own layer. Each layer lists the
	 * line's directions and branches, which can be switched on and off; shorter services start off.
	 */
	let open = $state(lineLayers.shown.length > 0);
	let expanded = $state<Record<string, boolean>>({});

	linesState.ensure();
	const option = (id: string) => linesState.lines.find((l) => l.id === id) ?? lineLayers.details[id]?.line ?? null;
	/** The user's saved preferred lines that aren't on the map yet: one tap to add. */
	const quick = $derived(prefsState.prefs.lines.preferred.filter((l) => !lineLayers.has(l.id)).slice(0, 6));
</script>

<div class="w-72 max-w-[calc(100vw-1rem)] rounded-lg border border-line bg-surface/95 text-xs shadow-md backdrop-blur" data-testid="lines-panel">
	<button
		type="button"
		class="flex w-full items-center gap-2 px-2.5 py-1.5 font-medium"
		aria-expanded={open}
		onclick={() => (open = !open)}
	>
		<span aria-hidden="true">{open ? '▾' : '▸'}</span>
		Lines on the map
		{#if lineLayers.shown.length}<span class="rounded bg-surface-2 px-1 text-muted">{lineLayers.shown.length}</span>{/if}
	</button>
	{#if open}
		<div class="max-h-[45vh] space-y-2 overflow-y-auto border-t border-line px-2.5 py-2">
			{#if lineLayers.shown.length}
				<ul class="space-y-1" aria-label="Lines on the map">
					{#each lineLayers.shown as s (s.id)}
						{@const d = lineLayers.details[s.id]}
						{@const o = option(s.id)}
						<li class="rounded-md border border-line bg-surface" data-testid="line-layer">
							<div class="flex items-center gap-1.5 px-1.5 py-1">
								<input type="checkbox" checked={s.visible} onchange={() => lineLayers.toggle(s.id)} aria-label={`Show line ${o?.label ?? s.id}`} />
								<LinePill label={o?.label ?? '…'} mode={o?.mode ?? null} color={o?.color ?? null} textColor={o?.textColor ?? null} />
								<button
									type="button"
									class="min-w-0 flex-1 truncate text-left text-muted hover:text-fg"
									title="Directions and branches"
									aria-expanded={!!expanded[s.id]}
									onclick={() => (expanded[s.id] = !expanded[s.id])}
								>
									{expanded[s.id] ? '▾' : '▸'} {o?.longName ?? (o ? MODE_LABEL[o.mode] : 'Loading…')}
								</button>
								<button type="button" class="rounded px-1 hover:bg-surface-2" title="Show the whole line" aria-label={`Zoom to line ${o?.label ?? ''}`} onclick={() => lineLayers.add(s.id)}>⤢</button>
								<button type="button" class="rounded px-1 hover:bg-surface-2" aria-label={`Remove line ${o?.label ?? ''}`} onclick={() => lineLayers.remove(s.id)}>✕</button>
							</div>
							{#if lineLayers.errors[s.id]}
								<p class="px-2 pb-1 text-warn-fg">{lineLayers.errors[s.id]}</p>
							{:else if expanded[s.id] && d}
								<ul class="space-y-0.5 border-t border-line px-2 py-1">
									{#each d.patterns as p (p.id)}
										<li>
											<label class="flex cursor-pointer items-center gap-1.5">
												<input type="checkbox" checked={lineLayers.isPatternOn(s.id, p)} onchange={() => lineLayers.togglePattern(s.id, p)} />
												<span class="truncate">→ {p.towards}</span>
												<span class="ml-auto shrink-0 text-muted">{p.main ? '' : 'short · '}{p.stops.length} stops</span>
											</label>
										</li>
									{/each}
								</ul>
							{/if}
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-muted">Search a line to see its whole route and stops. Add several to compare them.</p>
			{/if}
			{#if quick.length}
				<div class="flex flex-wrap items-center gap-1">
					<span class="text-muted">★ Yours:</span>
					{#each quick as l (l.id)}
						{@const o = option(l.id)}
						<button type="button" class="rounded hover:opacity-80" title={`Show line ${l.label}`} onclick={() => lineLayers.add(l.id)}>
							<LinePill label={l.label} mode={l.mode} color={o?.color ?? null} textColor={o?.textColor ?? null} />
						</button>
					{/each}
				</div>
			{/if}
			{#if lineLayers.shown.length >= MAX_SHOWN_LINES}
				<p class="text-muted">Up to {MAX_SHOWN_LINES} lines: adding another removes the oldest.</p>
			{/if}
			<LinePicker
				up
				label="Search a line to show on the map"
				placeholder="Show a line (e.g. 152, D, Mitre)"
				exclude={lineLayers.shown.map((l) => l.id)}
				onpick={(l) => lineLayers.add(l.id)}
			/>
		</div>
	{/if}
</div>
