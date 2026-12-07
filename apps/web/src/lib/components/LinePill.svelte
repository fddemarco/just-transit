<script lang="ts" module>
	import type { TransitModeKey } from '@just-transit/core';
	export const MODE_ICON: Record<TransitModeKey, string> = {
		bus: '🚌',
		subway: 'Ⓢ',
		train: '🚆',
		tram: '🚊'
	};
</script>

<script lang="ts">
	let {
		label,
		mode = null,
		color = null,
		textColor = null
	}: {
		label: string;
		mode?: TransitModeKey | null;
		color?: string | null;
		textColor?: string | null;
	} = $props();
</script>

<span
	class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-display text-sm leading-none font-bold"
	style:background={color ?? 'var(--surface-2)'}
	style:color={color ? (textColor ?? '#fff') : 'var(--fg)'}
>
	{#if mode}<span aria-hidden="true">{MODE_ICON[mode]}</span>{/if}
	{label}
</span>
