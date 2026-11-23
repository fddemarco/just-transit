import { json } from '@sveltejs/kit';
import { OtpUnavailableError, lines } from '#lib/server/otp.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	try {
		return json(await lines(), { headers: { 'cache-control': 'public, s-maxage=3600' } });
	} catch (e) {
		const status = e instanceof OtpUnavailableError ? 503 : 502;
		return json({ error: (e as Error).message, lines: [] }, { status });
	}
};
