<script lang="ts" module>
	let nextId = 0;
	/** Only one tip open at a time: opening one closes the previous. */
	let closeOpen: (() => void) | null = null;
</script>

<script lang="ts">
	import { tick } from 'svelte';

	/**
	 * A small (i) button that explains a setting. Opens on mouse hover, on keyboard focus and on
	 * tap/click (for touch screens); closes on Escape, on leaving it, or on a tap elsewhere.
	 * The text is also the button's accessible description, so screen readers announce it without
	 * opening anything. The bubble is moved to <body> so scroll containers and map panels never clip it.
	 */
	let { text, label }: { text: string; label: string } = $props();

	const id = `infotip-${++nextId}`;
	let open = $state(false);
	/** Opened by a click/tap: stays until dismissed rather than closing when the pointer leaves. */
	let pinned = $state(false);
	let btn: HTMLButtonElement;
	let tip: HTMLDivElement;
	let pos = $state({ top: 0, left: 0, above: false });
	let leaveTimer: ReturnType<typeof setTimeout> | undefined;

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	async function place() {
		if (!open) return;
		await tick();
		const r = btn.getBoundingClientRect();
		const w = tip.offsetWidth;
		const h = tip.offsetHeight;
		const margin = 8;
		const above = r.bottom + 6 + h > window.innerHeight - margin && r.top - 6 - h >= margin;
		pos = {
			top: above ? r.top - 6 - h : r.bottom + 6,
			left: Math.min(Math.max(margin, r.left + r.width / 2 - w / 2), window.innerWidth - w - margin),
			above
		};
	}

	function show(pin = false) {
		clearTimeout(leaveTimer);
		if (closeOpen && closeOpen !== hide) closeOpen();
		closeOpen = hide;
		pinned = pinned || pin;
		open = true;
		place();
	}

	function hide() {
		clearTimeout(leaveTimer);
		open = false;
		pinned = false;
		if (closeOpen === hide) closeOpen = null;
	}

	// Leaving the button for the bubble keeps it open, so its text can be selected (WCAG 1.4.13).
	function leave() {
		if (pinned) return;
		leaveTimer = setTimeout(hide, 150);
	}

	function onclick(e: MouseEvent) {
		// Inside a <label>, a click would otherwise also toggle the labelled control.
		e.preventDefault();
		e.stopPropagation();
		if (open && pinned) hide();
		else show(true);
	}

	$effect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => e.key === 'Escape' && hide();
		const onDown = (e: PointerEvent) => {
			const t = e.target as Node;
			if (!btn.contains(t) && !tip.contains(t)) hide();
		};
		const onMove = () => place();
		document.addEventListener('keydown', onKey);
		document.addEventListener('pointerdown', onDown, true);
		window.addEventListener('scroll', onMove, true);
		window.addEventListener('resize', onMove);
		return () => {
			document.removeEventListener('keydown', onKey);
			document.removeEventListener('pointerdown', onDown, true);
			window.removeEventListener('scroll', onMove, true);
			window.removeEventListener('resize', onMove);
		};
	});

	$effect(() => () => {
		clearTimeout(leaveTimer);
		if (closeOpen === hide) closeOpen = null;
	});
</script>

<button
	bind:this={btn}
	type="button"
	class="inline-flex size-4 shrink-0 cursor-help items-center justify-center rounded-full border border-line align-middle text-[10px] leading-none font-semibold text-muted hover:border-accent hover:text-accent aria-expanded:border-accent aria-expanded:text-accent"
	aria-label={`About: ${label}`}
	aria-describedby={id}
	aria-expanded={open}
	data-infotip
	onpointerenter={(e) => e.pointerType === 'mouse' && show()}
	onpointerleave={(e) => e.pointerType === 'mouse' && leave()}
	onfocus={() => show()}
	onblur={() => !pinned && hide()}
	{onclick}
>i</button>

<div
	use:portal
	bind:this={tip}
	{id}
	role="tooltip"
	hidden={!open}
	class="fixed z-[100] max-w-72 rounded-md border border-line bg-fg px-2.5 py-1.5 text-xs leading-snug font-normal text-bg shadow-lg"
	style:top="{pos.top}px"
	style:left="{pos.left}px"
	onpointerenter={() => clearTimeout(leaveTimer)}
	onpointerleave={(e) => e.pointerType === 'mouse' && leave()}
>
	{text}
</div>
