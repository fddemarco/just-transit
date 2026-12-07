import { expect, test, type Page } from '@playwright/test';

const OBELISCO = { latitude: -34.6037, longitude: -58.3816 };

async function open(page: Page) {
	await page.route('**/api/geocode?*', (route) => route.fulfill({ json: { results: [] } }));
	await page.route('https://tiles.openfreemap.org/**', (route) => route.abort());
	await page.goto('/');
}

const fromBox = (page: Page) => page.getByRole('textbox', { name: 'From', exact: true });
const myLocation = (page: Page) => page.getByRole('button', { name: 'Use my location' });

test('my location fills the origin and keeps it in the URL', async ({ page, context }) => {
	await context.grantPermissions(['geolocation']);
	await context.setGeolocation(OBELISCO);
	await open(page);
	await myLocation(page).click();
	await expect(fromBox(page)).toHaveValue('My location');
	await expect(page).toHaveURL(/from=-34\.603700%2C-58\.381600%2CMy\+location/);
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a blocked permission explains how to allow it', async ({ page }) => {
	// No grantPermissions: headless Chromium denies geolocation.
	await open(page);
	await myLocation(page).click();
	await expect(page.getByRole('alert')).toContainText('Location access is blocked');
	await expect(fromBox(page)).toHaveValue('');
	// Typing an address instead clears the hint.
	await fromBox(page).fill('Av');
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a position outside the covered area is not used', async ({ page, context }) => {
	await context.grantPermissions(['geolocation']);
	await context.setGeolocation({ latitude: -32.9468, longitude: -60.6393 }); // Rosario
	await open(page);
	await myLocation(page).click();
	await expect(page.getByRole('alert')).toContainText('outside the area the planner covers');
	await expect(fromBox(page)).toHaveValue('');
});

test('a device without a fix shows progress, then gives up with a reason', async ({ page }) => {
	await page.addInitScript(() => {
		const geo = {
			getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) =>
				setTimeout(
					() => fail({ code: 2, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: '' } as GeolocationPositionError),
					500
				)
		};
		Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
	});
	await open(page);
	await myLocation(page).click();
	await expect(page.getByRole('status').filter({ hasText: 'Finding your location' })).toBeVisible();
	await expect(myLocation(page)).toBeDisabled();
	await expect(page.getByRole('alert')).toContainText('location services are on');
	await expect(myLocation(page)).toBeEnabled();
});
