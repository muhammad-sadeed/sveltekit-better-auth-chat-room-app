import { afterAll, expect, spyOn, test } from 'bun:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer, type IncomingHttpHeaders } from 'node:http2';
import { apns, appleKey, collapseId } from './apns.ts';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const raw = JSON.stringify({ keyId: 'KID', teamId: 'TEAM', key: pem });

// A fake APNs, answering by the token.
const got: { headers: IncomingHttpHeaders; body: Record<string, unknown> }[] = [];
let connections = 0;
let open = 0;
const server = createServer();
server.on('session', (s) => {
	connections++;
	open++;
	s.on('close', () => open--);
	s.on('error', () => {});
});
server.on('stream', (stream, headers) => {
	let body = '';
	stream.on('error', () => {});
	stream.on('data', (c) => (body += c));
	stream.on('end', () => {
		got.push({ headers, body: JSON.parse(body) });
		const to = String(headers[':path']).split('/').pop()!;
		if (to === 'slow') return;
		const [status, reason] = (
			{
				gone: [410, 'Unregistered'],
				bad: [400, 'BadDeviceToken'],
				big: [413, 'PayloadTooLarge'],
				auth: [403, 'ExpiredProviderToken']
			} as Record<string, [number, string]>
		)[to] ?? [200];
		stream.respond({ ':status': status });
		stream.end(reason ? JSON.stringify({ reason }) : '');
	});
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
afterAll(() => void server.close());
const quiet = spyOn(console, 'error').mockImplementation(() => {});

const sender = () => apns(raw, { production: url, sandbox: url }, 200)!;
const alert = { sandbox: false, data: 'c1', ttl: 60, urgency: 'high', tag: 'dm:sara' } as const;
const key = 'k'.repeat(43);

test('only an EC P-256 key with its ids', () => {
	expect(appleKey(raw)?.teamId).toBe('TEAM');
	const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
	for (const bad of [
		'',
		'x',
		'null',
		JSON.stringify({ keyId: 'K', key: pem }),
		JSON.stringify({ keyId: 'K', teamId: 'T', key: 'nope' }),
		JSON.stringify({
			keyId: 'K',
			teamId: 'T',
			key: rsa.export({ type: 'pkcs8', format: 'pem' })
		})
	])
		expect(appleKey(bad)).toBeNull();
	expect(apns('')).toBeNull();
	expect(apns('{}')).toBeNull();
});

test('an alert and a ring, on one connection that is closed', async () => {
	const batch = sender().open();
	const results = await Promise.all([
		batch.send('aa', { ...alert, key }),
		batch.send('bb', { sandbox: false, data: 'c1', ttl: 60, urgency: 'high', voip: true })
	]);
	batch.close();
	expect(results).toEqual(['sent', 'sent']);
	expect(connections).toBe(1);
	const [a, v] = [got.find((g) => g.body.aps)!, got.find((g) => !g.body.aps)!];
	expect(a.body).toEqual({
		aps: {
			alert: { title: 'Burble', body: 'New notification' },
			'mutable-content': 1,
			sound: 'default'
		},
		c: 'c1'
	});
	expect(a.headers['apns-topic']).toBe('com.muhammadsadeed.p2pchat');
	expect(a.headers['apns-push-type']).toBe('alert');
	expect(a.headers['apns-priority']).toBe('10');
	expect(a.headers['apns-collapse-id']).toBe(collapseId(key, 'dm:sara'));
	expect(Number(a.headers['apns-expiration'])).toBeGreaterThan(Date.now() / 1000 + 50);
	expect(v.body).toEqual({ c: 'c1' });
	expect(v.headers['apns-topic']).toBe('com.muhammadsadeed.p2pchat.voip');
	expect(v.headers['apns-push-type']).toBe('voip');
	expect(v.headers['apns-collapse-id']).toBeUndefined();
	const [head, claims, signature] = String(a.headers.authorization).slice(7).split('.');
	expect(JSON.parse(Buffer.from(claims, 'base64url').toString()).iss).toBe('TEAM');
	expect(
		verify(
			'SHA256',
			Buffer.from(`${head}.${claims}`),
			{ key: publicKey, dsaEncoding: 'ieee-p1363' },
			Buffer.from(signature, 'base64url')
		)
	).toBe(true);
	await Bun.sleep(100);
	expect(open).toBe(0);
});

test('a silent one has no sound, and Apple cannot read the tag off the id', async () => {
	const batch = sender().open();
	await batch.send('cc', { ...alert, key, silent: true, urgency: 'normal' });
	batch.close();
	const last = got.at(-1)!;
	expect((last.body.aps as object) && 'sound' in (last.body.aps as object)).toBe(false);
	expect(last.headers['apns-priority']).toBe('5');
	expect(collapseId(key, 'dm:sara')).not.toBe(collapseId('j'.repeat(43), 'dm:sara'));
});

test('refusals, no answer, no server', async () => {
	const batch = sender().open();
	const send = (to: string) => batch.send(to, { ...alert, key });
	expect(await Promise.all(['gone', 'bad', 'big', 'auth', 'slow'].map(send))).toEqual([
		'gone',
		'gone',
		'failed',
		'failed',
		'unknown'
	]);
	batch.close();
	const nowhere = apns(raw, { production: 'http://127.0.0.1:1', sandbox: url }, 200)!.open();
	expect(await nowhere.send('aa', { ...alert, key })).toBe('unknown');
	nowhere.close();
	expect(JSON.stringify(quiet.mock.calls)).not.toContain('c1');
});
