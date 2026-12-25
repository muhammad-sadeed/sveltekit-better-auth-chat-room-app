import { afterAll, expect, spyOn, test } from 'bun:test';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { assertion, fcm, fcmError, serviceAccount } from './fcm.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

// A fake Google: the token endpoint and FCM, answering by the message's token.
let exchanges = 0;
let expiresIn = 3600;
const sent: { auth: string; path: string; body: unknown }[] = [];
const fail = (status: number, errorCode?: string) =>
	Response.json(
		{
			error: {
				status: 'X',
				details: errorCode ? [{ '@type': 'type.googleapis.com/…FcmError', errorCode }] : []
			}
		},
		{ status }
	);
const server = Bun.serve({
	port: 0,
	async fetch(req) {
		const path = new URL(req.url).pathname;
		if (path === '/token') {
			const form = new URLSearchParams(await req.text());
			expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
			expect(form.get('assertion')!.split('.')).toHaveLength(3);
			await Bun.sleep(20);
			return Response.json({ access_token: `at${++exchanges}`, expires_in: expiresIn });
		}
		const body = await req.json();
		const auth = req.headers.get('authorization')!;
		sent.push({ auth, path, body });
		const to = body.message.token;
		if (to === 'gone') return fail(404, 'UNREGISTERED');
		if (to === 'other') return fail(403, 'SENDER_ID_MISMATCH');
		if (to === 'no-project') return fail(404);
		if (to === 'down') return fail(503, 'UNAVAILABLE');
		if (to === 'revoked' && auth === 'Bearer at1') return fail(401);
		if (to === 'denied') return fail(401);
		if (to === 'moved') return Response.redirect('http://127.0.0.1:1/', 307);
		return Response.json({ name: 'projects/p/messages/1' });
	}
});
afterAll(() => server.stop(true));

const base = `http://127.0.0.1:${server.port}`;
const raw = JSON.stringify({
	project_id: 'p',
	client_email: 'push@p.iam.gserviceaccount.com',
	private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
	private_key_id: 'kid1',
	token_uri: `${base}/token`
});
const how = { ttl: 45, urgency: 'high' } as const;

test('the JWT: claims for FCM only, one hour, signed with the account’s key', () => {
	const jwt = assertion(serviceAccount(raw)!, 1_000_000_000_500);
	const [head, claims, signature] = jwt.split('.');
	const read = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString());
	expect(read(head)).toEqual({ alg: 'RS256', typ: 'JWT', kid: 'kid1' });
	expect(read(claims)).toEqual({
		iss: 'push@p.iam.gserviceaccount.com',
		scope: 'https://www.googleapis.com/auth/firebase.messaging',
		aud: `${base}/token`,
		iat: 1_000_000_000,
		exp: 1_000_003_600
	});
	const ok = createVerify('RSA-SHA256').update(`${head}.${claims}`);
	expect(ok.verify(publicKey, signature, 'base64url')).toBe(true);
});

test('no or a broken account: not set up, said once, without quoting it', () => {
	const log = spyOn(console, 'error').mockImplementation(() => {});
	expect(fcm('')).toBeNull();
	expect(log).not.toHaveBeenCalled();
	for (const bad of ['{SECRET', 'null', '{}', raw.replace('PRIVATE KEY', 'SECRET')])
		expect(fcm(bad)).toBeNull();
	expect(log).toHaveBeenCalledTimes(4);
	expect(JSON.stringify(log.mock.calls)).not.toContain('SECRET');
	log.mockRestore();
});

test('only FCM’s own codes delete a token', () => {
	const body = (errorCode: string) => ({ error: { details: [{ errorCode }] } });
	expect(fcmError(404, body('UNREGISTERED')).gone).toBe(true);
	expect(fcmError(403, body('SENDER_ID_MISMATCH')).gone).toBe(true);
	expect(fcmError(400, body('INVALID_ARGUMENT')).gone).toBe(false);
	expect(fcmError(404, { error: { status: 'NOT_FOUND' } })).toEqual({
		gone: false,
		code: 'NOT_FOUND'
	});
	expect(fcmError(403, null).gone).toBe(false);
});

test('sending: one shared sign-in, the v1 request, errors, one retry after 401', async () => {
	const log = spyOn(console, 'error').mockImplementation(() => {});
	const f = fcm(raw, base)!;
	const first = await Promise.all(['a', 'b', 'c'].map((t) => f.send(t, 'sealed', how)));
	expect(first).toEqual(['sent', 'sent', 'sent']);
	expect(exchanges).toBe(1);
	expect(sent[0]).toMatchObject({ auth: 'Bearer at1', path: '/v1/projects/p/messages:send' });
	expect(sent.find((s) => JSON.stringify(s.body).includes('"a"'))!.body).toEqual({
		message: { token: 'a', data: { c: 'sealed' }, android: { priority: 'HIGH', ttl: '45s' } }
	});
	await f.send('a', 'x', { ttl: 86400, urgency: 'normal' });
	expect(sent.at(-1)!.body).toMatchObject({
		message: { android: { priority: 'NORMAL', ttl: '86400s' } }
	});

	expect(await f.send('gone', 'x', how)).toBe('gone');
	expect(await f.send('other', 'x', how)).toBe('gone');
	expect(await f.send('no-project', 'x', how)).toBe('failed');
	expect(await f.send('down', 'x', how)).toBe('failed');
	expect(await f.send('moved', 'x', how)).toBe('unknown');

	// Two at once hit a revoked token: one new one between them.
	const again = await Promise.all([f.send('revoked', 'x', how), f.send('revoked', 'x', how)]);
	expect(again).toEqual(['sent', 'sent']);
	expect(exchanges).toBe(2);
	const before = sent.length;
	expect(await f.send('denied', 'x', how)).toBe('failed');
	expect(sent.length - before).toBe(2);

	// About to expire: fetched again.
	expiresIn = 30;
	const short = fcm(raw, base)!;
	const n = exchanges;
	await short.send('a', 'x', how);
	await short.send('a', 'x', how);
	expect(exchanges - n).toBe(2);
	expect(JSON.stringify(log.mock.calls)).not.toContain('at1');
	log.mockRestore();
});

test('sign-in unreachable: nothing sent, no throw', async () => {
	const log = spyOn(console, 'error').mockImplementation(() => {});
	const f = fcm(raw.replace(`${base}/token`, 'http://127.0.0.1:1/token'), base)!;
	const before = sent.length;
	expect(await f.send('a', 'x', how)).toBe('failed');
	expect(sent.length).toBe(before);
	log.mockRestore();
});
