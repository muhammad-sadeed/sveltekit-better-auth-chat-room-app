import { expect, test } from 'bun:test';
import { returnPath } from './after-login.ts';

test('returnPath accepts only known in-app pages', () => {
	for (const ok of ['/room/PFA9479MJ6', '/room/abc234', '/dm/sara_1', '/friends', '/settings'])
		expect(returnPath(ok)).toBe(ok);
	for (const bad of [
		undefined,
		'',
		'/',
		'https://evil.com',
		'//evil.com',
		'/\\evil.com',
		'/admin',
		'/room/../admin',
		'/room/ABC\n',
		'/dm/a/b',
		'/dm/a?x=1',
		'/friends/'
	])
		expect(returnPath(bad)).toBeNull();
});
