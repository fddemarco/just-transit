<script lang="ts">
	import {
		MODE_LABEL,
		TRANSIT_MODES,
		markUnavailable,
		removeUnavailable,
		splitUnavailable,
		type UnavailableEntry,
		type UnavailableTarget
	} from '@just-transit/core';
	import { clock, prefsState } from '#lib/client/prefs.svelte.ts';
	import LinePicker from './LinePicker.svelte';
	import LinePill from './LinePill.svelte';

	/**
	 * Always-visible status of user-declared outages (header of every screen). Opens a panel to add,
	 * remove, switch between "today only" and "until I remove it", or re-activate recent ones.
	 */

	let dialog: HTMLDialogElement;
	let scope = $state<'today' | 'durable'>('today');

	const split = $derived(splitUnavailable(prefsState.prefs.unavailable, clock.now));
	const active = $derived(split.active);
	const recent = $derived(split.recent);

	const time = (iso: string) =>
		new Date(iso).toLocaleString('en-GB', {
			timeZone: 'America/Argentina/Buenos_Aires',
			weekday: 'short',
			hour: '2-digit',
			minute: '2-digit'
		});

	const short = (e: UnavailableEntry) =>
		e.target.kind === 'line' ? e.target.line.label : MODE_LABEL[e.target.mode];

	function mark(target: UnavailableTarget, s: 'today' | 'durable', note?: string) {
		prefsState.update((p) => {
			p.unavailable = markUnavailable(p.unavailable, target, s, new Date(), note);
		});
	}
	function remove(id: string) {
		prefsState.update((p) => {
			p.unavailable = removeUnavailable(p.unavailable, id);
		});
	}
</script>

{#snippet target(t: UnavailableTarget)}
	{#if t.kind === 'mode'}
		<span class="font-medium">{MODE_LABEL[t.mode]} (all lines)</span>
	{:else}
		<LinePill label={t.line.label} mode={t.line.mode} />
	{/if}
{/snippet}

<button
	type="button"
	onclick={() => dialog.showModal()}
	aria-haspopup="dialog"
	class={[
		'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm sm:gap-2 sm:px-3',
		active.length ? 'border-warn-line bg-warn-bg text-warn-fg' : 'border-line text-muted hover:bg-surface-2'
	]}
>
	<span aria-hidden="true">{active.length ? '⚠' : '✓'}</span>
	{#if active.length === 0}
		All available
	{:else}
		{active.length}
		{active.length === 1 ? 'service unavailable' : 'services unavailable'}
		<span class="flex gap-1 text-xs font-semibold">
			{#each active.slice(0, 3) as e (e.id)}<span>{short(e)}</span>{/each}
			{#if active.length > 3}<span>+{active.length - 3}</span>{/if}
		</span>
	{/if}
</button>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
	bind:this={dialog}
	class="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-fg shadow-xl"
	onclick={(e) => e.target === dialog && dialog.close()}
>
	<div class="flex items-start justify-between gap-4 border-b border-line p-4">
		<div>
			<h2 class="font-semibold">Unavailable services</h2>
			<p class="mt-1 text-sm text-muted">
				Anything marked here is excluded from every search. You decide what is running; we don't
				verify it. Profile: <strong>{prefsState.profile.name}</strong>.
			</p>
		</div>
		<button type="button" class="rounded px-2 text-muted hover:bg-surface-2" onclick={() => dialog.close()} aria-label="Close">✕</button>
	</div>

	<section class="space-y-2 p-4">
		<h3 class="text-sm font-medium">Active now</h3>
		{#if active.length === 0}
			<p class="text-sm text-muted">None. All lines and modes can be used.</p>
		{/if}
		<ul class="space-y-2">
			{#each active as e (e.id)}
				<li class="flex flex-wrap items-center gap-2 rounded-lg border border-warn-line bg-warn-bg px-3 py-2 text-sm text-warn-fg">
					{@render target(e.target)}
					<span>{e.scope === 'today' ? `today only · until ${time(e.expiresAt!)}` : 'until I remove it'}</span>
					<span class="ml-auto flex gap-1">
						<button
							type="button"
							class="rounded border border-warn-line px-2 py-0.5 text-xs hover:bg-surface"
							onclick={() => mark(e.target, e.scope === 'today' ? 'durable' : 'today', e.note)}
						>
							{e.scope === 'today' ? 'Keep until removed' : 'Today only'}
						</button>
						<button type="button" class="rounded border border-warn-line px-2 py-0.5 text-xs hover:bg-surface" onclick={() => remove(e.id)}>
							It's running
						</button>
					</span>
				</li>
			{/each}
		</ul>
	</section>

	<section class="space-y-3 border-t border-line p-4">
		<h3 class="text-sm font-medium">Mark as unavailable</h3>
		<fieldset class="flex gap-4 text-sm">
			<legend class="sr-only">Duration</legend>
			<label class="flex items-center gap-1.5">
				<input type="radio" bind:group={scope} value="today" /> Today only
				<span class="text-muted">(default)</span>
			</label>
			<label class="flex items-center gap-1.5">
				<input type="radio" bind:group={scope} value="durable" /> Until I remove it
			</label>
		</fieldset>
		<LinePicker
			exclude={active.flatMap((e) => (e.target.kind === 'line' ? [e.target.line.id] : []))}
			onpick={(line) => mark({ kind: 'line', line }, scope)}
		/>
		<div class="flex flex-wrap gap-2">
			{#each TRANSIT_MODES.filter((m) => !active.some((e) => e.id === `mode:${m}`)) as m (m)}
				<button
					type="button"
					class="rounded-full border border-line px-3 py-1 text-sm hover:bg-surface-2"
					onclick={() => mark({ kind: 'mode', mode: m }, scope)}
				>
					All {MODE_LABEL[m].toLowerCase()}
				</button>
			{/each}
		</div>
	</section>

	{#if recent.length}
		<section class="space-y-2 border-t border-line p-4">
			<h3 class="text-sm font-medium">Recent (expired)</h3>
			<ul class="space-y-1">
				{#each recent as e (e.id)}
					<li class="flex items-center gap-2 text-sm">
						{@render target(e.target)}
						<span class="text-muted">expired {time(e.expiresAt!)}</span>
						<button
							type="button"
							class="ml-auto rounded border border-line px-2 py-0.5 text-xs hover:bg-surface-2"
							onclick={() => mark(e.target, 'today')}
						>
							Mark again for today
						</button>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</dialog>
