<script lang="ts">
	import type { Snippet } from 'svelte';

	/**
	 * Preferences opened from the map: a side panel over the map instead of a separate page, so the
	 * map, the search and its results stay exactly as they were (and update live as settings change).
	 * It is a history entry (shallow routing to /preferences), so the browser's back button closes it.
	 */
	let { open, onclose, children }: { open: boolean; onclose: () => void; children: Snippet } = $props();

	let dialog: HTMLDialogElement;

	$effect(() => {
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	});
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
	bind:this={dialog}
	aria-label="Preferences"
	class="m-0 ml-auto h-dvh max-h-none w-full max-w-2xl border-l border-line bg-bg p-0 text-fg shadow-2xl backdrop:bg-black/30 open:flex open:flex-col"
	oncancel={(e) => (e.preventDefault(), onclose())}
	onclick={(e) => e.target === dialog && onclose()}
>
	<div class="flex items-center gap-2 border-b border-line bg-surface px-4 py-2">
		<button
			type="button"
			class="rounded px-2 py-1 text-sm text-accent hover:bg-surface-2"
			onclick={onclose}
		>← Back to map</button>
		<span class="text-xs text-muted">Changes apply to the map right away.</span>
	</div>
	{#if open}{@render children()}{/if}
</dialog>
