import { createHmac, createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { connect, type ClientHttp2Session } from 'node:http2';
import type { FcmResult } from './fcm.ts';

// Apple Push Notification service over node:http2, for the iPhone app. Like fcm.ts: dependency-free so it
// can be tested against a local server, and never logs tokens, keys or what's sent.

/** The app's bundle id: the APNs topic and Sign in with Apple's audience. */
export const APP_ID = 'com.muhammadsadeed.p2pchat';

export type AppleKey = { keyId: string; teamId: string; key: KeyObject };

/** `{"keyId","teamId","key"}` with the .p8 file's text, or null if it can't be used. */
export function appleKey(raw: string): AppleKey | null {
	try {
		const { keyId, teamId, key } = JSON.parse(raw);
		if (![keyId, teamId, key].every((f) => typeof f === 'string' && f)) return null;
		const parsed = createPrivateKey(key);
		if (parsed.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return null;
		return { keyId, teamId, key: parsed };
	} catch {
		return null; // the error would quote the value
	}
}

/** An ES256 JWT, as both APNs and Sign in with Apple want it. */
export function appleJwt({ keyId, key }: AppleKey, claims: object) {
	const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
	const data = `${part({ alg: 'ES256', kid: keyId })}.${part(claims)}`;
	const signature = sign('SHA256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' });
	return `${data}.${signature.toString('base64url')}`;
}

const HOSTS = {
	production: 'https://api.push.apple.com',
	sandbox: 'https://api.sandbox.push.apple.com'
};

export type ApnsMessage = {
	/** A development build's token only works on the sandbox host. */
	sandbox: boolean;
	/** `sealPush`'s result. */
	data: string;
	ttl: number;
	urgency: 'normal' | 'high';
} & (
	| { voip: true }
	/** An alert: one with the same `tag` replaces the shown one. `key`: the phone's, hides the tag. */
	| { voip?: false; tag: string; key: string; silent?: boolean }
);

/** Apple sees this id: keyed, or it could be matched against hashes of usernames. */
export const collapseId = (key: string, tag: string) =>
	createHmac('sha256', Buffer.from(key, 'base64url')).update(tag).digest('hex').slice(0, 32);

/** A sender for this key, or null if there is none (`hosts`, `timeout`: for tests). */
export function apns(raw: string, hosts = HOSTS, timeout = 5000) {
	if (!raw) return null;
	const account = appleKey(raw);
	if (!account) {
		console.error('APNS_KEY is not a usable Apple key: iPhone notifications off');
		return null;
	}
	// Apple refuses a token over an hour old, and one renewed too often.
	let cached: { jwt: string; until: number } | undefined;
	function providerToken() {
		const now = Date.now();
		if (!cached || now >= cached.until) {
			const jwt = appleJwt(account!, { iss: account!.teamId, iat: Math.floor(now / 1000) });
			cached = { jwt, until: now + 50 * 60_000 };
		}
		return cached.jwt;
	}

	return {
		/** One connection per host for a batch of sends. Always `close()` it (serverless). */
		open() {
			const sessions = new Map<string, ClientHttp2Session>();
			function sessionTo(host: string) {
				let session = sessions.get(host);
				if (!session || session.closed || session.destroyed) {
					session = connect(host);
					session.on('error', () => {}); // each request hears of it
					sessions.set(host, session);
				}
				return session;
			}

			return {
				/** `token`: hex, checked when it was registered. Doesn't throw. */
				send(token: string, m: ApnsMessage): Promise<FcmResult> {
					const body = JSON.stringify(
						m.voip
							? { c: m.data }
							: {
									aps: {
										alert: { title: 'Burble', body: 'New notification' },
										'mutable-content': 1,
										...(!m.silent && { sound: 'default' })
									},
									c: m.data
								}
					);
					return new Promise((resolve) => {
						const failed = (e: unknown) => {
							console.error('apns not delivered:', (e as Error)?.name);
							resolve('unknown');
						};
						try {
							const req = sessionTo(m.sandbox ? hosts.sandbox : hosts.production).request({
								':method': 'POST',
								':path': `/3/device/${token}`,
								authorization: `bearer ${providerToken()}`,
								'apns-topic': m.voip ? `${APP_ID}.voip` : APP_ID,
								'apns-push-type': m.voip ? 'voip' : 'alert',
								'apns-priority': m.urgency === 'high' ? '10' : '5',
								'apns-expiration': String(Math.floor(Date.now() / 1000) + m.ttl),
								...(!m.voip && { 'apns-collapse-id': collapseId(m.key, m.tag) })
							});
							let status = 0;
							let text = '';
							const timer = setTimeout(() => {
								failed({ name: 'TimeoutError' });
								req.close();
							}, timeout);
							req.on('response', (headers) => (status = Number(headers[':status'])));
							req.setEncoding('utf8');
							req.on('data', (chunk) => (text += chunk));
							req.on('error', () => {});
							req.on('close', () => {
								clearTimeout(timer);
								if (status === 200) return resolve('sent');
								if (!status) return failed({ name: 'NoResponse' });
								let reason: unknown;
								try {
									reason = JSON.parse(text).reason;
								} catch {
									// no body
								}
								if (status === 410 || (status === 400 && reason === 'BadDeviceToken'))
									return resolve('gone');
								if (reason === 'ExpiredProviderToken') cached = undefined;
								console.error('apns not delivered:', status, reason);
								resolve('failed');
							});
							req.end(body);
						} catch (e) {
							failed(e);
						}
					});
				},
				close() {
					for (const session of sessions.values()) session.destroy();
				}
			};
		}
	};
}
