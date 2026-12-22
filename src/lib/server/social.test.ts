import { describe, expect, test } from 'bun:test';
// Imported from social-pure.ts: social.ts pulls in mongo.ts ($app/env/private), which bun test can't load.
import { pairKey, USERNAME, username, safeImage } from './social-pure.ts';

describe('pairKey', () => {
	test('is the same whichever side asks', () => {
		expect(pairKey('alice', 'bob')).toBe(pairKey('bob', 'alice'));
		expect(pairKey('65f0c0ffee', '65f0decade')).toBe(pairKey('65f0decade', '65f0c0ffee'));
	});

	test('distinct pairs get distinct keys', () => {
		const keys = new Set([
			pairKey('a1', 'b2'),
			pairKey('a1', 'c3'),
			pairKey('b2', 'c3'),
			pairKey('a1', 'a1x')
		]);
		expect(keys.size).toBe(4);
	});

	test('ids that are prefixes of each other do not collide', () => {
		expect(pairKey('ab', 'c')).not.toBe(pairKey('a', 'bc'));
	});

	test('joins hex ids with a single colon and no extra characters', () => {
		const key = pairKey('0123abcd', 'ffee9900');
		expect(key).toBe('0123abcd:ffee9900');
		expect(key.split(':')).toHaveLength(2);
	});
});

describe('USERNAME', () => {
	test('form field accepts it the way it is shown', () => {
		expect(username.parse(' @Sara_1 ')).toBe('sara_1');
		expect(username.safeParse('@@sara').success).toBe(false);
	});

	test('accepts lowercase a-z, 0-9 and underscore between 3 and 20 chars', () => {
		for (const ok of ['abc', 'user_01', 'a'.repeat(20), '0_9', 'zed_99_x'])
			expect(USERNAME.test(ok)).toBe(true);
	});

	test('rejects uppercase, length outside 3-20, and empty', () => {
		for (const bad of ['Abc', 'ABC', 'ab', 'a'.repeat(21), ''])
			expect(USERNAME.test(bad)).toBe(false);
	});

	test('rejects spaces, hyphens, dots and other punctuation', () => {
		for (const bad of ['ab cd', 'ab-cd', 'ab.cd', 'ab@cd', 'ab!cd', ' abc', 'abc\n'])
			expect(USERNAME.test(bad)).toBe(false);
	});

	test('rejects unicode lookalikes and emoji', () => {
		for (const bad of ['аbc', 'abс', 'user😀', 'café', 'ａｂｃ'])
			expect(USERNAME.test(bad)).toBe(false);
	});
});

describe('safeImage', () => {
	const ME = '65f0c0ffee';
	test("allows the owner's avatar path and Google photos", () => {
		expect(safeImage('/api/avatar/65f0c0ffee?v=1700000000000', ME)).toBe(
			'/api/avatar/65f0c0ffee?v=1700000000000'
		);
		expect(safeImage('/api/avatar/65f0c0ffee', ME)).toBe('/api/avatar/65f0c0ffee');
		expect(safeImage('https://lh3.googleusercontent.com/a/x=s96-c', ME)).toBe(
			'https://lh3.googleusercontent.com/a/x=s96-c'
		);
	});

	test("rejects someone else's avatar and non-Google hosts", () => {
		expect(safeImage('/api/avatar/deadbeef?v=1', ME)).toBeNull();
		expect(safeImage('https://attacker.example/pixel.png', ME)).toBeNull();
		expect(safeImage('https://googleusercontent.com.evil.com/a.png', ME)).toBeNull();
	});

	test('rejects everything else', () => {
		for (const v of [
			null,
			undefined,
			42,
			'',
			'http://example.com/a.png',
			'javascript:alert(1)',
			'data:image/png;base64,AAAA',
			'//evil.com/a.png',
			'/api/avatar/../../x',
			'/api/avatar/abc?v=x',
			'/other/path',
			'https://a.com/ b',
			'https://' + 'a'.repeat(600)
		])
			expect(safeImage(v, ME)).toBeNull();
	});
});
