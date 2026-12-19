import { describe, expect, test } from 'bun:test';
// Imported from social-pure.ts: social.ts pulls in mongo.ts ($app/env/private), which bun test can't load.
import { pairKey, USERNAME } from './social-pure.ts';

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
