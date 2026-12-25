import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';

// Firebase Cloud Messaging (HTTP v1) over fetch, for the native app's notifications.
// Dependency-free so it can be tested against a local server. Never logs tokens, keys or the account.

export type FcmResult =
	| 'sent'
	/** The token will never work again: delete it. */
	| 'gone'
	| 'failed'
	/** No answer: it may have arrived. */
	| 'unknown';

type Account = {
	projectId: string;
	email: string;
	key: KeyObject;
	keyId?: string;
	tokenUri: string;
};

/** The service account JSON as downloaded from Firebase, or null if it can't be used. */
export function serviceAccount(raw: string): Account | null {
	try {
		const a = JSON.parse(raw);
		const fields = [a.project_id, a.client_email, a.private_key, a.token_uri];
		if (!fields.every((f) => typeof f === 'string' && f) || !URL.canParse(a.token_uri)) return null;
		const key = createPrivateKey(a.private_key);
		if (key.asymmetricKeyType !== 'rsa') return null;
		return {
			projectId: a.project_id,
			email: a.client_email,
			key,
			keyId: a.private_key_id,
			tokenUri: a.token_uri
		};
	} catch {
		return null; // the error would quote the value
	}
}

/** The signed JWT that is traded for an access token (RS256, valid an hour). */
export function assertion(a: Account, now = Date.now()) {
	const iat = Math.floor(now / 1000);
	const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
	const data = `${part({ alg: 'RS256', typ: 'JWT', kid: a.keyId })}.${part({
		iss: a.email,
		scope: 'https://www.googleapis.com/auth/firebase.messaging',
		aud: a.tokenUri,
		iat,
		exp: iat + 3600
	})}`;
	return `${data}.${createSign('RSA-SHA256').update(data).sign(a.key, 'base64url')}`;
}

/**
 * What a refused send means, from FCM's error body. Only its own error codes delete a token: a bare
 * 404 or 403 (wrong project, API switched off) must not wipe every phone.
 */
export function fcmError(status: number, body: unknown) {
	const e = (body as { error?: { status?: string; details?: { errorCode?: string }[] } })?.error;
	const code = e?.details?.find((d) => d.errorCode)?.errorCode;
	const gone =
		(status === 404 && code === 'UNREGISTERED') ||
		(status === 403 && code === 'SENDER_ID_MISMATCH');
	return { gone, code: code ?? e?.status };
}

const post = (url: string, init: RequestInit) =>
	fetch(url, { ...init, method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000) });

/** A sender for this service account, or null if there is none (`api`: for tests). */
export function fcm(raw: string, api = 'https://fcm.googleapis.com') {
	if (!raw) return null;
	const account = serviceAccount(raw);
	if (!account) {
		console.error('FCM_SERVICE_ACCOUNT is not a usable service account: phone notifications off');
		return null;
	}
	const url = `${api}/v1/projects/${encodeURIComponent(account.projectId)}/messages:send`;
	let cached: { token: string; until: number } | undefined;
	let pending: Promise<string> | undefined;

	async function exchange() {
		const res = await post(account!.tokenUri, {
			body: new URLSearchParams({
				grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
				assertion: assertion(account!)
			})
		});
		if (!res.ok) throw new Error(String(res.status));
		const { access_token, expires_in } = await res.json();
		if (typeof access_token !== 'string') throw new Error('no token');
		// A minute early, so it doesn't run out on the way.
		cached = { token: access_token, until: Date.now() + (Number(expires_in) - 60) * 1000 };
		return access_token;
	}

	/** One exchange at a time: everyone waiting gets its result. */
	function accessToken() {
		if (cached && Date.now() < cached.until) return Promise.resolve(cached.token);
		return (pending ??= exchange().finally(() => (pending = undefined)));
	}

	return {
		/** `data`: what `sealPush` made. Doesn't throw. */
		async send(
			token: string,
			data: string,
			{ ttl, urgency }: { ttl: number; urgency: 'normal' | 'high' }
		): Promise<FcmResult> {
			const body = JSON.stringify({
				message: {
					token,
					data: { c: data },
					android: { priority: urgency === 'high' ? 'HIGH' : 'NORMAL', ttl: `${ttl}s` }
				}
			});
			for (let retried = false; ; retried = true) {
				let auth: string;
				try {
					auth = await accessToken();
				} catch (e) {
					console.error('fcm sign-in failed:', (e as Error)?.message.slice(0, 20));
					return 'failed';
				}
				let res: Response;
				try {
					res = await post(url, {
						headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
						body
					});
				} catch (e) {
					console.error('fcm not delivered:', (e as Error)?.name);
					return 'unknown';
				}
				if (res.ok) {
					await res.body?.cancel();
					return 'sent';
				}
				const { gone, code } = fcmError(res.status, await res.json().catch(() => null));
				if (res.status === 401 && !retried) {
					// Unless someone else has fetched a new one meanwhile.
					if (cached?.token === auth) cached = undefined;
					continue;
				}
				if (gone) return 'gone';
				console.error('fcm not delivered:', res.status, code);
				return 'failed';
			}
		}
	};
}
