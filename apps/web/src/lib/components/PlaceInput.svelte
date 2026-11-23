<script lang="ts" module>
	export interface PlaceValue {
		label: string;
		lat: number;
		lon: number;
	}
</script>

<script lang="ts">
	interface GeoResult extends PlaceValue {
		detail: string;
		source: string;
	}

	let {
		label,
		value = $bindable(null),
		allowMyLocation = false
	}: { label: string; value: PlaceValue | null; allowMyLocation?: boolean } = $props();

	const uid = $props.id();
	let text = $state(value?.label ?? '');
	let results = $state<GeoResult[]>([]);
	let open = $state(false);
	let busy = $state(false);
	let typed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let ctl: AbortController | undefined;

	// Reflect external changes (map click, swap) in the text box.
	$effect(() => {
		text = value?.label ?? '';
		typed = false;
	});

	function oninput() {
		typed = true;
		if (!text) value = null;
		clearTimeout(timer);
		ctl?.abort();
		if (text.trim().length < 3) return;
		timer = setTimeout(async () => {
			ctl = new AbortController();
			busy = true;
			try {
				const r = await fetch(`/api/geocode?q=${encodeURIComponent(text)}`, { signal: ctl.signal });
				results = (await r.json()).results ?? [];
				open = typed;
			} catch {
				/* aborted or offline */
			} finally {
				busy = false;
			}
		}, 300);
	}

	function pick(r: PlaceValue) {
		value = { label: r.label, lat: r.lat, lon: r.lon };
		open = false;
	}
</script>

<div class="relative">
	<label for={uid} class="block text-xs font-medium text-muted">{label}</label>
	<div class="mt-1 flex gap-1">
			<input
				id={uid}
				bind:value={text}
				{oninput}
				onfocus={() => results.length && typed && (open = true)}
				onblur={() => setTimeout(() => (open = false), 150)}
				placeholder="Dirección, lugar o estación"
				class="w-full rounded-md border border-line bg-surface px-2.5 py-2 text-sm text-fg"
				autocomplete="off"
			/>
			{#if allowMyLocation}
				<button
					type="button"
					title="Usar mi ubicación"
					aria-label="Usar mi ubicación"
					class="rounded-md border border-line px-2 text-sm hover:bg-surface-2"
					onclick={() =>
						navigator.geolocation?.getCurrentPosition((p) =>
							pick({ label: 'Mi ubicación', lat: p.coords.latitude, lon: p.coords.longitude })
						)}>◎</button
				>
			{/if}
	</div>
	{#if busy}<span class="absolute top-8 right-12 text-xs text-muted">buscando…</span>{/if}
	{#if open && results.length}
		<ul class="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-md border border-line bg-surface shadow-lg">
			{#each results as r (`${r.lat},${r.lon}`)}
				<li>
					<button
						type="button"
						class="block w-full px-2.5 py-1.5 text-left text-sm hover:bg-surface-2"
						onmousedown={(e) => e.preventDefault()}
						onclick={() => pick(r)}
					>
						<span class="block">{r.label}</span>
						{#if r.detail}<span class="block text-xs text-muted">{r.detail}</span>{/if}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>
