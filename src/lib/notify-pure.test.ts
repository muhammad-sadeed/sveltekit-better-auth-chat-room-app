import { describe, expect, test } from 'bun:test';
import { diffFriends, preview, type FriendEntry } from './notify-pure.ts';

const e = (username: string, last: FriendEntry['last'] = null): FriendEntry => ({
	username,
	name: username.toUpperCase(),
	last
});
const snap = (
	f: FriendEntry[] = [],
	incoming: FriendEntry[] = [],
	outgoing: FriendEntry[] = []
) => ({
	friends: f,
	incoming,
	outgoing
});
const ctx = { visible: true, openDm: null };
const msg = (ts: number, mine = false) => ({ text: 'hi', mine, ts });

describe('diffFriends', () => {
	test('new request, accepted request', () => {
		expect(diffFriends(snap(), snap([], [e('a')]), ctx)).toEqual([
			{ kind: 'request', username: 'a', name: 'A' }
		]);
		expect(diffFriends(snap([], [], [e('a')]), snap([e('a')]), ctx)).toEqual([
			{ kind: 'accepted', username: 'a', name: 'A' }
		]);
	});
	test('my own accept and unfriend/decline stay quiet', () => {
		expect(diffFriends(snap([], [e('a')]), snap([e('a')]), ctx)).toEqual([]);
		expect(diffFriends(snap([e('a')]), snap(), ctx)).toEqual([]);
		expect(diffFriends(snap([], [], [e('a')]), snap(), ctx)).toEqual([]);
	});
	test('new DM from a friend only, not when their DM is open or hidden', () => {
		const old = snap([e('a', msg(1))]);
		const cur = snap([e('a', msg(2))]);
		expect(diffFriends(old, cur, ctx)).toEqual([
			{ kind: 'dm', username: 'a', name: 'A', text: 'hi' }
		]);
		expect(diffFriends(old, cur, { ...ctx, openDm: 'a' })).toEqual([]);
		expect(diffFriends(old, cur, { ...ctx, visible: false })).toEqual([]);
		expect(diffFriends(old, snap([e('a', msg(2, true))]), ctx)).toEqual([]);
		expect(diffFriends(cur, cur, ctx)).toEqual([]);
		// Sent and deleted between two looks.
		const gone = snap([e('a', { ...msg(2), deleted: true })]);
		expect(diffFriends(old, gone, ctx)).toEqual([]);
	});
});

describe('preview', () => {
	test('flattens control chars and truncates', () => {
		expect(preview('a\nb\u0000c')).toBe('a b c');
		expect(preview('x'.repeat(200))).toHaveLength(80);
	});
});
