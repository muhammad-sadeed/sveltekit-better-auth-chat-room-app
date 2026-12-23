// Dependency-free helpers for direct messages, shared by the server and the DM page.
import { REACTIONS, type Reactions } from './protocol.ts';

/** Messages kept per conversation; older ones are deleted on send. */
export const DM_KEEP = 1000;
/** Messages per page: what a poll sends, and what scrolling up loads. */
export const DM_PAGE = 40;
/** Photos kept per conversation; older ones show "Photo no longer available". */
export const PHOTO_KEEP = 30;
/** Photo bytes kept per sender, over all their conversations; their oldest make room. */
export const SENDER_PHOTO_BYTES = 30 * 1024 * 1024;
/**
 * All photos in direct messages: past this the oldest make room for new ones, whoever sent them.
 * Protects the rest of the app: a full database stops sign-in too.
 */
export const ALL_PHOTO_BYTES = 160 * 1024 * 1024;
/** Copies of reported photos, apart from those: in all, and per reporter in 24 hours. Past it, no copy. */
export const REPORT_PHOTO_BYTES = 40 * 1024 * 1024;
export const REPORTER_PHOTO_BYTES = 6 * 1024 * 1024;
/** An ended chat stays hidden this long, so it can still be reported: its newest messages only. */
export const ENDED_DAYS = 30;
export const ENDED_KEEP = 200;
/** Largest still image / GIF (bytes). Base64 twice on the way up: 2 MB is 3.7 of Vercel's 4.5 MB. */
export const MAX_STILL = 500 * 1024;
export const MAX_GIF = 2 * 1024 * 1024;
/** Reactions and deletions on messages older than the newest page are sent along for this long. */
export const CHANGED_MS = 3600_000;

export type DmMessage = {
	id: string;
	mine: boolean;
	/** What to show in one line (also by tabs that know nothing of photos and deletions). */
	text: string;
	ts: number;
	/** Id of the message this answers. */
	re?: string;
	/** `id` null: removed to make room for newer photos. `url`: my own copy while it's being sent. */
	photo?: { id: string | null; w: number; h: number; url?: string };
	deleted?: true;
	/** '' is me, anything else the friend (as in rooms). */
	reactions?: Reactions;
};
export type DmPage = { messages: DmMessage[]; more: boolean; quoted: DmMessage[] };
/** What a poll brings. */
export type DmThread = DmPage & {
	/** Recent reactions and deletions on messages older than the page, for tabs that have those. */
	changed: DmMessage[];
	/** When the newest of `changed` happened; 0 if none did. */
	changedTo: number;
	/** Set when `changed` was cut: when the oldest one in it happened. */
	changedFrom: number | null;
	/** When this was fetched. All times here are the server's. */
	at: number;
};

export function dmText(m: { text: string; photo?: unknown; deleted?: boolean }) {
	return m.deleted ? 'Message deleted' : m.photo ? 'Photo' : m.text;
}

/** Stored reactions (emoji → user ids) as one reader sees them. */
export function dmReactions(
	stored: Record<string, string[] | undefined> | undefined,
	me: string
): Reactions | undefined {
	const out: Reactions = {};
	for (const emoji of REACTIONS) {
		const ids = stored?.[emoji];
		if (ids?.length) out[emoji] = ids.map((id) => (id === me ? '' : 'friend'));
	}
	return Object.keys(out).length ? out : undefined;
}

/** What a tab has loaded of one conversation, oldest first. */
export type DmHistory = {
	username: string;
	list: DmMessage[];
	/** Answered messages that aren't in `list`. */
	quoted: Map<string, DmMessage>;
	more: boolean;
	/** Last real fetch, and the newest change heard of. */
	at: number;
	changedTo: number;
};

/**
 * Puts the newest page under the older messages already loaded. Starts over when they may no longer
 * fit together: another friend, messages in between that were never fetched, or changes this tab
 * can't have heard of (more than fit in one poll, or too long since the last fetch).
 */
export function joinThread(prev: DmHistory | null, username: string, page: DmThread): DmHistory {
	const { at, changedTo } = page;
	const fresh = new Map(page.quoted.map((m) => [m.id, m]));
	const start =
		prev?.username === username &&
		page.more &&
		at - prev.at < CHANGED_MS &&
		(page.changedFrom ?? 0) <= prev.changedTo
			? prev.list.findIndex((m) => m.id === page.messages[0].id)
			: -1;
	if (!prev || start < 1)
		return { username, list: page.messages, quoted: fresh, more: page.more, at, changedTo };
	const changed = new Map(page.changed.map((m) => [m.id, m]));
	const quoted = new Map([...prev.quoted].map(([id, m]) => [id, changed.get(id) ?? m]));
	for (const [id, m] of fresh) quoted.set(id, m);
	const older = prev.list.slice(0, start).map((m) => changed.get(m.id) ?? m);
	return {
		username,
		list: [...older, ...page.messages],
		quoted,
		more: prev.more,
		at,
		changedTo: Math.max(prev.changedTo, changedTo)
	};
}

/** Adds the page loaded from before message `before`; ignored if the list no longer starts there. */
export function addOlder(h: DmHistory, username: string, before: string, page: DmPage): DmHistory {
	if (h.username !== username || h.list[0]?.id !== before) return h;
	return {
		...h,
		list: [...page.messages, ...h.list],
		quoted: new Map([...page.quoted.map((m) => [m.id, m] as const), ...h.quoted]),
		more: page.more
	};
}

/** Of `photos` (newest first), the ones past the newest `max` bytes. */
export function pastBudget<T extends { size: number }>(photos: T[], max = SENDER_PHOTO_BYTES) {
	let bytes = 0;
	return photos.filter((p) => (bytes += p.size) > max);
}

/** Of `photos` (oldest first), as many as it takes to free `need` bytes. */
export function toFree<T extends { size: number }>(photos: T[], need: number) {
	let bytes = 0;
	return photos.filter((p) => bytes < need && (bytes += p.size));
}

/** Unread badge text. */
export const badge = (n: number) => (n > 99 ? '99+' : String(n));
