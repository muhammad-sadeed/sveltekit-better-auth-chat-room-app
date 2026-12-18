import { describe, expect, test } from 'bun:test';
import { serializeSignedCookie } from 'better-call';
import {
	HANDOFF_TOKEN,
	hashHandoffToken,
	newHandoffToken,
	safeNext,
	signCookieValue
} from './handoff.ts';

describe('handoff tokens', () => {
	test('are 32 random bytes in base64url and match the shape check', () => {
		const a = newHandoffToken();
		expect(a).toMatch(HANDOFF_TOKEN);
		expect(Buffer.from(a, 'base64url')).toHaveLength(32);
		expect(newHandoffToken()).not.toBe(a);
	});

	test('hash is stable sha256 hex and differs from the token', () => {
		const t = newHandoffToken();
		expect(hashHandoffToken(t)).toBe(hashHandoffToken(t));
		expect(hashHandoffToken(t)).toMatch(/^[0-9a-f]{64}$/);
		expect(hashHandoffToken('abc')).toBe(
			'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
		);
	});

	test('shape check rejects junk', () => {
		for (const bad of ['', 'x', 'a'.repeat(44), `${'a'.repeat(42)}=`, `${'a'.repeat(42)}/`])
			expect(HANDOFF_TOKEN.test(bad)).toBe(false);
	});
});

describe('safeNext', () => {
	test('allows room pages, with or without overlay', () => {
		expect(safeNext('/room/ABCDEF')).toBe('/room/ABCDEF');
		expect(safeNext('/room/JJQKXDP79T?overlay=1')).toBe('/room/JJQKXDP79T?overlay=1');
	});

	test('everything else goes home', () => {
		for (const bad of [
			null,
			'',
			'/',
			'/login',
			'//evil.com',
			'//evil.com/room/ABCDEF',
			'https://evil.com/room/ABCDEF',
			'/room/abcdef',
			'/room/ABC',
			'/room/ABCDEF/../../login',
			'/room/ABCDEF?overlay=1&x=2',
			'/room/ABCDEF\n',
			'/\\evil.com'
		])
			expect(safeNext(bad)).toBe('/');
	});
});

describe('signCookieValue', () => {
	test('matches better-call signed cookies', async () => {
		const header = await serializeSignedCookie('n', 'tok123', 'secret-xyz');
		const value = decodeURIComponent(header.split(';')[0].slice('n='.length));
		expect(signCookieValue('tok123', 'secret-xyz')).toBe(value);
	});
});
