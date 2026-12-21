import { describe, expect, test } from 'bun:test';
import { createEvent } from 'trystero';
import { coalesce, parsePoke, subscribeMsg, topicKind } from './inbox-pure.ts';
import { inboxTopic } from '../server/inbox.ts';

const T = 'a'.repeat(32);
const ev = (content: string, tags: unknown = [['x', T]]) =>
	JSON.stringify(['EVENT', 'sub', { kind: topicKind(T), tags, content }]);

describe('inboxTopic', () => {
	test('stable, per user, secret and seed (rotation), 32 hex chars', () => {
		expect(inboxTopic('s', 'u1', 'x')).toBe(inboxTopic('s', 'u1', 'x'));
		expect(inboxTopic('s', 'u1', 'x')).not.toBe(inboxTopic('s', 'u2', 'x'));
		expect(inboxTopic('s', 'u1', 'x')).not.toBe(inboxTopic('t', 'u1', 'x'));
		expect(inboxTopic('s', 'u1', 'x')).not.toBe(inboxTopic('s', 'u1', 'y'));
		expect(inboxTopic('s', 'u1', 'x')).toMatch(/^[0-9a-f]{32}$/);
	});
});

describe('topicKind', () => {
	test('matches what trystero signs (ephemeral range)', async () => {
		const t = inboxTopic('s', 'u1', 'x');
		const [, event] = JSON.parse(await createEvent(t, '{"k":"dm"}'));
		expect(event.kind).toBe(topicKind(t));
		expect(topicKind(t)).toBeGreaterThanOrEqual(20000);
		expect(topicKind(t)).toBeLessThan(30000);
		expect(JSON.parse(subscribeMsg('s1', t, 5))[2]).toEqual({
			kinds: [topicKind(t)],
			since: 5,
			'#x': [t]
		});
	});
});

describe('parsePoke', () => {
	test('reads call/dm pokes for my topic and subscription', () => {
		expect(parsePoke(ev('{"k":"call"}'), 'sub', T)).toBe('call');
		expect(parsePoke(ev('{"k":"dm"}'), 'sub', T)).toBe('dm');
		expect(parsePoke(ev('{"k":"friend"}'), 'sub', T)).toBe('friend');
		expect(parsePoke(ev('{"k":"ping"}'), 'sub', T)).toBe('ping');
	});
	test('ignores everything else', () => {
		expect(parsePoke(ev('{"k":"dm"}'), 'other', T)).toBeNull();
		expect(parsePoke(ev('{"k":"dm"}', [['x', 'b'.repeat(32)]]), 'sub', T)).toBeNull();
		expect(parsePoke(ev('{"k":"dm"}', 'x'), 'sub', T)).toBeNull();
		expect(parsePoke(ev('{"k":"rm -rf"}'), 'sub', T)).toBeNull();
		expect(parsePoke(ev('nope'), 'sub', T)).toBeNull();
		expect(parsePoke(ev('null'), 'sub', T)).toBeNull();
		expect(parsePoke('["EOSE","sub"]', 'sub', T)).toBeNull();
		expect(parsePoke('["EVENT","sub",null]', 'sub', T)).toBeNull();
		expect(parsePoke('{', 'sub', T)).toBeNull();
		expect(parsePoke(new ArrayBuffer(4), 'sub', T)).toBeNull();
		expect(parsePoke(ev('{"k":"dm","pad":"' + 'x'.repeat(5000) + '"}'), 'sub', T)).toBeNull();
	});
});

describe('coalesce', () => {
	test('runs at once, then at most once per window with a trailing run', async () => {
		let n = 0;
		const f = coalesce(() => n++, 30);
		f();
		f();
		f();
		expect(n).toBe(1);
		await Bun.sleep(45);
		expect(n).toBe(2); // trailing run for the burst
		await Bun.sleep(45);
		expect(n).toBe(2);
		f();
		expect(n).toBe(3); // window closed: immediate again
	});
});
