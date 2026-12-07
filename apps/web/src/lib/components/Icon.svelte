<script lang="ts">
	import { ICONS, type IconName } from '#lib/client/icons.ts';

	/** A drawn icon from the app's set. Decorative unless `label` is given. */
	let { name, label, class: cls = '' }: { name: IconName; label?: string; class?: string } = $props();
</script>

<svg
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	class={['inline-block size-[1.15em] shrink-0 align-[-0.2em]', cls]}
	role={label ? 'img' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : 'true'}
	>{#if label}<title>{label}</title>{/if}{@html ICONS[name]}</svg
>
