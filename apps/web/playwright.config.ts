import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: 'e2e',
	timeout: 30_000,
	use: { baseURL: 'http://localhost:5198', locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' },
	webServer: {
		// Synthetic routes; the real OTP is exercised by the golden-trip suite once the graph exists.
		// E2E_PROD=1 runs against a production build (catches bundling issues dev mode hides).
		command: process.env.E2E_PROD
			? 'pnpm build && pnpm preview --port 5198 --strictPort'
			: 'pnpm dev --port 5198 --strictPort',
		env: { OTP_URL: 'fixture' },
		port: 5198,
		reuseExistingServer: false
	}
});
