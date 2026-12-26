import { APP_ID, appleJwt, appleKey } from './apns.ts';

// Sign in with Apple's token endpoints (better-auth only checks the ID token). Apple requires that
// deleting an account revokes its token. Dependency-free; never throws, never logs tokens or codes.

/** Trades and revokes tokens with this key, or null if there is none (`api`: for tests). */
export function appleTokens(raw: string, api = 'https://appleid.apple.com') {
	if (!raw) return null;
	const account = appleKey(raw);
	if (!account) {
		console.error('APPLE_SIGNIN_KEY is not a usable Apple key: Sign in with Apple off');
		return null;
	}
	const post = (path: string, form: Record<string, string>) => {
		const now = Math.floor(Date.now() / 1000);
		const secret = appleJwt(account, {
			iss: account.teamId,
			iat: now,
			exp: now + 300,
			aud: 'https://appleid.apple.com',
			sub: APP_ID
		});
		return fetch(api + path, {
			method: 'POST',
			body: new URLSearchParams({ client_id: APP_ID, client_secret: secret, ...form }),
			redirect: 'error',
			signal: AbortSignal.timeout(5000)
		});
	};
	const failed = (what: string, why: unknown) => console.error(`apple ${what} failed:`, why);

	return {
		/** The refresh token for the app's authorization code, if it's the same Apple account's (`sub`). */
		async exchange(code: string, sub: string) {
			try {
				const res = await post('/auth/token', { grant_type: 'authorization_code', code });
				if (!res.ok) return void failed('token exchange', res.status);
				const { refresh_token, id_token } = await res.json();
				// Straight from Apple over TLS: no need to check the signature.
				const claims = JSON.parse(Buffer.from(id_token.split('.')[1], 'base64url').toString());
				if (claims.sub !== sub) return void failed('token exchange', 'another account');
				if (typeof refresh_token === 'string') return refresh_token;
			} catch (e) {
				failed('token exchange', (e as Error)?.name);
			}
		},
		async revoke(token: string) {
			try {
				const res = await post('/auth/revoke', { token, token_type_hint: 'refresh_token' });
				if (!res.ok) failed('revoke', res.status);
			} catch (e) {
				failed('revoke', (e as Error)?.name);
			}
		}
	};
}
