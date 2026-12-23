import { describe, expect, test } from 'bun:test';
import {
	MAX_MESSAGES,
	MAX_TEXT,
	cleanId,
	cleanName,
	cleanText,
	cleanTs,
	makeRateGate,
	mentionAt,
	hidesName,
	mentions,
	splitMentions,
	parseVoice,
	parseImageMeta,
	parseReaction,
	setReaction,
	typingLabel,
	sniffImage,
	mergeMessages,
	newId,
	parseHistoryItem,
	verifyTicket,
	verifyTicketUser,
	type ChatMessage
} from './protocol.ts';
import { makeTicketSigner } from '../server/tickets.ts';

const msg = (id: string, ts: number): ChatMessage => ({
	key: crypto.randomUUID(),
	id,
	from: 'p',
	name: 'n',
	text: 't',
	ts,
	mine: false,
	relayed: false
});

describe('sanitizers', () => {
	test('text', () => {
		expect(cleanText(42)).toBeNull();
		expect(cleanText('   ')).toBeNull();
		expect(cleanText('x'.repeat(MAX_TEXT + 10))?.length).toBe(MAX_TEXT);
	});
	test('name', () => {
		expect(cleanName(undefined)).toBe('Unknown');
		expect(cleanName('  a  ')).toBe('a');
		expect(cleanName('x'.repeat(100)).length).toBe(40);
	});
	test('ts clamps future and junk', () => {
		expect(cleanTs(9e15, 1000)).toBe(1000);
		expect(cleanTs('nope', 1000)).toBe(1000);
		expect(cleanTs(-5, 1000)).toBe(1000);
		expect(cleanTs(500, 1000)).toBe(500);
	});
	test('id', () => {
		expect(cleanId(crypto.randomUUID())).not.toBeNull();
		expect(cleanId('<script>')).toBeNull();
		expect(cleanId('a'.repeat(65))).toBeNull();
	});
	test('history item', () => {
		expect(parseHistoryItem(null)).toBeNull();
		expect(parseHistoryItem({ id: 'a', text: '' })).toBeNull();
		expect(parseHistoryItem({ id: 'a', text: 'hi', name: 5, ts: 1 }, 10)).toEqual({
			id: 'a',
			text: 'hi',
			name: 'Unknown',
			ts: 1
		});
	});
});

describe('mergeMessages', () => {
	test('dedupes by wire id and sorts by ts', () => {
		const seen = new Set<string>();
		let list = mergeMessages([], [msg('b', 2), msg('a', 1)], seen);
		list = mergeMessages(list, [msg('a', 1), msg('c', 3)], seen);
		expect(list.map((m) => m.id)).toEqual(['a', 'b', 'c']);
	});
	test('returns same array when nothing new', () => {
		const seen = new Set(['a']);
		const list = [msg('a', 1)];
		expect(mergeMessages(list, [msg('a', 1)], seen)).toBe(list);
	});
	test('caps size, keeping newest', () => {
		const many = Array.from({ length: MAX_MESSAGES + 5 }, (_, i) => msg(`m${i}`, i));
		const list = mergeMessages([], many, new Set());
		expect(list.length).toBe(MAX_MESSAGES);
		expect(list[0].id).toBe('m5');
	});
});

describe('hardening', () => {
	test('cleanName strips bidi/control chars', () => {
		expect(cleanName('Ali\u202Ece')).toBe('Alice');
		expect(cleanName('\u200B\u0007')).toBe('Unknown');
	});

	test('rate gate drops past max, resets after window', () => {
		const gate = makeRateGate(2, 1000);
		expect([gate('a', 0), gate('a', 1), gate('a', 2), gate('b', 2)]).toEqual([
			true,
			true,
			false,
			true
		]);
		expect(gate('a', 1000)).toBe(true);
		// Many short-lived peers don't break the gate once stale entries get pruned.
		for (let i = 0; i < 1000; i++) gate(`p${i}`, 5000 + i * 1000);
		expect(gate('fresh', 10_000_000)).toBe(true);
	});

	test('seen set stays bounded', () => {
		const seen = new Set<string>();
		let list: ChatMessage[] = [];
		for (let i = 0; i < MAX_MESSAGES * 3; i++) list = mergeMessages(list, [msg(`m${i}`, i)], seen);
		expect(list).toHaveLength(MAX_MESSAGES);
		expect(seen.size).toBeLessThanOrEqual(MAX_MESSAGES * 2 + 1);
		// An evicted old message coming back doesn't displace newer ones.
		list = mergeMessages(list, [msg('m0', 0)], seen);
		expect(list[0].id).not.toBe('m0');
	});

	test('newId is a valid wire id', () => {
		expect(cleanId(newId())).not.toBeNull();
	});
});

describe('images', () => {
	const bytes = (...v: number[]) => new Uint8Array([...v, 0, 0, 0, 0]);
	test('sniffs raster formats by magic bytes', () => {
		expect(sniffImage(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png');
		expect(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
		expect(sniffImage(new TextEncoder().encode('GIF89a...'))).toBe('image/gif');
		expect(sniffImage(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
	});
	test('rejects svg, html and junk', () => {
		expect(sniffImage(new TextEncoder().encode('<svg onload="x()">'))).toBeNull();
		expect(sniffImage(new TextEncoder().encode('<html>'))).toBeNull();
		expect(sniffImage(new Uint8Array())).toBeNull();
		expect(sniffImage(new TextEncoder().encode('RIFF\0\0\0\0AVI '))).toBeNull();
	});
	test('image meta is sanitized', () => {
		expect(parseImageMeta({ id: 'a', ts: 5, w: 1e9, h: -3 }, 10)).toEqual({
			id: 'a',
			ts: 5,
			w: 10_000,
			h: 1
		});
		expect(parseImageMeta({ id: '../x', ts: 1, w: 1, h: 1 })).toBeNull();
		expect(parseImageMeta('nope')).toBeNull();
	});
});

describe('tickets', () => {
	const signer = makeTicketSigner('test-secret');
	const payload = {
		code: 'ABCDEF',
		peerId: 'peer1',
		userId: 'u1',
		name: 'Ada',
		exp: Date.now() + 60_000
	};
	const expectOk = { code: 'ABCDEF', peerId: 'peer1' };

	test('valid ticket verifies to the signed name', async () => {
		expect(await verifyTicket(signer.publicKey, signer.sign(payload), expectOk)).toBe('Ada');
		expect(await verifyTicketUser(signer.publicKey, signer.sign(payload), expectOk)).toEqual({
			name: 'Ada',
			userId: payload.userId
		});
	});
	test('same secret gives same key', () => {
		expect(makeTicketSigner('test-secret').publicKey).toEqual(signer.publicKey);
	});
	test('tampered payload fails', async () => {
		const t = signer.sign(payload);
		const forged = { ...t, payload: t.payload.replace('Ada', 'Bob') };
		expect(await verifyTicket(signer.publicKey, forged, expectOk)).toBeNull();
	});
	test('replay from another peer id fails', async () => {
		const t = signer.sign(payload);
		expect(await verifyTicket(signer.publicKey, t, { ...expectOk, peerId: 'peer2' })).toBeNull();
	});
	test('other room fails', async () => {
		const t = signer.sign(payload);
		expect(await verifyTicket(signer.publicKey, t, { ...expectOk, code: 'ZZZZZZ' })).toBeNull();
	});
	test('expired fails', async () => {
		const t = signer.sign({ ...payload, exp: Date.now() - 1 });
		expect(await verifyTicket(signer.publicKey, t, expectOk)).toBeNull();
	});
	test('wrong key fails', async () => {
		const other = makeTicketSigner('other-secret');
		expect(await verifyTicket(other.publicKey, signer.sign(payload), expectOk)).toBeNull();
	});
	test('junk input fails without throwing', async () => {
		expect(await verifyTicket(signer.publicKey, { payload: '{', sig: '!!' }, expectOk)).toBeNull();
		expect(await verifyTicket(signer.publicKey, null, expectOk)).toBeNull();
	});
});

describe('parseVoice', () => {
	test('accepts booleans only', () => {
		expect(parseVoice({ on: true, muted: false, extra: 1 })).toEqual({ on: true, muted: false });
		expect(parseVoice({ on: 'true', muted: false })).toBeNull();
		expect(parseVoice({ on: true })).toBeNull();
		expect(parseVoice(null)).toBeNull();
	});
});

describe('reactions', () => {
	test('parseReaction accepts only a clean id, a listed emoji and a boolean', () => {
		const ok = { id: 'm1', emoji: '🎉', on: true };
		expect(parseReaction({ ...ok, extra: 1 })).toEqual({ id: 'm1', emoji: '🎉', on: true });
		expect(parseReaction({ ...ok, emoji: '💩' })).toBeNull();
		expect(parseReaction({ ...ok, emoji: '<img>' })).toBeNull();
		expect(parseReaction({ ...ok, id: 'a b' })).toBeNull();
		expect(parseReaction({ ...ok, on: 'true' })).toBeNull();
		expect(parseReaction(null)).toBeNull();
	});
	test('setReaction keeps one entry per person and empties to undefined', () => {
		let r = setReaction(undefined, 'a', '👍', true);
		r = setReaction(r, 'a', '👍', true);
		r = setReaction(r, '', '👍', true);
		expect(r).toEqual({ '👍': ['a', ''] });
		r = setReaction(r, 'a', '👍', false);
		expect(setReaction(r, '', '👍', false)).toBeUndefined();
	});
	test('typingLabel', () => {
		expect(typingLabel([])).toBe('');
		expect(typingLabel(['Ali'])).toBe('Ali is typing');
		expect(typingLabel(['Ali', 'Sara'])).toBe('Ali and Sara are typing');
		expect(typingLabel(['a', 'b', 'c'])).toBe('Several people are typing');
	});
});

describe('mentions', () => {
	const found = (t: string) => splitMentions(t).flatMap((s) => (s.mention ? [s.mention] : []));
	test('splits text and keeps it whole', () => {
		const text = 'hi @Sara, meet @ali_2.\n<b>@bob</b>';
		const segments = splitMentions(text);
		expect(segments.map((s) => s.text).join('')).toBe(text);
		expect(found(text)).toEqual(['sara', 'ali_2', 'bob']);
		expect(splitMentions('plain')).toEqual([{ text: 'plain' }]);
		expect(splitMentions('')).toEqual([]);
	});
	test('not inside an email, a longer word or out of length', () => {
		for (const t of [
			'sara@example.com',
			'@sara.com',
			'a+@sara',
			'x@@sara',
			'é@sara',
			'@saraé',
			'@sara-b',
			'@ab',
			'@abcdefghijklmnopqrstu',
			'http://x.test/@sara',
			'@ sara'
		])
			expect(found(t)).toEqual([]);
		expect(found('(@sara) @abcdefghijklmnopqrst!')).toEqual(['sara', 'abcdefghijklmnopqrst']);
	});
	test('mentions() matches the whole name, any case', () => {
		expect(mentions('yo @SARA', '@sara')).toBe(true);
		expect(mentions('yo @saraa', '@sara')).toBe(false);
		expect(mentions('mail sara@sara.io', '@sara')).toBe(false);
	});
	test('mentionAt finds what is being typed at the caret', () => {
		expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' });
		expect(mentionAt('hi @Sa there', 6)).toEqual({ start: 3, query: 'sa' });
		expect(mentionAt('hi @sa there', 12)).toBeNull();
		expect(mentionAt('me@sa', 5)).toBeNull();
	});
});

describe('reply ids', () => {
	test('kept only when clean', () => {
		const item = { id: 'm1', text: 'hi', name: '@a', ts: 1 };
		expect(parseHistoryItem({ ...item, re: 'm0' })?.re).toBe('m0');
		expect(parseImageMeta({ id: 'm1', ts: 1, w: 1, h: 1, re: 'm0' })?.re).toBe('m0');
		for (const re of [undefined, 1, '', 'a b', 'x'.repeat(65), { id: 'm0' }]) {
			expect(parseHistoryItem({ ...item, re })).not.toHaveProperty('re');
			expect(parseImageMeta({ id: 'm1', re })).not.toHaveProperty('re');
		}
	});
	test('quoted text from a peer is not carried', () => {
		const item = { id: 'm1', text: 'hi', re: 'm0', quote: 'fake', replyName: '@eve' };
		expect(Object.keys(parseHistoryItem(item)!).sort()).toEqual(['id', 'name', 're', 'text', 'ts']);
	});
});

describe('review fixes', () => {
	test('highlights stop at 20, mentions() still sees past them', () => {
		const text = '@bob '.repeat(30) + '@sara';
		const segments = splitMentions(text);
		expect(segments.filter((s) => s.mention)).toHaveLength(20);
		expect(segments.map((s) => s.text).join('')).toBe(text);
		expect(mentions(text, '@sara')).toBe(true);
		expect(mentions(text, '@.*')).toBe(false);
	});
	test('no suggestions while editing inside a name', () => {
		expect(mentionAt('@sara', 3)).toBeNull();
		expect(mentionAt('@sa ra', 3)).toEqual({ start: 0, query: 'sa' });
	});
	test('an id repeated within one batch is kept once, first wins', () => {
		const m = (key: string, ts: number): ChatMessage => ({
			key,
			id: 'same',
			from: '',
			name: '@a',
			text: key,
			ts,
			mine: false,
			relayed: true
		});
		const merged = mergeMessages([], [m('first', 2), m('second', 1)], new Set());
		expect(merged.map((x) => x.key)).toEqual(['first']);
	});
});

test('hidesName: by user id once known, else by username', () => {
	const blocked = [
		{ id: 'bob-id', username: 'bob' },
		{ id: 'x-id', username: null }
	];
	expect(hidesName(blocked, '@bob')).toBe(true); // relayed, never met
	expect(hidesName(blocked, '@old_bob', 'bob-id')).toBe(true); // renamed since this ticket
	expect(hidesName(blocked, '@old_bob')).toBe(false); // can't be known
	expect(hidesName(blocked, '@bob', 'other-id')).toBe(false); // someone else had that name then
	expect(hidesName(blocked, '@null')).toBe(false);
	expect(hidesName(blocked, 'Unverified peer')).toBe(false);
});
