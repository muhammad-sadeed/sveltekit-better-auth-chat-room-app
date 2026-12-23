import { describe, expect, test } from 'bun:test';
import {
	CHANGED_MS,
	addOlder,
	badge,
	dmReactions,
	dmText,
	joinThread,
	pastBudget,
	toFree,
	type DmMessage,
	type DmThread
} from './dm.ts';

const msg = (n: number, extra: Partial<DmMessage> = {}): DmMessage => ({
	id: `m${n}`,
	mine: false,
	text: `t${n}`,
	ts: n,
	...extra
});
const range = (from: number, to: number) =>
	Array.from({ length: to - from + 1 }, (_, i) => msg(from + i));
const thread = (from: number, to: number, extra: Partial<DmThread> = {}): DmThread => ({
	messages: range(from, to),
	more: true,
	quoted: [],
	changed: [],
	changedTo: 0,
	changedFrom: null,
	at: 1,
	...extra
});
const ids = (h: { list: DmMessage[] }) => h.list.map((m) => m.ts);

describe('joinThread', () => {
	const loaded = addOlder(joinThread(null, 'bob', thread(5, 8, { at: 0 })), 'bob', 'm5', {
		messages: range(1, 4),
		more: false,
		quoted: []
	});

	test('keeps what scrolling up loaded, and what slid off the newest page', () => {
		const h = joinThread(loaded, 'bob', thread(7, 10));
		expect(ids(h)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
		expect(h.more).toBe(false);
	});

	test('starts over after a gap, for another friend, or after too long', () => {
		expect(ids(joinThread(loaded, 'bob', thread(20, 23)))).toEqual([20, 21, 22, 23]);
		expect(ids(joinThread(loaded, 'eve', thread(7, 8)))).toEqual([7, 8]);
		const late = joinThread(loaded, 'bob', thread(7, 8, { at: CHANGED_MS }));
		expect(ids(late)).toEqual([7, 8]);
		expect(late.more).toBe(true);
	});

	test('a conversation that fits one page is just that page', () => {
		expect(ids(joinThread(loaded, 'bob', thread(8, 8, { more: false })))).toEqual([8]);
		expect(ids(joinThread(loaded, 'bob', thread(1, 0, { more: false })))).toEqual([]);
	});

	test('applies changes to older messages and to quotes, leaving the rest untouched', () => {
		const gone = msg(2, { deleted: true, text: '' });
		const quoting = { ...loaded, quoted: new Map([['m2', msg(2)]]) };
		const h = joinThread(quoting, 'bob', thread(5, 8, { changed: [gone] }));
		expect(h.list[1]).toBe(gone);
		expect(h.list[0]).toBe(loaded.list[0]);
		expect(h.quoted.get('m2')).toBe(gone);
	});

	test('more changes than one poll carries: starts over once, then goes on', () => {
		const cut = { changed: [msg(3)], changedFrom: 50, changedTo: 90 };
		const h = joinThread(loaded, 'bob', thread(5, 8, cut));
		expect(ids(h)).toEqual([5, 6, 7, 8]);
		const older = { messages: range(1, 4), more: false, quoted: [] };
		const again = addOlder(h, 'bob', 'm5', older);
		// The same cut list, and later one that overlaps what this tab has heard of.
		expect(ids(joinThread(again, 'bob', thread(5, 8, cut)))).toHaveLength(8);
		const next = joinThread(again, 'bob', thread(5, 8, { changedFrom: 90, changedTo: 95 }));
		expect(ids(next)).toHaveLength(8);
		expect(ids(joinThread(next, 'bob', thread(5, 8, { changedFrom: 96, changedTo: 99 })))).toEqual([
			5, 6, 7, 8
		]);
	});

	test('rendering the same fetch again does not count as a fetch', () => {
		const same = thread(5, 8, { at: 10 });
		const h = joinThread(joinThread(loaded, 'bob', same), 'bob', { ...same });
		expect(h.at).toBe(10);
		expect(ids(joinThread(h, 'bob', thread(5, 8, { at: 10 + CHANGED_MS })))).toEqual([5, 6, 7, 8]);
	});
});

test('addOlder ignores a page that no longer fits on top', () => {
	const h = joinThread(null, 'bob', thread(5, 8));
	const page = { messages: range(1, 4), more: false, quoted: [] };
	expect(addOlder(h, 'bob', 'm4', page)).toBe(h);
	expect(addOlder(h, 'eve', 'm5', page)).toBe(h);
});

test('dmText: one line for photos and deleted messages', () => {
	expect(dmText({ text: 'hi' })).toBe('hi');
	expect(dmText({ text: '', photo: {} })).toBe('Photo');
	expect(dmText({ text: '', photo: {}, deleted: true })).toBe('Message deleted');
});

test('dmReactions: known emoji only, ids never leave the server', () => {
	expect(dmReactions({ '👍': ['me', 'x'], '🍕': ['x'], '🎉': [] }, 'me')).toEqual({
		'👍': ['', 'friend']
	});
	expect(dmReactions(undefined, 'me')).toBeUndefined();
	expect(dmReactions({ '👍': [] }, 'me')).toBeUndefined();
});

test('pastBudget: the newest that fit stay, everything before them goes', () => {
	const photos = [40, 50, 30, 5].map((size, i) => ({ size, i }));
	expect(pastBudget(photos, 100).map((p) => p.i)).toEqual([2, 3]);
	expect(pastBudget(photos, 125)).toEqual([]);
	expect(pastBudget([], 1)).toEqual([]);
});

test('toFree: the oldest, no more than it takes', () => {
	const photos = [40, 50, 30].map((size, i) => ({ size, i }));
	expect(toFree(photos, 41).map((p) => p.i)).toEqual([0, 1]);
	expect(toFree(photos, 40).map((p) => p.i)).toEqual([0]);
	expect(toFree(photos, 0)).toEqual([]);
	expect(toFree(photos, 999)).toHaveLength(3);
});

test('badge', () => {
	expect([1, 99, 100].map(badge)).toEqual(['1', '99', '99+']);
});
