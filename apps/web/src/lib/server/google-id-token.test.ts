import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIdTokenSource, GoogleAuthError, type Deps } from './google-id-token.ts';

const id = {
	provider: 'projects/123/locations/global/workloadIdentityPools/vercel/providers/vercel',
	serviceAccount: 'vercel-web@p.iam.gserviceaccount.com',
	audience: 'https://otp-gateway-abc-ue.a.run.app'
};

function jwt(expSeconds: number): string {
	const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
	return `${part({ alg: 'RS256' })}.${part({ exp: expSeconds })}.sig`;
}

function fakeGoogle(now: { t: number }) {
	const calls: Array<{ url: string; body: Record<string, unknown>; auth: string | null }> = [];
	const fetch = (async (url: string, init: RequestInit) => {
		const headers = new Headers(init.headers);
		calls.push({ url, body: JSON.parse(String(init.body)), auth: headers.get('authorization') });
		if (url.startsWith('https://sts.googleapis.com/')) return Response.json({ access_token: 'federated' });
		return Response.json({ token: jwt(Math.floor(now.t / 1000) + 3600) });
	}) as typeof globalThis.fetch;
	return { fetch, calls };
}

test('exchanges the Vercel token, then mints an ID token for the gateway', async () => {
	const now = { t: 1_000_000_000_000 };
	const google = fakeGoogle(now);
	const source = createIdTokenSource(id, { fetch: google.fetch, subjectToken: () => 'vercel-oidc', now: () => now.t });

	const token = await source();

	assert.equal(token.split('.').length, 3);
	assert.equal(google.calls.length, 2);
	assert.deepEqual(
		{ audience: google.calls[0].body.audience, subjectToken: google.calls[0].body.subjectToken },
		{ audience: `//iam.googleapis.com/${id.provider}`, subjectToken: 'vercel-oidc' }
	);
	assert.match(google.calls[1].url, /serviceAccounts\/vercel-web%40p\.iam\.gserviceaccount\.com:generateIdToken$/);
	assert.equal(google.calls[1].auth, 'Bearer federated');
	assert.equal(google.calls[1].body.audience, id.audience);
});

test('reuses the ID token until 5 minutes before it expires, sharing one exchange between concurrent calls', async () => {
	const now = { t: 1_000_000_000_000 };
	const google = fakeGoogle(now);
	const source = createIdTokenSource(id, { fetch: google.fetch, subjectToken: () => 'vercel-oidc', now: () => now.t });

	await Promise.all([source(), source(), source()]);
	assert.equal(google.calls.length, 2);

	now.t += 54 * 60_000;
	await source();
	assert.equal(google.calls.length, 2);

	now.t += 2 * 60_000; // 4 minutes left
	await source();
	assert.equal(google.calls.length, 4);
});

test('fails clearly without a Vercel token or when Google refuses', async () => {
	const deps: Deps = { fetch: fakeGoogle({ t: 0 }).fetch, subjectToken: () => undefined, now: () => 0 };
	await assert.rejects(createIdTokenSource(id, deps)(), GoogleAuthError);

	const refusing = (async () => new Response('denied', { status: 403 })) as typeof fetch;
	await assert.rejects(
		createIdTokenSource(id, { fetch: refusing, subjectToken: () => 'x', now: () => 0 })(),
		/Google STS refused the Vercel token \(403\)/
	);
});
