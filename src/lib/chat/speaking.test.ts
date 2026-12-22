import { describe, expect, test } from 'bun:test';
import { holdSpeaking } from './speaking.ts';

describe('holdSpeaking', () => {
	test('on while loud, held briefly, then off', () => {
		const loud = holdSpeaking(0.2, -Infinity, 1000);
		expect(loud).toEqual({ lastLoud: 1000, on: true });
		expect(holdSpeaking(0, loud.lastLoud, 1200).on).toBe(true);
		expect(holdSpeaking(0, loud.lastLoud, 1300).on).toBe(false);
	});
	test('quiet noise never turns it on', () => {
		expect(holdSpeaking(0.005, -Infinity, 1000).on).toBe(false);
	});
});
