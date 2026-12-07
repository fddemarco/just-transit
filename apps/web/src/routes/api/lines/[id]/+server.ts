import { json } from '@sveltejs/kit';
import { OtpUnavailableError } from '#lib/server/otp.ts';
import { lineDetail } from '#lib/server/lines.ts';
import type { RequestHandler } from './$types';

/** One line with its directions, branches, shapes and stops: for the line layers and the route builder. */
export const GET: RequestHandler = async ({ params }) => {
	if (!/^[\w.-]+:[\w .:-]+$/.test(params.id) || params.id.length > 120) {
		return json({ error: 'Invalid line id' }, { status: 400 });
	}
	try {
		const { detail } = await lineDetail(params.id);
		if (!detail) return json({ error: 'Line not found' }, { status: 404 });
		return json(detail, { headers: { 'cache-control': 'public, s-maxage=3600' } });
	} catch (e) {
		const status = e instanceof OtpUnavailableError ? 503 : 502;
		return json({ error: (e as Error).message }, { status });
	}
};
