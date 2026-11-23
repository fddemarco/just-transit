import { expect, test } from '@playwright/test';

test('map initializes without worker or runtime errors', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
	// Tiles are external; serve an empty style so the test is offline and deterministic.
	await page.route('https://tiles.openfreemap.org/**', (r) =>
		r.fulfill({ json: { version: 8, sources: {}, layers: [] } })
	);
	await page.goto('/?from=-34.6037,-58.3816,Obelisco&to=-34.5814,-58.4209,Plaza%20Italia');
	await expect(page.locator('.maplibregl-canvas')).toBeVisible();
	await expect(page.getByRole('heading', { name: /\d+ options?$/ })).toBeVisible();
	await page.waitForTimeout(1000);
	expect(errors.filter((e) => !/WebGL|GPU|swiftshader/i.test(e))).toEqual([]);
});
