import { expect, test } from '@playwright/test';

const TRIP = '/?from=-34.6037,-58.3816,Obelisco&to=-34.5814,-58.4209,Plaza%20Italia';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('on a phone, the handle gives the results or the map more room', async ({ page }) => {
	await page.route('https://tiles.openfreemap.org/**', (r) => r.fulfill({ json: { version: 8, sources: {}, layers: [] } }));
	await page.goto(TRIP);
	await expect(page.getByRole('heading', { name: /\d+ options?$/ })).toBeVisible();

	const map = page.locator('div[aria-label="Map"]').first();
	const handle = page.getByTestId('sheet-handle');
	const height = async () => (await map.boundingBox())!.height;
	const start = await height();
	expect(start).toBeGreaterThan(844 * 0.35);
	expect(start).toBeLessThan(844 * 0.45);

	// Up arrow: more results (smaller map). Wait for the 200 ms resize animation to finish (map at the 16% stop), so
	// the handle has stopped moving before the drag below grabs it; grabbing it mid-animation can miss it.
	await handle.focus();
	await page.keyboard.press('ArrowUp');
	await expect.poll(height).toBeLessThan(844 * 0.16 + 2);

	// Drag down: more map, snapped to the tall stop.
	const box = (await handle.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2, box.y + 500, { steps: 8 });
	await page.mouse.up();
	await expect.poll(height).toBeGreaterThan(844 * 0.65);
});

test('on a wide screen there is no handle', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/');
	await expect(page.getByTestId('sheet-handle')).toBeHidden();
});
