// What the chat screens show, worked out from the server's data. Pure, for tests.
import type { DmHistory, DmMessage } from '#src/chat/dm.ts';
import { dayLabel } from '#src/chat/day.ts';
import type { Pending } from './dm-outbox.ts';

const GROUP_MS = 2 * 60 * 1000;

export type DmRow = {
	/** The server's message id, or the app's own for one being sent. */
	key: string;
	message: DmMessage;
	day: string | null;
	/** Starts a group: shows who and when. */
	first: boolean;
	/** Only for replies: the answered message, null if it isn't to be had. */
	quote?: DmMessage | null;
	receipt?: 'Seen' | 'Sent' | 'Sending';
	pending?: Pending;
};

export function findMessage(h: DmHistory, id: string | undefined) {
	const m = id ? (h.list.find((x) => x.id === id) ?? h.quoted.get(id)) : undefined;
	return m?.deleted ? undefined : m;
}

/** Oldest first: what was loaded, then what's still on its way out. */
export function dmRows(
	h: DmHistory,
	pending: readonly Pending[],
	seenUpTo: number,
	now = Date.now()
): DmRow[] {
	const byId = new Map(h.quoted);
	for (const m of h.list) byId.set(m.id, m);
	const all: [DmMessage, Pending?][] = h.list.map((m) => [m]);
	for (const p of pending)
		all.push([
			{
				id: p.key,
				mine: true,
				ts: p.ts,
				text: p.text,
				re: p.re,
				...(p.photo && { photo: { id: null, w: p.photo.w, h: p.photo.h, url: p.photo.uri } })
			},
			p
		]);
	return all.map(([m, p], i) => {
		const prev = all[i - 1]?.[0];
		// The top row changes nothing about itself when older ones load above it.
		const day = i === 0 && h.more ? null : dayLabel(m.ts, prev?.ts, now);
		const quoted = m.re ? byId.get(m.re) : undefined;
		const row: DmRow = {
			key: m.id,
			message: m,
			day,
			// A reply always says who wrote it.
			first: !!day || !prev || !!m.re || prev.mine !== m.mine || m.ts - prev.ts > GROUP_MS
		};
		if (m.re) row.quote = quoted && !quoted.deleted ? quoted : null;
		if (p) row.pending = p;
		if (i === all.length - 1 && m.mine && !m.deleted && !p?.failed)
			row.receipt = p ? 'Sending' : m.ts <= seenUpTo ? 'Seen' : 'Sent';
		return row;
	});
}

const reactionsOf = (m: DmMessage) => (m.reactions ? JSON.stringify(m.reactions) : '');

/** Every poll makes new objects: a row only renders again if something it shows changed. */
export function sameRow(a: DmRow, b: DmRow) {
	const x = a.message;
	const y = b.message;
	return (
		a.key === b.key &&
		a.day === b.day &&
		a.first === b.first &&
		a.receipt === b.receipt &&
		a.pending === b.pending &&
		x.text === y.text &&
		x.ts === y.ts &&
		x.deleted === y.deleted &&
		x.photo?.id === y.photo?.id &&
		a.quote?.id === b.quote?.id &&
		a.quote?.text === b.quote?.text &&
		reactionsOf(x) === reactionsOf(y)
	);
}

/** "Online", "Active 5m ago", … from the friend's last heartbeat. */
export function presence(f: { online: boolean; lastSeen: number | null }, now = Date.now()) {
	if (f.online) return 'Online';
	if (!f.lastSeen) return 'Offline';
	return `Active ${ago(f.lastSeen, now)} ago`;
}

/** "5m", "3h", "2d". */
export function ago(ts: number, now = Date.now()) {
	const min = Math.max(1, Math.floor((now - ts) / 60_000));
	if (min < 60) return `${min}m`;
	if (min < 24 * 60) return `${Math.floor(min / 60)}h`;
	return `${Math.floor(min / (24 * 60))}d`;
}

/** A photo's size on screen: fits the bubble column, keeps its shape, stays tappable. */
export function photoSize(w: number, h: number, column: number) {
	const max = Math.min(280, column);
	const width = Math.round(Math.max(96, Math.min(max, w, (320 * w) / h)));
	return { width, height: Math.round(Math.max(64, Math.min(360, (width * h) / w))) };
}

const USERNAME = /^[a-z0-9_]{3,20}$/;
/** From a link or notification: anyone can make one. */
export const validUsername = (v: unknown): string | null =>
	typeof v === 'string' && USERNAME.test(v) ? v : null;
