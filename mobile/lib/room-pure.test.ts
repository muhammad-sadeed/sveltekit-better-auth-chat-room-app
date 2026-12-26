import { describe, expect, test } from 'bun:test';
import type { ChatMessage } from '#src/chat/protocol.ts';
import {
	dropReactions,
	loudness,
	micError,
	myReactions,
	picturesToDrop,
	refreshTicketIn,
	roomStatus,
	statusLabel,
	ticketEnds
} from './room-pure.ts';

const msg = (id: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
	id,
	key: id,
	from: 'p',
	name: '@sara',
	text: id,
	ts: 0,
	mine: false,
	relayed: false,
	...more
});

describe('roomStatus', () => {
	const calm = {
		failed: false,
		online: true,
		people: 0,
		settling: false,
		gone: false,
		dropped: false,
		hadPeople: false
	};
	test('what comes first wins', () => {
		expect(roomStatus({ ...calm, online: null })).toBe('connecting');
		expect(roomStatus(calm)).toBe('waiting');
		expect(roomStatus({ ...calm, hadPeople: true })).toBe('left');
		expect(roomStatus({ ...calm, hadPeople: true, dropped: true })).toBe('dropped');
		expect(roomStatus({ ...calm, hadPeople: true, settling: true })).toBe('connecting');
		expect(roomStatus({ ...calm, gone: true, hadPeople: true })).toBe('gone');
		expect(roomStatus({ ...calm, people: 2, gone: true, online: null })).toBe('connected');
		expect(roomStatus({ ...calm, people: 2, online: false })).toBe('offline');
		expect(roomStatus({ ...calm, failed: true, online: false })).toBe('failed');
	});
	test('counts people', () => {
		expect(statusLabel('connected', 1).label).toBe('1 person here');
		expect(statusLabel('connected', 3).label).toBe('3 people here');
	});
});

test('tickets are renewed halfway, whatever the clock says', () => {
	const ticket = (exp: unknown) => ({ payload: JSON.stringify({ exp }), sig: '' });
	const now = 1e12;
	expect(refreshTicketIn(ticket(now + 24 * 3600_000), now)).toBe(12 * 3600_000);
	expect(refreshTicketIn(ticket(now + 10 * 60_000), now)).toBe(5 * 60_000);
	expect(refreshTicketIn(ticket(now - 5), now)).toBe(4 * 60_000);
	expect(refreshTicketIn(ticket(now * 2), now)).toBe(12 * 3600_000);
	expect(ticketEnds({ payload: 'junk', sig: '' })).toBe(0);
});

test('loudness needs two readings', () => {
	expect(loudness(undefined, { energy: 1, seconds: 1 })).toBe(0);
	expect(loudness({ energy: 1, seconds: 1 }, { energy: 1.01, seconds: 2 })).toBeCloseTo(0.1);
	expect(loudness({ energy: 1, seconds: 1 }, { energy: 1, seconds: 1 })).toBe(0);
	expect(loudness({ energy: 5, seconds: 9 }, { energy: 0, seconds: 10 })).toBe(0); // counter began again
});

test('pictures: the oldest go, the newest never', () => {
	const pic = (id: string) => msg(id, { image: { url: id, w: 1, h: 1 } });
	const list = [pic('a'), msg('text'), pic('b'), pic('c')];
	const ids = (max: number) => picturesToDrop(list, () => 10, max).map((m) => m.id);
	expect(ids(30)).toEqual([]);
	expect(ids(20)).toEqual(['a']);
	expect(ids(1)).toEqual(['a', 'b']);
});

describe('reactions', () => {
	const list = [msg('a', { reactions: { '👍': ['x', ''], '❤️': ['x'] } }), msg('b')];
	test('of someone who left go away, other messages stay the same objects', () => {
		const next = dropReactions(list, (id) => id === 'x');
		expect(next[0].reactions?.['👍']).toEqual(['']);
		expect(next[0].reactions?.['❤️']?.length).toBeFalsy();
		expect(next[1]).toBe(list[1]);
		expect(list[0].reactions?.['👍']).toEqual(['x', '']);
		expect(dropReactions(list, () => false)).toBe(list);
	});
	test('of mine to repeat', () => {
		expect(myReactions(list, 5)).toEqual([{ id: 'a', emoji: '👍', on: true }]);
	});
});

test('microphone errors', () => {
	expect(micError('SecurityError')).toBe('Microphone access was denied.');
	expect(micError(undefined)).toBe("Couldn't start the microphone.");
});
