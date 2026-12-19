import { describe, expect, test } from 'bun:test';
import { escapeRegex, isAdminIn, userIdArg } from './admin-pure.ts';

describe('isAdminIn', () => {
	test('matches listed ids only', () => {
		expect(isAdminIn(['a1', 'b2'], 'a1')).toBe(true);
		expect(isAdminIn(['a1'], 'x')).toBe(false);
		expect(isAdminIn([], 'a1')).toBe(false);
		expect(isAdminIn(['a1'], null)).toBe(false);
		expect(isAdminIn([''], '')).toBe(false);
	});
});

describe('escapeRegex', () => {
	test('neutralizes metacharacters', () => {
		const q = 'a.b*(c)[d]+?^$|\\';
		expect(new RegExp(escapeRegex(q)).test(q)).toBe(true);
		expect(new RegExp(`^${escapeRegex('a.c')}$`).test('abc')).toBe(false);
	});
});

describe('userIdArg', () => {
	test('lowercases so an uppercased admin id still matches the admin list', () => {
		expect(userIdArg.parse('6AD47296CE5608662F7037F8')).toBe('6ad47296ce5608662f7037f8');
	});
	test('rejects anything but a 24-hex id', () => {
		for (const v of ['', 'abc', '6ad47296ce5608662f7037f', 'zzd47296ce5608662f7037f8', { $ne: 1 }])
			expect(userIdArg.safeParse(v).success).toBe(false);
	});
});
