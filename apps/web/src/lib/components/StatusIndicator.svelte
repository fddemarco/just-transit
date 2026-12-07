<script lang="ts">
	import { onMount } from 'svelte';
	import { healthState } from '#lib/client/health.svelte.ts';

	/**
	 * Header status: is the web app answering, is the routing engine ready, and how long things take. The dot is the
	 * whole story at a glance; the panel has latencies and the split of the last search's time.
	 */

	let dialog: HTMLDialogElement;
	onMount(() => healthState.start());

	const r = $derived(healthState.report);
	const level = $derived(
		healthState.unreachable ? 'down' : !r ? 'unknown' : r.otp.status === 'fixture' ? 'demo' : r.status
	);
	const LABEL = {
		unknown: 'Checking…',
		ok: 'Online',
		demo: 'Demo data',
		degraded: 'Timetables expired',
		down: 'Routing offline'
	} as const;
	const label = $derived(healthState.unreachable ? 'Offline' : LABEL[level]);
	const DOT = {
		unknown: 'bg-muted',
		ok: 'bg-green-600',
		demo: 'bg-sky-600',
		degraded: 'bg-amber-500',
		down: 'bg-red-600'
	} as const;

	const ms = (v: number | null | undefined) =>
		v == null ? '—' : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`;
	const date = (iso: string | null) =>
		iso
			? new Date(iso).toLocaleDateString('en-GB', {
					timeZone: 'America/Argentina/Buenos_Aires',
					day: 'numeric',
					month: 'short',
					year: 'numeric'
				})
			: '—';
	const uptime = (s: number) =>
		s < 3600 ? `${Math.round(s / 60)} min` : s < 86400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`;

	const q = $derived(healthState.lastQuery);
	const networkMs = $derived(q && q.serverMs != null ? Math.max(0, q.clientMs - q.serverMs) : null);
	// Proportional bar of the last search: routing engine, web app, network.
	const bar = $derived.by(() => {
		if (!q || q.serverMs == null) return [];
		const parts = [
			{ name: 'Routing engine', ms: q.otpMs ?? 0, cls: 'bg-accent' },
			{ name: 'Web app', ms: q.appMs ?? 0, cls: 'bg-amber-500' },
			{ name: 'Network & browser', ms: networkMs ?? 0, cls: 'bg-muted' }
		];
		const total = parts.reduce((t, p) => t + p.ms, 0) || 1;
		return parts.map((p) => ({ ...p, pct: (p.ms / total) * 100 }));
	});
</script>

<button
	type="button"
	onclick={() => {
		dialog.showModal();
		void healthState.check();
	}}
	aria-haspopup="dialog"
	title="Service status"
	class="flex items-center gap-1.5 rounded-full px-2 py-1 text-xs text-muted hover:bg-surface-2 hover:text-fg"
>
	<span class={['inline-block size-2 rounded-full', DOT[healthState.unreachable ? 'down' : level]]} aria-hidden="true"></span>
	<!-- On phones the dot alone keeps the header on one row; the label stays for screen readers. -->
	<span class="sr-only sm:not-sr-only">{label}</span>
</button>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
	bind:this={dialog}
	aria-label="Service status"
	class="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-fg shadow-xl"
	onclick={(e) => e.target === dialog && dialog.close()}
>
	<div class="flex items-start justify-between gap-4 border-b border-line p-4">
		<h2 class="font-semibold">Service status</h2>
		<button type="button" class="rounded px-2 text-muted hover:bg-surface-2" onclick={() => dialog.close()} aria-label="Close">✕</button>
	</div>

	<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 p-4 text-sm">
		<dt class="text-muted">Web app</dt>
		<dd>
			{#if healthState.unreachable}
				<span class="font-medium text-red-700">Not responding</span>
			{:else if r}
				<span class="font-medium">OK</span> · {ms(healthState.roundTripMs)} round trip
				<div class="text-xs text-muted">
					up {uptime(r.web.uptimeS)}{r.web.revision ? ` · ${r.web.revision}` : ''}
				</div>
			{:else}
				Checking…
			{/if}
		</dd>

		<dt class="text-muted">Routing engine</dt>
		<dd data-testid="otp-status">
			{#if !r || healthState.unreachable}
				—
			{:else if r.otp.status === 'ready'}
				<span class="font-medium">{r.otp.expired ? 'Ready, timetables expired' : 'Ready'}</span> · {ms(r.otp.latencyMs)}
				<div class="text-xs text-muted">Timetables {date(r.otp.serviceRange.start)} – {date(r.otp.serviceRange.end)}</div>
			{:else if r.otp.status === 'fixture'}
				<span class="font-medium">Demo data</span>
				<div class="text-xs text-muted">Synthetic routes; the real trip planner is not connected.</div>
			{:else}
				<span class="font-medium text-red-700">
					{r.otp.status === 'unconfigured' ? 'Not configured' : r.otp.status === 'unreachable' ? 'Unreachable' : 'Error'}
				</span>
				{#if r.otp.latencyMs != null}· after {ms(r.otp.latencyMs)}{/if}
				<div class="text-xs break-words text-muted">{r.otp.detail}</div>
			{/if}
		</dd>
	</dl>

	<section class="space-y-2 border-t border-line p-4 text-sm">
		<h3 class="font-medium">Last search</h3>
		{#if !q}
			<p class="text-muted">No search yet.</p>
		{:else}
			<p data-testid="last-search">
				<strong>{ms(q.clientMs)}</strong> total:
				routing engine {ms(q.otpMs)}{q.otpCalls && q.otpCalls > 1 ? ` (${q.otpCalls} searches in parallel)` : ''},
				web app {ms(q.appMs)}, network {ms(networkMs)}.
			</p>
			{#if bar.length}
				<div class="flex h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
					{#each bar as p (p.name)}<div class={p.cls} style:width="{p.pct}%" title="{p.name}: {ms(p.ms)}"></div>{/each}
				</div>
				<ul class="flex flex-wrap gap-x-3 text-xs text-muted">
					{#each bar as p (p.name)}
						<li class="flex items-center gap-1"><span class={['inline-block size-2 rounded-full', p.cls]}></span>{p.name}</li>
					{/each}
				</ul>
			{/if}
		{/if}
	</section>

	<div class="flex items-center justify-between border-t border-line p-4 text-xs text-muted">
		<span>{r ? `Checked ${new Date(r.checkedAt).toLocaleTimeString('en-GB', { timeZone: 'America/Argentina/Buenos_Aires' })}` : ''}</span>
		<button
			type="button"
			disabled={healthState.checking}
			onclick={() => healthState.check()}
			class="rounded border border-line px-2 py-1 text-fg hover:bg-surface-2 disabled:opacity-50"
		>
			{healthState.checking ? 'Checking…' : 'Check again'}
		</button>
	</div>
</dialog>
