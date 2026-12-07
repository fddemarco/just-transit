// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** Set for /api/* requests by hooks.server.ts. */
			timing?: import('#lib/server/telemetry.ts').RequestTiming;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
