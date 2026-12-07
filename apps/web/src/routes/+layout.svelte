<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import Wordmark from '#lib/components/Wordmark.svelte';
	import UnavailableBar from '#lib/components/UnavailableBar.svelte';
	import StatusIndicator from '#lib/components/StatusIndicator.svelte';
	import PreferencesDrawer from '#lib/components/PreferencesDrawer.svelte';
	import PreferencesPage from './preferences/+page.svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { lastMapUrl } from '#lib/client/last-trip.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// From the map, Preferences opens as a panel over it (a shallow history entry), so the map, the
	// search and its results are never torn down. Opened directly (link, reload), it is a full page
	// with a link back to the last trip.
	const onMap = $derived(page.route.id === '/');
	const prefsOpen = $derived(onMap && !!page.state.preferences);
	const onPrefsPage = $derived(page.route.id === '/preferences');
	let mapHref = $state('/');
	$effect(() => {
		if (onPrefsPage) mapHref = lastMapUrl();
	});

	function openPrefs(e: MouseEvent) {
		if (!onMap || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		if (!prefsOpen) goto('/preferences', { shallow: true, state: { preferences: true } });
	}
	const closePrefs = () => history.back();
</script>

<svelte:head>
	<link rel="icon" href={favicon} type="image/svg+xml" />
	<meta name="theme-color" content="#eef1f4" media="(prefers-color-scheme: light)" />
	<meta name="theme-color" content="#151922" media="(prefers-color-scheme: dark)" />
	<title>just transit · Buenos Aires</title>
	<meta
		name="description"
		content="Open trip planner for buses, subway, trains, bikes and walking in the City of Buenos Aires, with visible and editable preferences."
	/>
</svelte:head>

<div class="flex h-dvh flex-col">
	<header class="flex flex-wrap items-center gap-x-2 gap-y-2 border-b border-line bg-surface px-3 py-2 sm:gap-x-4 sm:px-4">
		<a
			href={onPrefsPage ? mapHref : '/'}
			class="rounded-md"
			onclick={(e) => prefsOpen && (e.preventDefault(), closePrefs())}
		><Wordmark /></a>
		<!-- Always visible on every screen: what the user declared as not running. -->
		<UnavailableBar />
		<nav class="ml-auto flex items-center gap-0.5 text-sm whitespace-nowrap sm:gap-1">
			<StatusIndicator />
			{#if onPrefsPage}
				<a href={mapHref} class="rounded px-2 py-1 text-accent hover:bg-surface-2">← Back to map</a>
			{:else}
				<a
					href="/preferences"
					class="rounded px-2 py-1 text-muted hover:bg-surface-2 hover:text-fg"
					aria-haspopup="dialog"
					onclick={openPrefs}
				>
					Preferences
				</a>
			{/if}
		</nav>
	</header>
	<div class="flex min-h-0 flex-1 flex-col">{@render children()}</div>
</div>

<PreferencesDrawer open={prefsOpen} onclose={closePrefs}>
	<PreferencesPage />
</PreferencesDrawer>
