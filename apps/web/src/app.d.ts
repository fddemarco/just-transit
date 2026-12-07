// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		interface PageState {
			/** Preferences open as a panel over the map (shallow route to /preferences). */
			preferences?: boolean;
		}
		// interface Platform {}
	}
}

export {};
