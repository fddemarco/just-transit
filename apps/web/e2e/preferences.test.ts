import { expect, test } from '@playwright/test';

const TRIP = '/?from=-34.6037,-58.3816,Obelisco&to=-34.5814,-58.4209,Plaza%20Italia';

test.beforeEach(async ({ page }) => {
	await page.route('https://tiles.openfreemap.org/**', (r) =>
		r.fulfill({ json: { version: 8, sources: {}, layers: [] } })
	);
	await page.goto('/');
	await page.evaluate(() => localStorage.clear());
	await page.goto(TRIP);
	await expect(page.getByRole('heading', { name: /\d+ options?$/ })).toBeVisible();
});

test('Preferences opens over the map and closes without losing the map state', async ({ page }) => {
	// Some state that only lives on the page: the Compare tab, and the map itself.
	await page.getByRole('tab', { name: /Compare/ }).click();
	await page.locator('canvas.maplibregl-canvas').evaluate((c) => ((c as HTMLCanvasElement & { kept?: 1 }).kept = 1));

	const prefs = page.getByRole('dialog', { name: 'Preferences' });
	for (const close of ['button', 'browser back', 'escape'] as const) {
		await page.getByRole('link', { name: 'Preferences' }).click();
		await expect(prefs.getByRole('heading', { name: 'Preferences', level: 1 })).toBeVisible();
		await expect(page).toHaveURL(/\/preferences$/);

		if (close === 'button') await prefs.getByRole('button', { name: '← Back to map' }).click();
		else if (close === 'browser back') await page.goBack();
		else await page.keyboard.press('Escape');

		await expect(prefs).toBeHidden();
		await expect(page).toHaveURL(/\/\?from=.*&to=/);
		await expect(page.getByRole('tab', { name: /Compare/ })).toHaveAttribute('aria-selected', 'true');
		expect(await page.locator('canvas.maplibregl-canvas').evaluate((c) => (c as HTMLCanvasElement & { kept?: 1 }).kept)).toBe(1);
	}

	// Settings changed in the panel apply to the results behind it.
	await page.getByRole('tab', { name: 'List' }).click();
	const before = await page.getByRole('heading', { name: /\d+ options?$/ }).innerText();
	await page.getByRole('link', { name: 'Preferences' }).click();
	const limit = prefs.locator('#transfers\\.max').locator('xpath=..');
	await limit.getByLabel('Limit', { exact: true }).check();
	await limit.getByRole('spinbutton').fill('0');
	await limit.getByRole('spinbutton').blur();
	await prefs.getByRole('button', { name: '← Back to map' }).click();
	await expect(page.getByRole('heading', { name: /\d+ options?$/ })).not.toHaveText(before);
});

test('Preferences opened directly links back to the last trip', async ({ page }) => {
	await page.goto('/preferences');
	await expect(page.getByRole('dialog', { name: 'Preferences' })).toHaveCount(0);
	await page.getByRole('link', { name: '← Back to map' }).click();
	await expect(page).toHaveURL(/\/\?from=.*Obelisco.*&to=/);
	await expect(page.getByRole('heading', { name: /\d+ options?$/ })).toBeVisible();
});
