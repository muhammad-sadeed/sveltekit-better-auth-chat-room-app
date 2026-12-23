import { describe, expect, test } from 'bun:test';
import { parseRoomCode } from './room-code.ts';

describe('parseRoomCode', () => {
	test('codes, as typed', () => {
		expect(parseRoomCode('PFA9479MJ6')).toBe('PFA9479MJ6');
		expect(parseRoomCode(' pfa94 79mj6 ')).toBe('PFA9479MJ6');
		expect(parseRoomCode('ABC234')).toBe('ABC234');
	});
	test('invite links, any origin', () => {
		for (const s of [
			'https://burble.runs-on.dev/room/PFA9479MJ6',
			'http://localhost:5205/room/pfa9479mj6?overlay=1#x',
			'burble.runs-on.dev/room/PFA9479MJ6/',
			'Join me: https://other.example/room/PFA9479MJ6 now'
		])
			expect(parseRoomCode(s)).toBe('PFA9479MJ6');
	});
	test('junk', () => {
		for (const s of [
			'',
			'hello',
			'https://burble.runs-on.dev/',
			'https://burble.runs-on.dev/dm/PFA9479MJ6',
			'https://burble.runs-on.dev/room/',
			'https://burble.runs-on.dev/room/PFA9479MJ6EXTRA',
			'PFA94-79MJ6'
		])
			expect(parseRoomCode(s)).toBeNull();
	});
});
