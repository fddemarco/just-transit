import type { LineOption } from '@just-transit/core';

/** All transit lines known to the router, fetched once on first use. */
class LinesState {
	lines = $state<LineOption[]>([]);
	error = $state<string | null>(null);
	loading = $state(false);
	#started = false;

	ensure() {
		if (this.#started) return;
		this.#started = true;
		this.loading = true;
		fetch('/api/lines')
			.then((r) => r.json())
			.then((r: { lines: LineOption[]; error?: string }) => {
				this.lines = r.lines ?? [];
				this.error = r.error ?? null;
			})
			.catch(() => (this.error = 'No se pudo cargar la lista de líneas'))
			.finally(() => (this.loading = false));
	}
}

export const linesState = new LinesState();
