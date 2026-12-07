<script lang="ts" module>
	import type { TransitModeKey } from '@just-transit/core';
	import type { IconName } from '#lib/client/icons.ts';
	export const MODE_ICON: Record<TransitModeKey, IconName> = {
		bus: 'bus',
		subway: 'subway',
		train: 'train',
		tram: 'tram'
	};
</script>

<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';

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
	{#if mode}<Icon name={MODE_ICON[mode]} class="size-[1.05em]" />{/if}
	{label}
</span>
