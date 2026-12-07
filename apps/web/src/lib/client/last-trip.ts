import { browser } from '$app/env';

/**
 * The map's last URL (with the trip in its query), kept for this tab so "Back to map" from a
 * directly opened or reloaded Preferences page returns to the same trip instead of an empty map.
 */
const KEY = 'jt.lastMapUrl';

export function rememberMapUrl(url: string) {
	if (browser) sessionStorage.setItem(KEY, url);
}

export function lastMapUrl(): string {
	const v = browser ? sessionStorage.getItem(KEY) : null;
	return v?.startsWith('/') && !v.startsWith('//') ? v : '/';
}
