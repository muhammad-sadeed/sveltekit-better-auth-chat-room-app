/**
 * Pure helpers for the P2P wire protocol. Everything arriving from a peer is untrusted.
 * Kept free of Svelte runes so `bun test` can import it.
 */

export const MAX_TEXT = 4000;
export const MAX_NAME = 40;
export const MAX_MESSAGES = 500;
/** How many past messages we hand a peer that joins late. */
export const MAX_HISTORY = 100;
/** Largest image a peer may send us (bytes). Checked before the transfer is accepted. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export type ChatMessage = {
	/** Local render key, never peer-supplied (collisions would crash the keyed {#each}). */
	key: string;
	/** Wire id, used only to dedupe messages that reach us more than once. */
	id: string;
	/** trystero peer id of the sender; '' for our own messages. */
	from: string;
	name: string;
	text: string;
	ts: number;
	mine: boolean;
	/** Id of the message this replies to. Only the id travels; the quote is looked up locally. */
	re?: string;
	/** Came from another peer's history, so the name is as reported by that peer. */
	relayed: boolean;
	/** Image message: a local blob: URL (never a peer-supplied URL) and its size for layout. */
	image?: { url: string; w: number; h: number };
	/** Our own message still being delivered. */
	pending?: boolean;
	/** Lives on the message, so it goes when the message is trimmed. */
	reactions?: Reactions;
};

/** The only emoji ever shown as reactions; peer text is never used. */
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🎉'] as const;
export type Reaction = (typeof REACTIONS)[number];
/** Who reacted with what: trystero peer ids, '' for me. */
export type Reactions = Partial<Record<Reaction, string[]>>;
export type WireReaction = { id: string; emoji: Reaction; on: boolean };

export type WireImageMeta = { id: string; ts: number; w: number; h: number; re?: string };

export type WireChat = { id: string; text: string; ts: number; re?: string };
export type WireHistoryItem = WireChat & { name: string };
export type Ticket = { payload: string; sig: string };
export type TicketPayload = {
	code: string;
	peerId: string;
	userId: string;
	name: string;
	exp: number;
};

const ID_RE = /^[\w-]{1,64}$/;

export function cleanText(v: unknown): string | null {
	if (typeof v !== 'string') return null;
	const t = v.slice(0, MAX_TEXT);
	return t.trim() ? t : null;
}

export function cleanName(v: unknown): string {
	// Strip control/format chars (bidi overrides could make one name render as another).
	const s = typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]/gu, '') : '';
	return s.trim().slice(0, MAX_NAME) || 'Unknown';
}

/** crypto.randomUUID only exists in secure contexts (breaks on http://<LAN-IP> during testing). */
export function newId(): string {
	if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
		b.toString(16).padStart(2, '0')
	).join('');
}

/** Per-key fixed-window gate: returns false once `key` exceeds `max` calls in `windowMs`. */
export function makeRateGate(max: number, windowMs: number) {
	const hits = new Map<string, { start: number; count: number }>();
	return (key: string, now = Date.now()) => {
		// Peers come and go; drop stale entries so a long-open tab doesn't grow this forever.
		if (hits.size > 256) for (const [k, v] of hits) if (now - v.start >= windowMs) hits.delete(k);
		const h = hits.get(key);
		if (!h || now - h.start >= windowMs) {
			hits.set(key, { start: now, count: 1 });
			return true;
		}
		return ++h.count <= max;
	};
}

/** Voice announcement from a peer: booleans only, anything else is dropped. */
export type WireVoice = { on: boolean; muted: boolean };
export function parseVoice(v: unknown): WireVoice | null {
	const o = (v ?? {}) as { on?: unknown; muted?: unknown };
	if (typeof o.on !== 'boolean' || typeof o.muted !== 'boolean') return null;
	return { on: o.on, muted: o.muted };
}

export function parseReaction(v: unknown): WireReaction | null {
	const o = (v ?? {}) as { id?: unknown; emoji?: unknown; on?: unknown };
	const id = cleanId(o.id);
	const emoji = REACTIONS.find((e) => e === o.emoji);
	if (!id || !emoji || typeof o.on !== 'boolean') return null;
	return { id, emoji, on: o.on };
}

/** Adds or removes one person's reaction (one entry per person per emoji); undefined once none are left. */
export function setReaction(
	reactions: Reactions | undefined,
	who: string,
	emoji: Reaction,
	on: boolean
): Reactions | undefined {
	const next: Reactions = { ...reactions };
	const ids = (next[emoji] ?? []).filter((id) => id !== who);
	if (on) ids.push(who);
	if (ids.length) next[emoji] = ids;
	else delete next[emoji];
	return Object.keys(next).length ? next : undefined;
}

/** People I blocked, with their usernames as they were then. */
export type Blocked = { id: string; username: string | null }[];

/** `id` is known once a ticket with that name was verified (it may be an old username); else the name decides. */
export function hidesName(blocked: Blocked, name: string, id?: string): boolean {
	return blocked.some((b) => (id ? b.id === id : b.username === name.slice(1)));
}

export function typingLabel(names: string[]): string {
	if (!names.length) return '';
	if (names.length === 1) return `${names[0]} is typing`;
	if (names.length === 2) return `${names[0]} and ${names[1]} are typing`;
	return 'Several people are typing';
}

/** Clamp peer clocks: never in the future, never before the epoch. */
export function cleanTs(v: unknown, now = Date.now()): number {
	const n = Number(v);
	return Number.isFinite(n) && n > 0 ? Math.min(n, now) : now;
}

export function cleanId(v: unknown): string | null {
	return typeof v === 'string' && ID_RE.test(v) ? v : null;
}

/** The optional reply target of a wire message: a clean id, or nothing. */
export function parseRe(v: unknown): { re?: string } {
	const re = cleanId(v);
	return re ? { re } : {};
}

// "@" + username, not inside an email address, a path or a longer word.
const BEFORE = String.raw`(?<![\p{L}\p{M}\p{N}_.+/@-])@`;
const AFTER = String.raw`(?![\p{L}\p{M}\p{N}_@-]|\.[\p{L}\p{N}])`;
const MENTION = new RegExp(`${BEFORE}([a-z0-9_]{3,20})${AFTER}`, 'giu');
/** Highlighted per message; any beyond stay plain text. */
const MAX_MENTIONS = 20;

/** A piece of message text; `mention` is the lowercase username when the piece is an @mention. */
export type Segment = { text: string; mention?: string };

export function splitMentions(text: string): Segment[] {
	const out: Segment[] = [];
	let end = 0;
	let count = 0;
	for (const m of text.matchAll(MENTION)) {
		if (++count > MAX_MENTIONS) break;
		if (m.index > end) out.push({ text: text.slice(end, m.index) });
		out.push({ text: m[0], mention: m[1].toLowerCase() });
		end = m.index + m[0].length;
	}
	if (end < text.length) out.push({ text: text.slice(end) });
	return out;
}

/** `handle` is a room name, "@sara". */
export function mentions(text: string, handle: string): boolean {
	const user = handle.replace(/^@/, '').toLowerCase();
	// A regex for this one name: no segments, and no walking everyone else's mentions.
	return /^[a-z0-9_]{3,20}$/.test(user) && new RegExp(BEFORE + user + AFTER, 'iu').test(text);
}

/** The "@que" being typed right before the caret, if any. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
	if (/^[a-z0-9_]/i.test(text.slice(caret))) return null; // editing inside a name
	const m = /(?<![\p{L}\p{M}\p{N}_.+/@-])@([a-z0-9_]{0,20})$/iu.exec(text.slice(0, caret));
	return m ? { start: m.index, query: m[1].toLowerCase() } : null;
}

/**
 * Identifies an image by its magic bytes; never trust a peer's declared type.
 * Only raster formats: SVG can carry scripts and is never accepted.
 */
export function sniffImage(b: Uint8Array): ImageType | null {
	const at = (i: number, ...v: number[]) => v.every((x, j) => b[i + j] === x);
	if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
	if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
	if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
	if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
	return null;
}

/** Display size hint from a peer: only used for layout, so clamp to something sane. */
export function cleanDim(v: unknown): number {
	const n = Math.round(Number(v));
	return Number.isFinite(n) && n >= 1 ? Math.min(n, 10_000) : 1;
}

export function parseImageMeta(v: unknown, now = Date.now()): WireImageMeta | null {
	if (!v || typeof v !== 'object') return null;
	const o = v as Record<string, unknown>;
	const id = cleanId(o.id);
	if (!id) return null;
	return { id, ts: cleanTs(o.ts, now), w: cleanDim(o.w), h: cleanDim(o.h), ...parseRe(o.re) };
}

/** Parses one history item; returns null if it's junk. */
export function parseHistoryItem(v: unknown, now = Date.now()): WireHistoryItem | null {
	if (!v || typeof v !== 'object') return null;
	const o = v as Record<string, unknown>;
	const id = cleanId(o.id);
	const text = cleanText(o.text);
	if (!id || !text) return null;
	return { id, text, name: cleanName(o.name), ts: cleanTs(o.ts, now), ...parseRe(o.re) };
}

/** Appends messages not yet seen, keeps chronological order and the size cap. */
export function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[], seen: Set<string>) {
	const batch = new Set<string>(); // the same id twice in one batch: first wins
	const fresh = incoming.filter((m) => !seen.has(m.id) && !batch.has(m.id) && batch.add(m.id));
	if (!fresh.length) return existing;
	for (const m of fresh) seen.add(m.id);
	const merged = [...existing, ...fresh].sort((a, b) => a.ts - b.ts).slice(-MAX_MESSAGES);
	// Keep the dedupe set bounded. An evicted id coming back is older than everything kept, so it gets trimmed again.
	if (seen.size > MAX_MESSAGES * 2) {
		seen.clear();
		for (const m of merged) seen.add(m.id);
	}
	return merged;
}

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * Checks a server-signed ticket against the peer that sent it.
 * Binding to `peerId` stops someone in the room replaying another person's ticket.
 * Returns the verified display name, or null.
 */
export async function verifyTicket(
	publicKey: JsonWebKey,
	ticket: unknown,
	expect: { code: string; peerId: string },
	now = Date.now()
): Promise<string | null> {
	return (await verifyTicketUser(publicKey, ticket, expect, now))?.name ?? null;
}

/** Like verifyTicket, but also returns the signed user id. */
export async function verifyTicketUser(
	publicKey: JsonWebKey,
	ticket: unknown,
	expect: { code: string; peerId: string },
	now = Date.now()
): Promise<{ name: string; userId: string } | null> {
	try {
		const t = ticket as Ticket;
		if (typeof t?.payload !== 'string' || typeof t?.sig !== 'string') return null;
		const key = await crypto.subtle.importKey('jwk', publicKey, { name: 'Ed25519' }, false, [
			'verify'
		]);
		const ok = await crypto.subtle.verify(
			{ name: 'Ed25519' },
			key,
			b64(t.sig),
			new TextEncoder().encode(t.payload)
		);
		if (!ok) return null;
		const p = JSON.parse(t.payload) as TicketPayload;
		if (p.code !== expect.code || p.peerId !== expect.peerId || !(p.exp > now)) return null;
		return { name: cleanName(p.name), userId: String(p.userId) };
	} catch {
		// Bad base64/JSON, or a runtime without Ed25519 WebCrypto: treat as unverified.
		return null;
	}
}
