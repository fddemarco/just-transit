import { expect, test, type Page } from '@playwright/test';

const PLACES = {
	Obelisco: { label: 'Obelisco', detail: 'CABA', lat: -34.6037, lon: -58.3816, source: 'test' },
	Palermo: { label: 'Plaza Italia', detail: 'Palermo, CABA', lat: -34.5814, lon: -58.4209, source: 'test' }
};

async function setup(page: Page) {
	// Deterministic geocoding; map tiles are irrelevant to these flows.
	await page.route('**/api/geocode?*', (route) => {
		const q = new URL(route.request().url()).searchParams.get('q') ?? '';
		const hit = Object.entries(PLACES).find(([k]) => q.toLowerCase().startsWith(k.toLowerCase().slice(0, 4)));
		return route.fulfill({ json: { results: hit ? [hit[1]] : [] } });
	});
	await page.route('https://tiles.openfreemap.org/**', (route) => route.abort());
	await page.goto('/');
	await page.evaluate(() => localStorage.clear());
	await page.reload();
}

async function searchTrip(page: Page) {
	await page.getByRole('textbox', { name: 'From', exact: true }).fill('Obelisco');
	await page.getByRole('button', { name: /Obelisco/ }).click();
	await page.getByRole('textbox', { name: 'To', exact: true }).fill('Palermo');
	await page.getByRole('button', { name: /Plaza Italia/ }).click();
	await expect(page.getByText('Demo data.')).toBeVisible();
	await expect(page.getByRole('heading', { name: /\d+ options?$/ })).toBeVisible();
}

test('mark a line unavailable from a route, see it everywhere, undo', async ({ page }) => {
	await setup(page);
	await searchTrip(page);
	await expect(page.getByRole('button', { name: 'All available' })).toBeVisible();

	// The first result's detail is open by default; mark its first line as not running today.
	const markBtn = page.getByRole('button', { name: 'Not running today' }).first();
	const pill = markBtn.locator('xpath=..').locator('span').first();
	const line = (await pill.innerText()).replace(/[^\w]/g, '').trim();
	await markBtn.click();

	await expect(page.getByRole('button', { name: /1 service unavailable/ })).toBeVisible();
	await expect(page.getByText(`Line ${line} marked unavailable`)).toBeVisible();
	// Re-searched without it; the "why" panel lists it as a search input.
	await page.getByText('Why these routes?').click();
	await expect(page.getByText('Lines marked unavailable')).toBeVisible();

	// The header panel shows it with its expiry and lets the user extend or remove it.
	await page.getByRole('button', { name: /1 service unavailable/ }).click();
	await expect(page.getByText(/today only · until/)).toBeVisible();
	await page.getByRole('button', { name: 'Keep until removed' }).click();
	await expect(page.getByText('until I remove it', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: "It's running" }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
	await expect(page.getByRole('button', { name: 'All available' })).toBeVisible();
});

test('hard limit hides routes with a reason; one click relaxes it', async ({ page }) => {
	await setup(page);
	await searchTrip(page);
	const before = await page.getByRole('heading', { name: /\d+ options?$/ }).innerText();

	// The trip survives a visit to Preferences (it's in the URL).
	await page.getByRole('link', { name: 'Preferences' }).click();
	const limit = page.locator('#transfers\\.max').locator('xpath=..');
	await limit.getByLabel('Limit', { exact: true }).check();
	await limit.getByRole('spinbutton').fill('0');
	await limit.getByRole('spinbutton').blur();
	await page.goBack();

	await expect(page.getByRole('heading', { name: /\d+ options?$/ })).not.toHaveText(before);
	await page.getByText(/hidden alternatives?/).click();
	await expect(page.getByText(/transfers: your maximum is 0/).first()).toBeVisible();
	await page.getByRole('button', { name: 'Allow up to 1 transfers' }).first().click();
	await expect(page.getByText(/Saved to your preferences/)).toBeVisible();
	await page.getByRole('button', { name: 'Undo' }).click();
	await expect(page.getByText(/transfers: your maximum is 0/).first()).toBeVisible();
});

test('similar options expand and load more appends later departures', async ({ page }) => {
	await setup(page);
	await searchTrip(page);
	await page.getByRole('button', { name: /similar options?/ }).first().click();
	const cards = page.locator('main ul button:has-text("–")');
	const n = await cards.count();
	await page.getByRole('button', { name: /Load more/ }).click();
	await expect.poll(() => cards.count()).toBeGreaterThan(n);
});

test('train legs from the stale timetable are marked approximate', async ({ page }) => {
	await setup(page);
	await searchTrip(page);
	const option = page.getByRole('button', { name: /Mitre/ }).first();
	await expect(option).toContainText(/~\d{2}:\d{2}/);
	await option.click();
	await expect(page.getByText('approximate times').first()).toBeVisible();
});
