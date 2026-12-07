<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import UnavailableBar from '#lib/components/UnavailableBar.svelte';
	import StatusIndicator from '#lib/components/StatusIndicator.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>just transit · Buenos Aires</title>
	<meta
		name="description"
		content="Open trip planner for buses, subway, trains, bikes and walking in the City of Buenos Aires, with visible and editable preferences."
	/>
</svelte:head>

<div class="flex h-dvh flex-col">
	<header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2">
		<a href="/" class="font-semibold tracking-tight">just transit</a>
		<!-- Always visible on every screen: what the user declared as not running. -->
		<UnavailableBar />
		<nav class="ml-auto flex items-center gap-1 text-sm">
			<StatusIndicator />
			<a href="/preferences" class="rounded px-2 py-1 text-muted hover:bg-surface-2 hover:text-fg">
				Preferences
			</a>
		</nav>
	</header>
	<div class="flex min-h-0 flex-1 flex-col">{@render children()}</div>
</div>
