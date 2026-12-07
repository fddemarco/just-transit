import { expect, test } from '@playwright/test';

test('header shows service status; the panel splits the last search time', async ({ page }) => {
	await page.route('**/api/geocode?*', (route) => {
		const q = new URL(route.request().url()).searchParams.get('q') ?? '';
		const hit = q.startsWith('Obel')
			? { label: 'Obelisco', detail: 'CABA', lat: -34.6037, lon: -58.3816, source: 'test' }
			: { label: 'Plaza Italia', detail: 'Palermo, CABA', lat: -34.5814, lon: -58.4209, source: 'test' };
		return route.fulfill({ json: { results: [hit] } });
	});
	await page.route('https://tiles.openfreemap.org/**', (route) => route.abort());
	await page.goto('/');

	// OTP_URL=fixture in the e2e server: up, serving demo data.
	const status = page.getByRole('button', { name: 'Demo data' });
	await expect(status).toBeVisible();

	await page.getByRole('textbox', { name: 'From', exact: true }).fill('Obelisco');
	await page.getByRole('button', { name: /Obelisco/ }).click();
	await page.getByRole('textbox', { name: 'To', exact: true }).fill('Palermo');
	await page.getByRole('button', { name: /Plaza Italia/ }).click();
	await expect(page.getByRole('heading', { name: /\d+ options?$/ })).toBeVisible();
	// Always-visible query timer next to the results.
	await expect(page.getByTestId('query-timer')).toContainText(/Searched in \d+(\.\d)? m?s/);

	await status.click();
	const dialog = page.getByRole('dialog', { name: 'Service status' });
	await expect(dialog.getByTestId('otp-status')).toContainText('Demo data');
	await expect(dialog.getByTestId('last-search')).toContainText(/total:\s+routing engine .+\s+web app \d+ ms, network \d+ ms/);
});
