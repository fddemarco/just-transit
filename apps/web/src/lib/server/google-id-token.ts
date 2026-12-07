/**
 * Google ID tokens for calling the IAM-protected OTP gateway on Cloud Run (infra/gcp), from a Vercel Function.
 *
 * No keys or secrets: the Function's Vercel OIDC token (x-vercel-oidc-token header) is exchanged at Google STS through
 * Workload Identity Federation for a short-lived federated access token, which may only mint ID tokens for one
 * service account (roles/iam.serviceAccountOpenIdTokenCreator). The ID token, with the gateway URL as its audience, is
 * what Cloud Run checks against roles/run.invoker. Kept free of SvelteKit imports so it runs under node:test.
 */

export interface GoogleIdentity {
	/** projects/<number>/locations/global/workloadIdentityPools/<pool>/providers/<provider> */
	provider: string;
	serviceAccount: string;
	/** The Cloud Run service URL. */
	audience: string;
}

export interface Deps {
	fetch: typeof fetch;
	/** The Vercel OIDC token of the current request. */
	subjectToken: () => string | undefined;
	now: () => number;
}

/** Fetch a new ID token this long before the cached one expires (Google ID tokens last 1 h). */
const REFRESH_MARGIN_MS = 5 * 60_000;

export class GoogleAuthError extends Error {}

export function createIdTokenSource(id: GoogleIdentity, deps: Deps): () => Promise<string> {
	let cached: { token: string; expiresAt: number } | null = null;
	let pending: Promise<string> | null = null;

	async function mint(): Promise<string> {
		const subjectToken = deps.subjectToken();
		if (!subjectToken) {
			throw new GoogleAuthError(
				'No Vercel OIDC token on this request (enable "Secure backend access with OIDC federation" in the Vercel project).'
			);
		}
		const sts = await deps.fetch('https://sts.googleapis.com/v1/token', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
				audience: `//iam.googleapis.com/${id.provider}`,
				scope: 'https://www.googleapis.com/auth/cloud-platform',
				requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
				subjectToken,
				subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt'
			}),
			signal: AbortSignal.timeout(10_000)
		});
		// Response bodies are left out of the messages: they can echo token details.
		if (!sts.ok) throw new GoogleAuthError(`Google STS refused the Vercel token (${sts.status}).`);
		const { access_token } = (await sts.json()) as { access_token: string };

		const res = await deps.fetch(
			`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(id.serviceAccount)}:generateIdToken`,
			{
				method: 'POST',
				headers: { authorization: `Bearer ${access_token}`, 'content-type': 'application/json' },
				body: JSON.stringify({ audience: id.audience, includeEmail: true }),
				signal: AbortSignal.timeout(10_000)
			}
		);
		if (!res.ok) throw new GoogleAuthError(`Google refused to mint an ID token (${res.status}).`);
		const { token } = (await res.json()) as { token: string };
		cached = { token, expiresAt: expiryOf(token) ?? deps.now() + 30 * 60_000 };
		return token;
	}

	return async () => {
		if (cached && cached.expiresAt - REFRESH_MARGIN_MS > deps.now()) return cached.token;
		// Concurrent requests share one exchange.
		pending ??= mint().finally(() => (pending = null));
		return pending;
	};
}

/** The `exp` claim of a JWT, in ms. */
function expiryOf(jwt: string): number | undefined {
	try {
		const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')) as { exp?: number };
		return typeof payload.exp === 'number' ? payload.exp * 1000 : undefined;
	} catch {
		return undefined;
	}
}
