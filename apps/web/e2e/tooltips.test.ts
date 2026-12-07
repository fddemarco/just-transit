import { expect, test } from '@playwright/test';

test('settings explain themselves on hover, focus and tap', async ({ page }) => {
	await page.goto('/preferences');
	const tipBtn = page.getByRole('button', { name: 'About: Maximum walking per transfer' });
	const tip = page.getByRole('tooltip').filter({ hasText: 'between getting off one vehicle' });

	// The explanation is the button's description even while closed (screen readers).
	await expect(tipBtn).toHaveAccessibleDescription(/between getting off one vehicle/);
	await expect(tip).toBeHidden();

	// Mouse hover opens it; leaving closes it.
	await tipBtn.hover();
	await expect(tip).toBeVisible();
	await page.mouse.move(0, 0);
	await expect(tip).toBeHidden();

	// Keyboard focus opens it; Escape closes it.
	await tipBtn.focus();
	await expect(tip).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(tip).toBeHidden();

	// A click (tap) pins it open; tapping elsewhere closes it. Clicking it inside a <label> does not toggle the control.
	const wheelchair = page.getByRole('checkbox', { name: /wheelchair/ });
	const checked = await wheelchair.isChecked();
	await page.getByRole('button', { name: 'About: Wheelchair accessibility' }).click();
	await expect(page.getByRole('tooltip').filter({ hasText: 'wheelchair accessible' })).toBeVisible();
	expect(await wheelchair.isChecked()).toBe(checked);
	await page.getByRole('heading', { name: 'Preferences' }).click();
	await expect(page.getByRole('tooltip').filter({ hasText: 'wheelchair accessible' })).toBeHidden();
});

test('trip form and map layers have explanations', async ({ page }) => {
	await page.route('https://tiles.openfreemap.org/**', (r) => r.fulfill({ json: { version: 8, sources: {}, layers: [] } }));
	await page.goto('/?from=-34.6037,-58.3816,Obelisco&to=-34.5814,-58.4209,Plaza%20Italia');
	await expect(page.getByRole('heading', { name: /\d+ options?$/ })).toBeVisible();
	for (const name of ['When', 'Stops on the way', 'Route painting', 'Sort by', 'Map layers']) {
		await expect(page.getByRole('button', { name: `About: ${name}` })).toBeVisible();
	}
	await page.getByRole('button', { name: 'About: Sort by' }).hover();
	await expect(page.getByRole('tooltip').filter({ hasText: 'How results are ordered' })).toBeInViewport();
});
