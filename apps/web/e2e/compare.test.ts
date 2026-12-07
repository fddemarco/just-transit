import { expect, test } from '@playwright/test';

const TRIP = '/?from=-34.6037,-58.3816,Obelisco&to=-34.5814,-58.4209,Plaza%20Italia';

test.beforeEach(async ({ page }) => {
	// Tiles are external; an empty style keeps the map offline and deterministic.
	await page.route('https://tiles.openfreemap.org/**', (r) =>
		r.fulfill({ json: { version: 8, sources: {}, layers: [] } })
	);
	await page.goto('/');
	await page.evaluate(() => localStorage.clear());
	await page.goto(TRIP);
	await expect(page.getByRole('heading', { name: /\d+ options?$/ })).toBeVisible();
});

test('compare the top routes side by side, add and remove one', async ({ page }) => {
	const tab = page.getByRole('tab', { name: /Compare/ });
	await expect(tab).toHaveText('Compare (3)');
	await tab.click();
	const table = page.getByRole('region', { name: 'Route comparison' });
	await expect(table.getByRole('rowheader', { name: 'Total time' })).toBeVisible();
	await expect(table.getByRole('columnheader')).toHaveCount(4);

	await table.getByRole('button', { name: 'Remove route #3 from comparison' }).click();
	await expect(tab).toHaveText('Compare (2)');

	// Back in the list, tick the 4th option: it joins the comparison.
	await page.getByRole('tab', { name: 'List' }).click();
	await page.getByRole('checkbox', { name: 'Compare' }).nth(3).check();
	await expect(tab).toHaveText('Compare (3)');
	await tab.click();
	await expect(table.getByRole('button', { name: 'Remove route #4 from comparison' })).toBeVisible();

	// Picking a column selects that route (its detail opens below).
	await table.getByRole('button', { name: '#2', exact: true }).click();
	await expect(table.getByRole('button', { name: '#2', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('compared routes get their own colors, total times, and per-leg times on hover', async ({ page }) => {
	await page.getByRole('tab', { name: /Compare/ }).click();
	const table = page.getByRole('region', { name: 'Route comparison' });
	const rows = table.getByTestId('timeline-row');
	await expect(rows).toHaveCount(3);
	// Matplotlib's tab10 order, by rank: #1 blue, #2 orange, #3 green.
	const bar = (r: number) => rows.nth(r).getByTestId('timeline-leg').first();
	await expect(bar(0)).toHaveCSS('background-color', 'rgb(31, 119, 180)');
	await expect(bar(1)).toHaveCSS('background-color', 'rgb(255, 127, 14)');
	await expect(bar(2)).toHaveCSS('background-color', 'rgb(44, 160, 44)');
	await expect(rows.nth(0)).toContainText(/\d+ min$/);

	// Hovering a leg in the timeline shows its mode, line and time, here and on the map.
	await rows.nth(0).getByTestId('timeline-leg').nth(1).hover();
	await expect(table.getByRole('tooltip')).toContainText(/Bus 152 · \d+ min/);
	await expect(page.getByTestId('leg-popup')).toContainText(/#1 · .*Bus 152/);
	await expect(page.getByTestId('leg-popup')).toContainText(/\d+ min of \d+ min/);

	// Same from the legs list in the table.
	await table.getByRole('list', { name: 'Legs of route #3' }).getByTestId('compare-leg').first().hover();
	await expect(page.getByTestId('leg-popup')).toContainText(/#3 · .*Walk/);
});

test('map layers can be toggled and the choice is remembered', async ({ page }) => {
	const layers = page.getByRole('group', { name: 'Map layers' });
	await expect(layers.getByRole('checkbox', { name: /Walking/ })).toBeChecked();
	await expect(layers.getByRole('checkbox', { name: /Other routes/ })).toBeChecked();
	await layers.getByRole('checkbox', { name: /Walking/ }).uncheck();
	await expect(page.getByRole('button', { name: /Layers/ })).toContainText('1 hidden');
	await page.reload();
	await expect(page.getByRole('group', { name: 'Map layers' }).getByRole('checkbox', { name: /Walking/ })).not.toBeChecked();
});

test('crime hotspots are their own layer: off by default, on with a click, no painting needed', async ({ page }) => {
	const layers = page.getByRole('group', { name: 'Map layers' });
	const hotspots = layers.getByRole('checkbox', { name: /Street crime hotspots/ });
	await expect(hotspots).not.toBeChecked();
	// Off by default doesn't count as something the user hid.
	await expect(page.getByRole('button', { name: /Layers/ })).not.toContainText('hidden');
	const grid = page.waitForResponse((r) => r.url().endsWith('/api/safety-grid') && r.ok());
	await hotspots.check();
	await grid;
	await page.reload();
	await expect(page.getByRole('group', { name: 'Map layers' }).getByRole('checkbox', { name: /Street crime hotspots/ })).toBeChecked();
});
