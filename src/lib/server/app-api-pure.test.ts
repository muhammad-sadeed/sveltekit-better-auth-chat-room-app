import { expect, test } from 'bun:test';
import { ApiError, base64File, bearerOnly, issueError, readBody, record } from './app-api-pure.ts';

const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
	new Request('http://x/api/app/a', {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...headers },
		body
	});

const status = async (p: Promise<unknown>) =>
	p.then(
		() => 200,
		(e: ApiError) => e.status
	);

test('readBody', async () => {
	expect(await readBody(post('{"a":1}'))).toEqual({ a: 1 });
	expect(await readBody(post('"sara"'))).toBe('sara');
	expect(await readBody(post(null))).toBeUndefined();
	expect(await readBody(post('1', { 'content-type': 'Application/JSON; charset=utf-8' }))).toBe(1);
	expect(await status(readBody(post('{}', { 'content-type': 'text/json' })))).toBe(415);
	expect(await status(readBody(post('{')))).toBe(400);
	expect(await status(readBody(post('{"a":{"__proto__":1}}')))).toBe(400);
	expect(await status(readBody(post('['.repeat(6) + ']'.repeat(6))))).toBe(400);
	expect(await status(readBody(post('{"photo":{"data":"x"}}')))).toBe(200);
	expect(await status(readBody(post('"123456789"'), 10))).toBe(413);
	// The header alone is enough to refuse, and an understated one doesn't get more through.
	expect(await status(readBody(post('1', { 'content-length': '11' }), 10))).toBe(413);
	expect(await status(readBody(post('"123456789"', { 'content-length': '1' }), 10))).toBe(413);
});

test('base64File', async () => {
	expect(new Uint8Array(await base64File('AQID', 3, 'f').arrayBuffer())).toEqual(
		new Uint8Array([1, 2, 3])
	);
	for (const bad of ['', 'AQI', 'AQ!=', 'AQ=D', 'AQID\n', 'AQ_-', 'AQIDBA==', 5, undefined])
		expect(() => base64File(bad, 3, 'f')).toThrow(ApiError);
	// Fits the length limit for 4 bytes, but decodes to 6.
	expect(() => base64File('AQIDBAUG', 4, 'f')).toThrow('too large');
});

test('issueError', () => {
	expect(issueError([{ message: 'Wrong password', path: ['_current'] }], 'slow')).toMatchObject({
		status: 400,
		message: 'Wrong password',
		extra: { field: 'current' }
	});
	expect(issueError([{ message: 'slow', path: [{ key: 'otp' }] }], 'slow').status).toBe(429);
	expect(issueError([{ message: 'no', path: [] }], 'slow').extra).toEqual({});
});

test('record', () => {
	for (const v of [null, undefined, 'a', 1, [1]]) expect(record(v)).toEqual({});
	expect(record({ a: 1 })).toEqual({ a: 1 });
});

test('bearerOnly drops the cookies of the request and keeps its own', () => {
	const event = {
		request: post(null, { cookie: 'pv=theirs', authorization: 'Bearer t' }),
		cookies: { get: () => 'theirs' } as unknown as import('@sveltejs/kit').Cookies
	};
	bearerOnly(event);
	expect(event.request.headers.get('cookie')).toBeNull();
	expect(event.request.headers.get('authorization')).toBe('Bearer t');
	expect(event.cookies.get('pv')).toBeUndefined();
	event.cookies.set('pv', 'ours', { path: '/' });
	expect(event.cookies.get('pv')).toBe('ours');
	event.cookies.set('pv', '', { path: '/', maxAge: 0 });
	expect(event.cookies.get('pv')).toBeUndefined();
});
