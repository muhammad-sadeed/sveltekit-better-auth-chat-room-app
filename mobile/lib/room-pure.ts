// What room.ts decides, without anything native, so `bun test` can run it.
import type { ChatMessage, Reaction, Ticket, WireReaction } from '#src/chat/protocol.ts';
import { setReaction } from '#src/chat/protocol.ts';

/**
 * connecting: joining, or back in the room and finding the others again. waiting: nobody came yet.
 * left: everyone left. dropped: lost the others without a goodbye. gone: the server deleted the room
 * (nobody new can join; `Room.gone` stays true while people are still here).
 */
export type RoomStatus =
	'connecting' | 'waiting' | 'connected' | 'left' | 'dropped' | 'offline' | 'gone' | 'failed';

export function roomStatus(s: {
	failed: boolean;
	/** Null: no relay answered yet. */
	online: boolean | null;
	people: number;
	/** Just joined again, not everyone is back yet. */
	settling: boolean;
	gone: boolean;
	dropped: boolean;
	hadPeople: boolean;
}): RoomStatus {
	if (s.failed) return 'failed';
	if (s.online === false) return 'offline';
	if (s.people) return 'connected';
	if (s.gone) return 'gone';
	if (s.dropped) return 'dropped';
	if (s.online === null || s.settling) return 'connecting';
	return s.hadPeople ? 'left' : 'waiting';
}

/** Same words and dot colors as the website's room header. */
export function statusLabel(
	status: RoomStatus,
	people: number
): { tone: 'live' | 'pending' | 'idle' | 'error'; label: string } {
	switch (status) {
		case 'failed':
			return { tone: 'error', label: "Couldn't join this room" };
		case 'offline':
			return { tone: 'error', label: 'Offline, waiting for the network' };
		case 'connecting':
			return { tone: 'pending', label: 'Connecting' };
		case 'dropped':
			return { tone: 'pending', label: 'Connection dropped. Reconnecting' };
		case 'connected':
			return { tone: 'live', label: `${people} ${people === 1 ? 'person' : 'people'} here` };
		case 'gone':
			return { tone: 'idle', label: 'Room closed' };
		case 'left':
			return { tone: 'idle', label: 'Everyone left. Waiting for peers' };
		case 'waiting':
			return { tone: 'idle', label: 'Waiting for others to join' };
	}
}

/** When a ticket ends (server time); 0 if unreadable. */
export function ticketEnds(ticket: Ticket): number {
	try {
		return Number((JSON.parse(ticket.payload) as { exp?: unknown }).exp) || 0;
	} catch {
		return 0;
	}
}

/** Halfway through a ticket's life: 12 h for rooms, 5 min for calls. Bounded, as the phone's clock may be wrong. */
export const refreshTicketIn = (ticket: Ticket, now: number) =>
	Math.min(12 * 3600_000, Math.max(4 * 60_000, (ticketEnds(ticket) - now) / 2));

/** Loudness (0–1) between two readings of a connection's audio counters. */
export function loudness(
	was: { energy: number; seconds: number } | undefined,
	is: { energy: number; seconds: number }
): number {
	const seconds = is.seconds - (was?.seconds ?? 0);
	return was && seconds > 0 ? Math.sqrt(Math.max(0, is.energy - was.energy) / seconds) : 0;
}

/** Pictures to let go, oldest first, so that the rest fits in `max` bytes. */
export function picturesToDrop(
	messages: ChatMessage[],
	size: (url: string) => number,
	max: number
) {
	const kept = messages.filter((m) => m.image?.url);
	let total = kept.reduce((sum, m) => sum + size(m.image!.url), 0);
	const drop: ChatMessage[] = [];
	for (const m of kept) {
		// Never the newest: it's what someone is looking at.
		if (total <= max || drop.length === kept.length - 1) break;
		total -= size(m.image!.url);
		drop.push(m);
	}
	return drop;
}

/** The list with some people's reactions taken away; the same objects where nothing changed. */
export function dropReactions(messages: ChatMessage[], gone: (who: string) => boolean) {
	let changed = false;
	const next = messages.map((m) => {
		let { reactions } = m;
		for (const [emoji, who] of Object.entries(reactions ?? {}) as [Reaction, string[]][])
			for (const id of who.filter(gone)) reactions = setReaction(reactions, id, emoji, false);
		if (reactions === m.reactions) return m;
		changed = true;
		return { ...m, reactions };
	});
	return changed ? next : messages;
}

/** My newest reactions, to repeat to someone who dropped them when I was away for a moment. */
export function myReactions(messages: ChatMessage[], max: number): WireReaction[] {
	return messages
		.flatMap((m) =>
			(Object.entries(m.reactions ?? {}) as [Reaction, string[]][])
				.filter(([, who]) => who.includes(''))
				.map(([emoji]) => ({ id: m.id, emoji, on: true }))
		)
		.slice(-max);
}

/** What to tell someone whose microphone didn't start: same words as the website. */
export function micError(name: unknown): string {
	if (name === 'NotAllowedError' || name === 'SecurityError')
		return 'Microphone access was denied.';
	if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone found.';
	return "Couldn't start the microphone.";
}
