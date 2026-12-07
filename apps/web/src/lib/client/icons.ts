/**
 * The app's icon set: drawn on a 24 px grid with a 2 px round stroke in currentColor, so they look the same on every
 * device (emoji differ per platform and can't take the text color). Static markup only; rendered by Icon.svelte.
 */
export const ICONS = {
	walk: '<circle cx="13" cy="4.2" r="2"/><path d="M9.5 21l2.4-6 3.1 3v3M11.9 15l1-6.2-4 2V14M12.9 8.8l2.4 3.2H18"/>',
	bus: '<rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14M8 21v-3M16 21v-3M9 6.5h6"/><circle cx="8.5" cy="14.5" r=".9" fill="currentColor"/><circle cx="15.5" cy="14.5" r=".9" fill="currentColor"/>',
	subway: '<circle cx="12" cy="12" r="9"/><path d="M15 8.9c-.6-.9-1.7-1.4-3-1.4-1.8 0-3 .9-3 2.2 0 3 6 1.6 6 4.6 0 1.4-1.3 2.2-3.1 2.2-1.4 0-2.6-.5-3.2-1.5"/>',
	train: '<path d="M8 3h8a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z"/><path d="M5 10h14M8 21l2-3M16 21l-2-3M12 3v7"/><circle cx="8.6" cy="14.2" r=".9" fill="currentColor"/><circle cx="15.4" cy="14.2" r=".9" fill="currentColor"/>',
	tram: '<path d="M9 2.5h6M12 2.5V5"/><rect x="6" y="5" width="12" height="13" rx="2.5"/><path d="M6 11h12M9 21l1.5-3M15 21l-1.5-3"/>',
	bike: '<circle cx="5.5" cy="16" r="3.5"/><circle cx="18.5" cy="16" r="3.5"/><path d="M5.5 16L9 9h6.5l3 7M9 9l3.2 7H5.5M13.5 5.5H16l-.5 3.5"/>',
	car: '<path d="M4 16.5v-4.2L6.3 7h11.4l2.3 5.3v4.2z"/><path d="M4 12.3h16"/><path d="M6.5 16.5v2M17.5 16.5v2"/>',
	scooter: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/><path d="M8 18h8M16 18L13 5h3"/>',
	vehicle: '<rect x="5" y="4" width="14" height="13" rx="3"/><path d="M5 11h14M8 20v-3M16 20v-3"/>',
	pin: '<path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
	stops: '<circle cx="12" cy="12" r="4.5" fill="currentColor"/>',
	alternatives: '<path d="M3 9c3-2.5 6 2.5 9 0s6-2.5 9 0M3 15c3-2.5 6 2.5 9 0s6-2.5 9 0" opacity=".6"/>',
	pencil: '<path d="M4 20l1.2-4.2L16 5l3 3L8.2 18.8z"/><path d="M14 7l3 3"/>',
	warning: '<path d="M12 3.5L2.5 20h19z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.2" r=".9" fill="currentColor"/>',
	assisted: '<path d="M4 20V4l16 16z"/><path d="M8 16v-4.3l4.3 4.3z"/>',
	free: '<path d="M3 12c2-3.5 4-3.5 6 0s4 3.5 6 0 4-3.5 6 0"/>'
} as const;

export type IconName = keyof typeof ICONS;
