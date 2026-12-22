import { describe, expect, test } from 'bun:test';
import { play, ring, throttle } from './sounds.ts';
import { friendArrival } from './notify-pure.ts';

describe('sounds', () => {
	test('throttle is per key', () => {
		let t = 0;
		const allow = throttle(400, () => t);
		expect(allow('message')).toBe(true);
		expect(allow('message')).toBe(false);
		expect(allow('join')).toBe(true);
		t = 400;
		expect(allow('message')).toBe(true);
	});

	test('no-op without a window', () => {
		expect(() => play('message')).not.toThrow();
		expect(() => ring('incoming')()).not.toThrow();
	});

	test('friendArrival: only new messages from the same friend', () => {
		const msg = (ts: number, mine = false) => ({ ts, mine });
		const first = friendArrival(null, 'a', [msg(1)]);
		expect(first.fresh).toBe(false);
		expect(friendArrival(first.seen, 'a', [msg(1), msg(2, true)]).fresh).toBe(false);
		expect(friendArrival(first.seen, 'a', [msg(1), msg(3)]).fresh).toBe(true);
		expect(friendArrival(first.seen, 'b', [msg(9)]).fresh).toBe(false);
		const empty = friendArrival(null, 'c', []);
		expect(friendArrival(empty.seen, 'c', [msg(5)]).fresh).toBe(true);
	});
});
