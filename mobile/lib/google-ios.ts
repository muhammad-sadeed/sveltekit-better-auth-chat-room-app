import { CryptoDigestAlgorithm, digest, getRandomBytes } from 'expo-crypto';
import { openAuthSessionAsync } from 'expo-web-browser';
import { GOOGLE_IOS_CLIENT_ID } from './config.ts';

const base64url = (bytes: Uint8Array) =>
	btoa(String.fromCharCode(...bytes))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');

/**
 * Google's sign-in page in the iPhone's browser sheet (OAuth with PKCE) → an ID token for
 * `signInWithGoogle`. null: cancelled. Only if `GOOGLE_IOS_CLIENT_ID` is set.
 */
export async function googleIdTokenIos(): Promise<string | null> {
	// Google's rule for apps: the client id backwards is the address it returns to. The sheet catches it.
	const redirect = `${GOOGLE_IOS_CLIENT_ID.split('.').reverse().join('.')}:/oauth2redirect`;
	const verifier = base64url(getRandomBytes(32));
	const state = base64url(getRandomBytes(16));
	const hash = await digest(CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(verifier));
	const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
		client_id: GOOGLE_IOS_CLIENT_ID,
		redirect_uri: redirect,
		response_type: 'code',
		scope: 'openid email profile',
		code_challenge: base64url(new Uint8Array(hash)),
		code_challenge_method: 'S256',
		state,
		prompt: 'select_account'
	})}`;
	const result = await openAuthSessionAsync(url, redirect);
	if (result.type !== 'success') return null;
	const back = new URLSearchParams(result.url.split('?')[1]?.split('#')[0]);
	if (back.get('error') === 'access_denied') return null;
	const code = back.get('code');
	if (!code || back.get('state') !== state) throw new Error("Google sign-in didn't work");
	const res = await fetch('https://oauth2.googleapis.com/token', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			client_id: GOOGLE_IOS_CLIENT_ID,
			code,
			code_verifier: verifier,
			grant_type: 'authorization_code',
			redirect_uri: redirect
		}).toString()
	});
	const { id_token } = await res.json().catch(() => ({}));
	if (!res.ok || typeof id_token !== 'string') throw new Error("Google sign-in didn't work");
	return id_token;
}
