/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { DmHistory, DmMessage } from '../../src/lib/chat/dm.ts';
import type { Pending } from './dm-outbox.ts';
// bun doesn't know Metro's `#src` alias; see the tsconfig paths, which it does read.
import {
	ago,
	dmRows,
	findMessage,
	photoSize,
	presence,
	sameRow,
	validUsername
} from './dm-view.ts';

const now = new Date(2026, 11, 25, 12).getTime();
const msg = (id: string, mine: boolean, minutesAgo: number, more: Partial<DmMessage> = {}) => ({
	id,
	mine,
	text: id,
	ts: now - minutesAgo * 60_000,
	...more
});
const history = (list: DmMessage[], more = false): DmHistory => ({
	username: 'sara',
	list,
	quoted: new Map(),
	more,
	at: now,
	changedTo: 0
});

describe('dmRows', () => {
	test('groups by sender and time, and replies start their own', () => {
		const rows = dmRows(
			history([msg('a', false, 30), msg('b', false, 29), msg('c', false, 20), msg('d', true, 19)]),
			[],
			0,
			now
		);
		expect(rows.map((r) => r.first)).toEqual([true, false, true, true]);
		const reply = dmRows(
			history([msg('a', false, 2), msg('b', false, 1, { re: 'a' })]),
			[],
			0,
			now
		);
		expect(reply[1].first).toBe(true);
		expect(reply[1].quote?.id).toBe('a');
	});

	test('a deleted or unknown target has no quote', () => {
		const h = history([msg('a', false, 2, { deleted: true }), msg('b', true, 1, { re: 'a' })]);
		expect(dmRows(h, [], 0, now)[1].quote).toBeNull();
		expect(findMessage(h, 'a')).toBeUndefined();
		expect(findMessage(h, 'zz')).toBeUndefined();
	});

	test('day separator, but not on the top row while older ones can load', () => {
		const list = [msg('a', false, 26 * 60), msg('b', false, 1)];
		expect(dmRows(history(list), [], 0, now).map((r) => r.day)).toEqual(['Yesterday', 'Today']);
		expect(dmRows(history(list, true), [], 0, now)[0].day).toBeNull();
	});

	test('receipt under my last message only', () => {
		const h = history([msg('a', true, 5), msg('b', true, 1)]);
		expect(dmRows(h, [], now, now).map((r) => r.receipt)).toEqual([undefined, 'Seen']);
		expect(dmRows(h, [], 0, now)[1].receipt).toBe('Sent');
		const out: Pending = { key: 'out-1', cid: 'c1', text: 'hi', ts: now };
		expect(dmRows(h, [out], now, now).map((r) => r.receipt)).toEqual([
			undefined,
			undefined,
			'Sending'
		]);
		expect(dmRows(h, [{ ...out, failed: 'no' }], now, now)[2].receipt).toBeUndefined();
	});

	test('sameRow sees reactions and deletion, not new object identity', () => {
		const rows = (more: Partial<DmMessage>) =>
			dmRows(history([msg('a', false, 1, more)]), [], 0, now)[0];
		expect(sameRow(rows({}), rows({}))).toBe(true);
		expect(sameRow(rows({}), rows({ reactions: { '👍': [''] } }))).toBe(false);
		expect(sameRow(rows({}), rows({ deleted: true }))).toBe(false);
	});
});

test('presence and ago', () => {
	expect(presence({ online: true, lastSeen: null }, now)).toBe('Online');
	expect(presence({ online: false, lastSeen: null }, now)).toBe('Offline');
	expect(presence({ online: false, lastSeen: now - 3 * 3600_000 }, now)).toBe('Active 3h ago');
	expect(ago(now, now)).toBe('1m');
	expect(ago(now - 50 * 3600_000, now)).toBe('2d');
});

test('photoSize keeps to the column', () => {
	expect(photoSize(2000, 1000, 240)).toEqual({ width: 240, height: 120 });
	expect(photoSize(100, 4000, 240)).toEqual({ width: 96, height: 360 });
});

test('usernames from links', () => {
	expect(validUsername('sara_1')).toBe('sara_1');
	for (const bad of ['../x', 'Sara', 'ab', ['sara'], undefined])
		expect(validUsername(bad)).toBeNull();
});
