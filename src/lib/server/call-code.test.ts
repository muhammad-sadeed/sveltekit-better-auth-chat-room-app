import { describe, expect, test } from 'bun:test';
import { callCode } from './call-code.ts';

// Mirrors rooms.ts (which needs the SvelteKit env, so isn't imported here).
const ROOM_CODE = /^[A-Z2-9]{6,10}$/;

describe('callCode', () => {
	test('is stable per call and differs by pair, secret and call nonce', () => {
		expect(callCode('s', 'a:b', 'n')).toBe(callCode('s', 'a:b', 'n'));
		expect(callCode('s', 'a:b', 'n')).not.toBe(callCode('s', 'a:c', 'n'));
		expect(callCode('s', 'a:b', 'n')).not.toBe(callCode('t', 'a:b', 'n'));
		expect(callCode('s', 'a:b', 'n')).not.toBe(callCode('s', 'a:b', 'm')); // new call, new code
	});
	test('never looks like a room code, even uppercased', () => {
		const c = callCode('s', 'a:b', 'n');
		expect(c).toMatch(/^dm-[0-9a-f]{32}$/);
		expect(ROOM_CODE.test(c)).toBe(false);
		expect(ROOM_CODE.test(c.toUpperCase())).toBe(false);
	});
});
