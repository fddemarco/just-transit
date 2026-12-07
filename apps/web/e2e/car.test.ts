import { expect, test } from '@playwright/test';

const PLACES = {
	Obelisco: { label: 'Obelisco', detail: 'CABA', lat: -34.6037, lon: -58.3816, source: 'test' },
	Palermo: { label: 'Plaza Italia', detail: 'Palermo, CABA', lat: -34.5814, lon: -58.4209, source: 'test' }
};

test('choose a car in preferences and get a car trip next to transit, with its own map layer', async ({ page }) => {
	await page.route('**/api/geocode?*', (route) => {
		const q = new URL(route.request().url()).searchParams.get('q') ?? '';
		const hit = Object.entries(PLACES).find(([k]) => q.toLowerCase().startsWith(k.toLowerCase().slice(0, 4)));
		return route.fulfill({ json: { results: hit ? [hit[1]] : [] } });
	});
	// Tiles are external; an empty style keeps the map (and its Layers panel) working offline.
	await page.route('https://tiles.openfreemap.org/**', (r) => r.fulfill({ json: { version: 8, sources: {}, layers: [] } }));
	await page.goto('/preferences');
	await page.evaluate(() => localStorage.clear());
	await page.reload();

	await page.getByRole('radio', { name: 'I drive' }).check();
	await expect(page.getByText(/Car reluctance: ×2/)).toBeVisible();

	await page.goto('/');
	await page.getByRole('textbox', { name: 'From', exact: true }).fill('Obelisco');
	await page.getByRole('button', { name: /Obelisco/ }).click();
	await page.getByRole('textbox', { name: 'To', exact: true }).fill('Palermo');
	await page.getByRole('button', { name: /Plaza Italia/ }).click();
	await expect(page.getByText('Demo data.')).toBeVisible();

	await expect(page.getByText('By car', { exact: true }).first()).toBeVisible();
	await expect(page.getByText(/WALK|Bus|Subway|›/).first()).toBeVisible();
	await page.getByText('Why these routes?').click();
	await expect(page.getByText('Own car: drive the whole way')).toBeVisible();

	// Select the car trip: the Layers panel lists a Car layer.
	await page.getByText('By car', { exact: true }).first().click();
	await expect(page.getByRole('group', { name: 'Map layers' }).getByRole('checkbox', { name: 'Car' })).toBeVisible();
});
