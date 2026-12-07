import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
	await page.route('https://tiles.openfreemap.org/**', (r) => r.fulfill({ json: { version: 8, sources: {}, layers: [] } }));
});

test('search a line and show it on the map as a layer with its directions', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto('/');
	const panel = page.getByTestId('lines-panel');
	await panel.getByRole('button', { name: /Lines on the map/ }).click();
	await panel.getByRole('textbox', { name: 'Search a line to show on the map' }).fill('152');
	await panel.getByRole('button', { name: /152/ }).click();
	await expect(panel.getByTestId('line-layer')).toHaveCount(1);
	await panel.getByRole('button', { name: /Olivos – La Boca/ }).click();
	// Both directions on, the short service off.
	const patterns = panel.getByTestId('line-layer').getByRole('checkbox');
	await expect(patterns).toHaveCount(4);
	await expect(patterns.nth(1)).toBeChecked();
	await expect(patterns.nth(2)).not.toBeChecked();
	// Kept for the next visit.
	await page.reload();
	await expect(page.getByTestId('line-layer')).toHaveCount(1);
	expect(errors).toEqual([]);
});

test('build a route by hand and get its times', async ({ page }) => {
	await page.goto('/?from=-34.6037,-58.3816,Obelisco&to=-34.5814,-58.4209,Plaza%20Italia');
	const b = page.getByTestId('route-builder');
	await b.getByRole('button', { name: /Build your own route/ }).click();
	await b.getByRole('textbox', { name: 'Add a ride on this line' }).fill('D');
	await b.getByRole('button', { name: /^D Subway/ }).click();
	const leg = b.getByTestId('builder-leg');
	await expect(leg).toHaveCount(1);
	// Direction and boarding stop are picked near the origin, the stop to get off near the destination.
	await expect(leg.getByRole('combobox', { name: 'Boarding stop of ride 1' })).not.toHaveValue('-1');
	await expect(leg.getByRole('combobox', { name: 'Stop to get off ride 1' })).not.toHaveValue('-1');
	await expect(b.getByTestId('builder-result')).toContainText('→');
	await expect(b.getByTestId('builder-result')).toContainText('Later:');

	// A second ride, from the lines near where the first one ends.
	await b.getByTestId('nearby-lines').getByRole('button').first().click();
	await expect(b.getByTestId('builder-leg')).toHaveCount(2);
	await expect(b.getByTestId('builder-walk')).toBeVisible();

	await b.getByRole('button', { name: 'Remove ride 2' }).click();
	await b.getByRole('button', { name: /Save these lines as preferred/ }).click();
	await expect(b.getByRole('button', { name: /Saved as preferred/ })).toBeDisabled();
});
