<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import UnavailableBar from '#lib/components/UnavailableBar.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>just transit · Buenos Aires</title>
	<meta
		name="description"
		content="Planificador abierto de viajes en colectivo, subte, tren, bici y a pie para CABA y AMBA, con preferencias visibles y editables."
	/>
</svelte:head>

<div class="flex h-dvh flex-col">
	<header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2">
		<a href="/" class="font-semibold tracking-tight">just transit</a>
		<!-- Always visible on every screen: what the user declared as not running. -->
		<UnavailableBar />
		<nav class="ml-auto text-sm">
			<a href="/preferencias" class="rounded px-2 py-1 text-muted hover:bg-surface-2 hover:text-fg">
				Preferencias
			</a>
		</nav>
	</header>
	<div class="flex min-h-0 flex-1 flex-col">{@render children()}</div>
</div>
