import { inServiceArea } from '#lib/area.ts';

export type LocateResult = { ok: true; lat: number; lon: number } | { ok: false; message: string };

/**
 * Asks the browser for the device's position and explains every way that can fail. The bare
 * `navigator.geolocation?.getCurrentPosition(onSuccess)` it replaces did nothing visible on a denied permission, a
 * missing fix, an insecure (http) page or a browser without the API, and without a timeout it could wait forever.
 */
export function locate(timeoutMs = 15_000): Promise<LocateResult> {
	if (!window.isSecureContext) {
		return Promise.resolve({
			ok: false,
			message: 'Your browser only shares your location with secure (https) pages. Open the app over https.'
		});
	}
	if (!('geolocation' in navigator)) {
		return Promise.resolve({ ok: false, message: "This browser can't share your location. Type an address instead." });
	}
	return new Promise((resolve) => {
		navigator.geolocation.getCurrentPosition(
			({ coords: { latitude: lat, longitude: lon } }) =>
				resolve(
					inServiceArea(lat, lon)
						? { ok: true, lat, lon }
						: {
								ok: false,
								message:
									"You seem to be outside the area the planner covers (the City of Buenos Aires and its edge). Type an address instead."
							}
				),
			(err) =>
				resolve({
					ok: false,
					message:
						err.code === err.PERMISSION_DENIED
							? 'Location access is blocked. Allow it for this site in your browser settings (the icon next to the address bar), then try again.'
							: err.code === err.TIMEOUT
								? "Finding your location took too long. Try again, or type an address."
								: "Your device couldn't determine its location. Check that location services are on, or type an address."
				}),
			{ enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 }
		);
	});
}
