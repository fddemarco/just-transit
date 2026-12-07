<script lang="ts">
	import {
		DEFAULT_PREFS,
		MODE_LABEL,
		TRANSIT_MODES,
		VEHICLE_KINDS,
		splitUnavailable,
		type LineRef,
		type Prefs
	} from '@just-transit/core';
	import { clock, prefsState } from '#lib/client/prefs.svelte.ts';
	import LinePicker from '#lib/components/LinePicker.svelte';
	import LinePill from '#lib/components/LinePill.svelte';
	import InfoTip from '#lib/components/InfoTip.svelte';
	import { HELP, type HelpKey } from '#lib/client/help.ts';

	/**
	 * Every setting in the Prefs schema appears here, labeled with where it takes effect, so nothing
	 * that changes results is hidden. Anchors (#walk.maxTotalMeters, …) are linked from the
	 * "Why these routes?" panel.
	 */

	const prefs = $derived(prefsState.prefs);
	const set = (fn: (p: Prefs) => void) => prefsState.update(fn);
	const activeUnavailable = $derived(splitUnavailable(prefs.unavailable, clock.now).active);
	let importIssues = $state<string[]>([]);
	let importOk = $state(false);

	type Where = 'router' | 'filter' | 'ranking';
	const WHERE_TAG: Record<Where, { text: string; title: string }> = {
		router: { text: 'search', title: 'Sent to the trip planner: changes which routes are searched' },
		filter: { text: 'limit', title: 'Applied after searching: routes that exceed it go to “hidden alternatives” with the reason' },
		ranking: { text: 'order', title: 'Only changes the order of results' }
	};

	/** Also the tooltip text for this setting. */
	const COUNT_WALKING_HELP =
		'Off: a transfer is a change of vehicle, so getting off a bus and walking to another stop is 1 transfer. On: that walk counts as one more transfer, in the maximum transfers limit, the “fewest transfers” order, the cost per transfer and the counts shown. Walks to the first stop, from the last one and to an intermediate stop never count.';

	type ListKey = 'preferred' | 'avoided' | 'banned';
	const LISTS: Array<{ key: ListKey; title: string; where: Where; help: string }> = [
		{ key: 'preferred', title: 'Preferred lines', where: 'ranking', help: 'Moved up the list.' },
		{ key: 'avoided', title: 'Lines to avoid', where: 'ranking', help: 'Moved down the list, but still shown.' },
		{ key: 'banned', title: 'Lines I never use', where: 'router', help: 'Never used in any search.' }
	];

	function addLine(key: ListKey, line: LineRef) {
		set((p) => {
			// A line lives in at most one list.
			for (const k of ['preferred', 'avoided', 'banned'] as const) p.lines[k] = p.lines[k].filter((l) => l.id !== line.id);
			p.lines[key].push(line);
		});
	}

	function exportJson() {
		const blob = new Blob([JSON.stringify($state.snapshot(prefsState.store), null, 2)], { type: 'application/json' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = 'just-transit-preferences.json';
		a.click();
		URL.revokeObjectURL(a.href);
	}

	async function importJson(e: Event & { currentTarget: HTMLInputElement }) {
		const file = e.currentTarget.files?.[0];
		importOk = false;
		if (!file) return;
		try {
			importIssues = prefsState.import(JSON.parse(await file.text()));
		} catch {
			importIssues = ['The file is not valid JSON.'];
		}
		importOk = importIssues.length === 0;
		e.currentTarget.value = '';
	}

	function newProfile() {
		const name = prompt('Profile name (e.g. “With bike”, “Night”)')?.trim();
		if (!name) return;
		prefsState.setStore((s) => {
			const id = `p${Date.now().toString(36)}`;
			s.profiles.push({ id, name: name.slice(0, 40), prefs: structuredClone($state.snapshot(prefs)) as Prefs });
			s.activeId = id;
		});
	}

	function renameProfile() {
		const name = prompt('New name', prefsState.profile.name)?.trim();
		if (name) prefsState.setStore((s) => void (s.profiles.find((p) => p.id === s.activeId)!.name = name.slice(0, 40)));
	}

	function deleteProfile() {
		if (prefsState.store.profiles.length < 2) return;
		if (!confirm(`Delete the profile “${prefsState.profile.name}”?`)) return;
		prefsState.setStore((s) => {
			s.profiles = s.profiles.filter((p) => p.id !== s.activeId);
			s.activeId = s.profiles[0]!.id;
		});
	}

	const num = (e: Event) => Number((e.currentTarget as HTMLInputElement).value);
</script>

{#snippet tag(where: Where)}
	<span class="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-muted uppercase" title={WHERE_TAG[where].title}>
		{WHERE_TAG[where].text}
	</span>
{/snippet}

{#snippet field(id: string, label: string, where: Where, help?: string, tip?: HelpKey)}
	<div class="flex items-center gap-2" {id}>
		<span class="text-sm font-medium">{label}</span>
		{#if tip}<InfoTip text={HELP[tip]} label={label.replace(/:.*$/, '')} />{/if}
		{@render tag(where)}
	</div>
	{#if help}<p class="text-xs text-muted">{help}</p>{/if}
{/snippet}

{#snippet hardLimit(id: string, label: string, value: number | null, unit: string, def: number, step: number, onset: (v: number | null) => void)}
	<div class="space-y-1 scroll-mt-4">
		{@render field(id, label, 'filter', 'When enabled, routes that exceed it are hidden, with the reason and a button to relax the limit.', id as HelpKey)}
		<div class="flex items-center gap-2 text-sm">
			<label class="flex items-center gap-1.5">
				<input type="checkbox" checked={value !== null} onchange={(e) => onset(e.currentTarget.checked ? def : null)} />
				Limit
			</label>
			{#if value !== null}
				<input type="number" min={step} {step} {value} onchange={(e) => onset(Math.max(step === 1 ? 0 : step, Math.round(num(e))))} class="w-24 rounded border border-line bg-surface px-2 py-1" />
				<span class="text-muted">{unit}</span>
			{:else}
				<span class="text-muted">no limit</span>
			{/if}
		</div>
	</div>
{/snippet}

<main class="mx-auto w-full max-w-2xl flex-1 space-y-6 overflow-y-auto p-4 pb-16">
	<div>
		<h1 class="text-xl font-semibold">Preferences</h1>
		<p class="mt-1 text-sm text-muted">
			Stored only in this browser. Each setting shows where it applies:
			{@render tag('router')} changes what is searched, {@render tag('filter')} hides routes (always visible under “hidden alternatives”),
			{@render tag('ranking')} only changes the order.
		</p>
		{#if prefsState.loadIssues.length}
			<div class="mt-3 rounded-md border border-warn-line bg-warn-bg p-3 text-sm text-warn-fg" role="alert">
				Your saved preferences were invalid and were reset:
				<ul class="mt-1 list-disc pl-5 text-xs">{#each prefsState.loadIssues as i (i)}<li>{i}</li>{/each}</ul>
			</div>
		{/if}
	</div>

	<section class="space-y-2 rounded-lg border border-line bg-surface p-4">
		<h2 class="flex items-center gap-2 font-medium">Profile <InfoTip text={HELP.profile} label="Profile" /></h2>
		<div class="flex flex-wrap items-center gap-2 text-sm">
			<select
				value={prefsState.store.activeId}
				onchange={(e) => prefsState.setStore((s) => void (s.activeId = e.currentTarget.value))}
				class="rounded border border-line bg-surface px-2 py-1"
			>
				{#each prefsState.store.profiles as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
			</select>
			<button type="button" class="rounded border border-line px-2 py-1 hover:bg-surface-2" onclick={newProfile}>New (copy of current)</button>
			<button type="button" class="rounded border border-line px-2 py-1 hover:bg-surface-2" onclick={renameProfile}>Rename</button>
			<button type="button" class="rounded border border-line px-2 py-1 hover:bg-surface-2 disabled:opacity-40" disabled={prefsState.store.profiles.length < 2} onclick={deleteProfile}>Delete</button>
		</div>
	</section>

	<section class="space-y-3 rounded-lg border border-line bg-surface p-4">
		<h2 class="font-medium">Transport modes</h2>
		<div class="space-y-1">
			{@render field('modes', 'Modes I use', 'router', undefined, 'modes')}
			<div class="flex flex-wrap gap-3 text-sm">
				{#each TRANSIT_MODES as m (m)}
					<label class="flex items-center gap-1.5">
						<input type="checkbox" checked={prefs.modes[m]} onchange={(e) => set((p) => void (p.modes[m] = e.currentTarget.checked))} />
						{MODE_LABEL[m]}
					</label>
				{/each}
			</div>
		</div>
		<div id="unavailable" class="space-y-1 scroll-mt-4">
			{@render field('unavailable-label', 'Unavailable', 'router', 'Managed from the indicator in the top bar (visible on every screen).', 'unavailable')}
			<p class="text-sm">
				{#if activeUnavailable.length === 0}
					<span class="text-muted">None.</span>
				{:else}
					{#each activeUnavailable as e (e.id)}
						<span class="mr-2">
							{e.target.kind === 'line' ? e.target.line.label : MODE_LABEL[e.target.mode]}
							<span class="text-xs text-muted">({e.scope === 'today' ? 'today' : 'until removed'})</span>
						</span>
					{/each}
				{/if}
			</p>
		</div>
	</section>

	<section class="space-y-4 rounded-lg border border-line bg-surface p-4">
		<h2 class="font-medium">Lines</h2>
		{#each LISTS as list (list.key)}
			<div class="space-y-1 scroll-mt-4" id={`lines.${list.key}`}>
				{@render field(`lines.${list.key}-label`, list.title, list.where, list.help, `lines.${list.key}`)}
				<div class="flex flex-wrap gap-1.5">
					{#each prefs.lines[list.key] as l (l.id)}
						<span class="flex items-center gap-1">
							<LinePill label={l.label} mode={l.mode} />
							<button
								type="button"
								class="text-xs text-muted hover:text-fg"
								aria-label={`Remove ${l.label}`}
								onclick={() => set((p) => void (p.lines[list.key] = p.lines[list.key].filter((x) => x.id !== l.id)))}>✕</button
							>
						</span>
					{/each}
				</div>
				<LinePicker exclude={prefs.lines[list.key].map((l) => l.id)} onpick={(line) => addLine(list.key, line)} />
			</div>
		{/each}
		<div class="grid gap-3 sm:grid-cols-2">
			<label class="space-y-1 text-sm" id="ranking.preferredLineBonusSeconds">
				{@render field('ranking.preferredLineBonusSeconds-label', 'Preferred line advantage', 'ranking', undefined, 'ranking.preferredLineBonusSeconds')}
				<input type="number" min="0" max="30" value={Math.round(prefs.ranking.preferredLineBonusSeconds / 60)} onchange={(e) => set((p) => void (p.ranking.preferredLineBonusSeconds = Math.min(30, Math.max(0, num(e))) * 60))} class="w-20 rounded border border-line bg-surface px-2 py-1" /> min
			</label>
			<label class="space-y-1 text-sm" id="ranking.avoidedLinePenaltySeconds">
				{@render field('ranking.avoidedLinePenaltySeconds-label', 'Avoided line penalty', 'ranking', undefined, 'ranking.avoidedLinePenaltySeconds')}
				<input type="number" min="0" max="60" value={Math.round(prefs.ranking.avoidedLinePenaltySeconds / 60)} onchange={(e) => set((p) => void (p.ranking.avoidedLinePenaltySeconds = Math.min(60, Math.max(0, num(e))) * 60))} class="w-20 rounded border border-line bg-surface px-2 py-1" /> min
			</label>
		</div>
	</section>

	<section class="space-y-4 rounded-lg border border-line bg-surface p-4">
		<h2 class="font-medium">Walking and transfers</h2>
		<label class="block space-y-1 text-sm scroll-mt-4" id="walk.speedKmh">
			{@render field('walk.speedKmh-label', `Walking speed: ${prefs.walk.speedKmh} km/h`, 'router', undefined, 'walk.speedKmh')}
			<input type="range" min="2.5" max="6.5" step="0.1" value={prefs.walk.speedKmh} oninput={(e) => set((p) => void (p.walk.speedKmh = num(e)))} class="w-full" />
		</label>
		<label class="block space-y-1 text-sm scroll-mt-4" id="walk.reluctance">
			{@render field('walk.reluctance-label', `Walking reluctance: ×${prefs.walk.reluctance}`, 'router', '1 = walking is as good as riding; higher = prefer riding even if it takes longer.', 'walk.reluctance')}
			<input type="range" min="1" max="6" step="0.5" value={prefs.walk.reluctance} oninput={(e) => set((p) => void (p.walk.reluctance = num(e)))} class="w-full" />
		</label>
		{@render hardLimit('walk.maxTotalMeters', 'Maximum walking per trip', prefs.walk.maxTotalMeters, 'm', 800, 100, (v) => set((p) => void (p.walk.maxTotalMeters = v)))}
		{@render hardLimit('walk.maxPerTransferMeters', 'Maximum walking per transfer', prefs.walk.maxPerTransferMeters, 'm between two rides', 400, 50, (v) => set((p) => void (p.walk.maxPerTransferMeters = v)))}
		<label class="block space-y-1 text-sm scroll-mt-4" id="transfers.costSeconds">
			{@render field('transfers.costSeconds-label', `Cost per transfer: ${Math.round(prefs.transfers.costSeconds / 60)} min`, 'router', 'How many extra minutes of travel you accept to save one transfer.', 'transfers.costSeconds')}
			<input type="range" min="0" max="1800" step="60" value={prefs.transfers.costSeconds} oninput={(e) => set((p) => void (p.transfers.costSeconds = num(e)))} class="w-full" />
		</label>
		{@render hardLimit('transfers.max', 'Maximum transfers', prefs.transfers.max, 'transfers', 1, 1, (v) => set((p) => void (p.transfers.max = v)))}
		<div class="space-y-1 scroll-mt-4" id="transfers.countWalking">
			{@render field('transfers.countWalking-label', 'Count walking between stops as a transfer', 'filter', COUNT_WALKING_HELP)}
			<label class="flex items-center gap-1.5 text-sm" title={COUNT_WALKING_HELP}>
				<input type="checkbox" checked={prefs.transfers.countWalking} onchange={(e) => set((p) => void (p.transfers.countWalking = e.currentTarget.checked))} />
				{prefs.transfers.countWalking ? 'Bus → walk → bus = 2 transfers' : 'Bus → walk → bus = 1 transfer (off)'}
			</label>
		</div>
		{@render hardLimit('transfers.maxVehicleTypes', 'Maximum kinds of vehicle per trip', prefs.transfers.maxVehicleTypes, `of ${VEHICLE_KINDS.length} (bus, subway, train, tram, car)`, 1, 1, (v) => set((p) => void (p.transfers.maxVehicleTypes = v === null ? null : Math.min(VEHICLE_KINDS.length, Math.max(1, v)))))}
	</section>

	<section class="space-y-4 rounded-lg border border-line bg-surface p-4">
		<h2 class="font-medium">Bike</h2>
		<div class="space-y-1 scroll-mt-4" id="bike.kind">
			{@render field('bike.kind-label', 'Use a bike', 'router', 'Bikes are not allowed on buses: with your own bike, routes ride to a station and park it, or go all the way by bike.', 'bike.kind')}
			<div class="flex flex-wrap gap-3 text-sm">
				{#each [['none', 'No'], ['own', 'Own bike'], ['ecobici', 'Ecobici']] as [v, l] (v)}
					<label class="flex items-center gap-1.5">
						<input type="radio" name="bike" checked={prefs.bike.kind === v} onchange={() => set((p) => void (p.bike.kind = v as Prefs['bike']['kind']))} />
						{l}
					</label>
				{/each}
			</div>
		</div>
		{#if prefs.bike.kind !== 'none'}
			<label class="block space-y-1 text-sm scroll-mt-4" id="bike.speedKmh">
				{@render field('bike.speedKmh-label', `Cycling speed: ${prefs.bike.speedKmh} km/h`, 'router', undefined, 'bike.speedKmh')}
				<input type="range" min="8" max="28" step="1" value={prefs.bike.speedKmh} oninput={(e) => set((p) => void (p.bike.speedKmh = num(e)))} class="w-full" />
			</label>
			<label class="block space-y-1 text-sm scroll-mt-4" id="bike.reluctance">
				{@render field('bike.reluctance-label', `Cycling reluctance: ×${prefs.bike.reluctance}`, 'router', undefined, 'bike.reluctance')}
				<input type="range" min="1" max="6" step="0.5" value={prefs.bike.reluctance} oninput={(e) => set((p) => void (p.bike.reluctance = num(e)))} class="w-full" />
			</label>
			{@render hardLimit('bike.maxTotalMeters', 'Maximum cycling', prefs.bike.maxTotalMeters, 'm', 5000, 500, (v) => set((p) => void (p.bike.maxTotalMeters = v)))}
		{/if}
	</section>

	<section class="space-y-4 rounded-lg border border-line bg-surface p-4">
		<h2 class="font-medium">Car</h2>
		<div class="space-y-1 scroll-mt-4" id="car.kind">
			{@render field('car.kind-label', 'Use a car', 'router', 'Drive the whole way yourself, or let a taxi, remis or a lift take you all the way or to and from the stops.', 'car.kind')}
			<div class="flex flex-wrap gap-3 text-sm">
				{#each [['none', 'No'], ['own', 'I drive'], ['ride', 'Taxi, remis or a lift']] as [v, l] (v)}
					<label class="flex items-center gap-1.5">
						<input type="radio" name="car" checked={prefs.car.kind === v} onchange={() => set((p) => void (p.car.kind = v as Prefs['car']['kind']))} />
						{l}
					</label>
				{/each}
			</div>
		</div>
		{#if prefs.car.kind !== 'none'}
			<label class="block space-y-1 text-sm scroll-mt-4" id="car.reluctance">
				{@render field('car.reluctance-label', `Car reluctance: ×${prefs.car.reluctance}`, 'router', undefined, 'car.reluctance')}
				<input type="range" min="1" max="6" step="0.5" value={prefs.car.reluctance} oninput={(e) => set((p) => void (p.car.reluctance = num(e)))} class="w-full" />
			</label>
		{/if}
	</section>

	<section class="space-y-4 rounded-lg border border-line bg-surface p-4">
		<h2 class="font-medium">Accessibility and results</h2>
		<label class="flex items-center gap-2 text-sm scroll-mt-4" id="accessibility.wheelchair">
			<input type="checkbox" checked={prefs.accessibility.wheelchair} onchange={(e) => set((p) => void (p.accessibility.wheelchair = e.currentTarget.checked))} />
			I need wheelchair accessibility <InfoTip text={HELP['accessibility.wheelchair']} label="Wheelchair accessibility" /> {@render tag('router')}
		</label>
		<label class="block space-y-1 text-sm scroll-mt-4" id="ranking.optimizeFor">
			{@render field('ranking.optimizeFor-label', 'Default sort order', 'ranking', undefined, 'ranking.optimizeFor')}
			<select value={prefs.ranking.optimizeFor} onchange={(e) => set((p) => void (p.ranking.optimizeFor = e.currentTarget.value as Prefs['ranking']['optimizeFor']))} class="rounded border border-line bg-surface px-2 py-1">
				<option value="balanced">Balanced</option>
				<option value="fastest">Arrive earliest</option>
				<option value="fewestTransfers">Fewest transfers</option>
				<option value="leastWalking">Least walking</option>
			</select>
		</label>
		<label class="block space-y-1 text-sm scroll-mt-4" id="results.perPage">
			{@render field('results.perPage-label', 'Routes per search', 'router', '“Load more” fetches the same number again, with later departures.', 'results.perPage')}
			<input type="number" min="1" max="20" value={prefs.results.perPage} onchange={(e) => set((p) => void (p.results.perPage = Math.min(20, Math.max(1, Math.round(num(e))))))} class="w-20 rounded border border-line bg-surface px-2 py-1" />
		</label>
	</section>

	<section class="space-y-2 rounded-lg border border-line bg-surface p-4">
		<h2 class="font-medium">Your data</h2>
		<div class="flex flex-wrap gap-2 text-sm">
			<button type="button" class="rounded border border-line px-2 py-1 hover:bg-surface-2" onclick={exportJson}>Export (JSON)</button>
			<label class="cursor-pointer rounded border border-line px-2 py-1 hover:bg-surface-2">
				Import…
				<input type="file" accept="application/json,.json" class="sr-only" onchange={importJson} />
			</label>
			<button
				type="button"
				class="rounded border border-line px-2 py-1 hover:bg-surface-2"
				onclick={() => confirm('Reset this profile to defaults? (Unavailable services are kept.)') &&
					set((p) => Object.assign(p, structuredClone({ ...DEFAULT_PREFS, unavailable: p.unavailable })))}
			>
				Reset profile
			</button>
		</div>
		{#if importOk}<p class="text-xs text-accent">Imported.</p>{/if}
		{#if importIssues.length}
			<div class="rounded-md border border-warn-line bg-warn-bg p-2 text-xs text-warn-fg" role="alert">
				Nothing was imported; the file has problems:
				<ul class="list-disc pl-5">{#each importIssues as i (i)}<li>{i}</li>{/each}</ul>
			</div>
		{/if}
	</section>
</main>
