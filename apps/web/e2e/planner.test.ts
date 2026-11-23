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
	await page.getByRole('textbox', { name: 'Desde', exact: true }).fill('Obelisco');
	await page.getByRole('button', { name: /Obelisco/ }).click();
	await page.getByRole('textbox', { name: 'Hasta', exact: true }).fill('Palermo');
	await page.getByRole('button', { name: /Plaza Italia/ }).click();
	await expect(page.getByText('Datos de ejemplo.')).toBeVisible();
	await expect(page.getByRole('heading', { name: /\d+ opci/ })).toBeVisible();
}

test('mark a line unavailable from a route, see it everywhere, undo', async ({ page }) => {
	await setup(page);
	await searchTrip(page);
	await expect(page.getByRole('button', { name: 'Todo disponible' })).toBeVisible();

	// The first result's detail is open by default; mark its first line as not running today.
	const markBtn = page.getByRole('button', { name: 'No funciona hoy' }).first();
	const pill = markBtn.locator('xpath=..').locator('span').first();
	const line = (await pill.innerText()).replace(/[^\w]/g, '').trim();
	await markBtn.click();

	await expect(page.getByRole('button', { name: /1 servicio no disponible/ })).toBeVisible();
	await expect(page.getByText(`Línea ${line} marcada como no disponible`)).toBeVisible();
	// Re-searched without it; the "why" panel lists it as a search input.
	await page.getByText('¿Por qué estas rutas?').click();
	await expect(page.getByText('Líneas marcadas como no disponibles')).toBeVisible();

	// The header panel shows it with its expiry and lets the user extend or remove it.
	await page.getByRole('button', { name: /1 servicio no disponible/ }).click();
	await expect(page.getByText(/solo hoy · hasta/)).toBeVisible();
	await page.getByRole('button', { name: 'Mantener siempre' }).click();
	await expect(page.getByText('hasta que lo quite', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Ya funciona' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
	await expect(page.getByRole('button', { name: 'Todo disponible' })).toBeVisible();
});

test('hard limit hides routes with a reason; one click relaxes it', async ({ page }) => {
	await setup(page);
	await searchTrip(page);
	const before = await page.getByRole('heading', { name: /\d+ opci/ }).innerText();

	// The trip survives a visit to Preferencias (it's in the URL).
	await page.getByRole('link', { name: 'Preferencias' }).click();
	const limit = page.locator('#transfers\\.max').locator('xpath=..');
	await limit.getByLabel('Limitar').check();
	await limit.getByRole('spinbutton').fill('0');
	await limit.getByRole('spinbutton').blur();
	await page.goBack();

	await expect(page.getByRole('heading', { name: /\d+ opci/ })).not.toHaveText(before);
	await page.getByText(/alternativas? ocultas?/).click();
	await expect(page.getByText(/transbordos: tu máximo es 0/).first()).toBeVisible();
	await page.getByRole('button', { name: 'Permitir hasta 1 transbordos' }).first().click();
	await expect(page.getByText(/Guardado en tus preferencias/)).toBeVisible();
	await page.getByRole('button', { name: 'Deshacer' }).click();
	await expect(page.getByText(/transbordos: tu máximo es 0/).first()).toBeVisible();
});

test('similar options expand and load more appends later departures', async ({ page }) => {
	await setup(page);
	await searchTrip(page);
	await page.getByRole('button', { name: /opci(ón|ones) similar/ }).first().click();
	const cards = page.locator('main ul button:has-text("–")');
	const n = await cards.count();
	await page.getByRole('button', { name: /Cargar más/ }).click();
	await expect.poll(() => cards.count()).toBeGreaterThan(n);
});
