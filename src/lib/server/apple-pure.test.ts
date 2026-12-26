import { afterAll, expect, spyOn, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { appleTokens } from './apple-pure.ts';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const raw = JSON.stringify({
	keyId: 'KID',
	teamId: 'TEAM',
	key: privateKey.export({ type: 'pkcs8', format: 'pem' })
});
const forms: URLSearchParams[] = [];
const server = Bun.serve({
	port: 0,
	async fetch(req) {
		const form = new URLSearchParams(await req.text());
		forms.push(form);
		if (form.get('code') === 'bad' || form.get('token') === 'bad')
			return new Response('{"error":"invalid_grant"}', { status: 400 });
		if (form.get('code') === 'junk') return new Response('junk');
		const sub = form.get('code') === 'other' ? 'someone' : 'me';
		const claims = Buffer.from(JSON.stringify({ sub })).toString('base64url');
		return Response.json({ refresh_token: 'rt', id_token: `h.${claims}.s` });
	}
});
afterAll(() => void server.stop(true));
spyOn(console, 'error').mockImplementation(() => {});
const tokens = appleTokens(raw, `http://localhost:${server.port}`)!;

test('trades a code only for the same account', async () => {
	expect(await tokens.exchange('good', 'me')).toBe('rt');
	const form = forms.at(-1)!;
	expect(form.get('grant_type')).toBe('authorization_code');
	expect(form.get('client_id')).toBe('com.muhammadsadeed.p2pchat');
	const claims = JSON.parse(
		Buffer.from(form.get('client_secret')!.split('.')[1], 'base64url').toString()
	);
	expect(claims).toMatchObject({
		iss: 'TEAM',
		sub: 'com.muhammadsadeed.p2pchat',
		aud: 'https://appleid.apple.com'
	});
	for (const code of ['other', 'bad', 'junk'])
		expect(await tokens.exchange(code, 'me')).toBeUndefined();
});

test('revokes, and never throws', async () => {
	await tokens.revoke('rt');
	expect(forms.at(-1)!.get('token_type_hint')).toBe('refresh_token');
	await tokens.revoke('bad');
	await appleTokens(raw, 'http://127.0.0.1:1')!.revoke('rt');
	expect(await appleTokens(raw, 'http://127.0.0.1:1')!.exchange('c', 'me')).toBeUndefined();
	expect(appleTokens('')).toBeNull();
});
