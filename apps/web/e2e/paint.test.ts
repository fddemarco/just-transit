import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
	await page.route('https://tiles.openfreemap.org/**', (r) =>
		r.fulfill({ json: { version: 8, sources: {}, layers: [] } })
	);
	await page.goto('/');
	await page.evaluate(() => localStorage.clear());
	await page.goto('/');
	await expect(page.locator('.maplibregl-canvas')).toBeVisible();
});

/** Drag across the map in a gentle arc, like a finger would. */
async function paintStroke(page: Page) {
	const box = (await page.locator('.maplibregl-canvas').boundingBox())!;
	const x0 = box.x + box.width * 0.35;
	const y0 = box.y + box.height * 0.65;
	const x1 = box.x + box.width * 0.7;
	const y1 = box.y + box.height * 0.35;
	await page.mouse.move(x0, y0);
	await page.mouse.down();
	for (let k = 1; k <= 30; k++) {
		const f = k / 30;
		await page.mouse.move(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f - Math.sin(Math.PI * f) * 30);
	}
	await page.mouse.up();
}

test('paint a route: it is matched, costed and enhanced; it survives a reload', async ({ page }) => {
	await page.getByRole('button', { name: /Paint a route/ }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Drag on the map' })).toBeVisible();
	await paintStroke(page);

	const panel = page.getByRole('region', { name: 'Your painted route' });
	await expect(panel).toBeVisible();
	await expect(panel.getByText(/follows \d+% of your drawing/).first()).toBeVisible();
	const costs = panel.getByTestId('painted-costs');
	await expect(costs).toContainText(/riding/);
	await expect(costs).toContainText(/~\$\d/);
	await expect(panel.getByTestId('painted-stability')).toContainText(/±\d+ min/);
	await expect(panel.getByTestId('painted-safety')).toContainText(/typical/);
	// Painting turns the hotspots layer on, as before; it can still be switched off.
	await expect(page.getByRole('group', { name: 'Map layers' }).getByRole('checkbox', { name: /Street crime hotspots/ })).toBeChecked();
	await expect(page).toHaveURL(/paint=/);

	// At least one enhancement list, each suggestion says what it shares with your route.
	const lists = panel.locator('[data-testid^="enhance-"]');
	await expect(lists.first()).toBeVisible();
	await expect(lists.first()).toContainText('In common:');

	// Compare a suggestion with yours: the Compare tab opens with yours labelled.
	await panel.getByRole('button', { name: 'Compare with yours' }).first().click();
	const table = page.getByRole('region', { name: 'Route comparison' });
	await expect(table.getByRole('button', { name: '✎ Yours', exact: true })).toBeVisible();
	await expect(table.getByRole('rowheader', { name: 'Fare (est.)' })).toBeVisible();

	await page.reload();
	await expect(page.getByRole('tab', { name: '✎ Your route' })).toHaveAttribute('aria-selected', 'true');
	await expect(page.getByRole('region', { name: 'Your painted route' })).toBeVisible();

	// Clearing goes back to a normal trip.
	await page.getByRole('button', { name: 'Clear painted route' }).click();
	await expect(page.getByRole('tab', { name: '✎ Your route' })).toHaveCount(0);
	await expect(page).not.toHaveURL(/paint=/);
});
