import { createHmac } from 'node:crypto';

/**
 * P2P room code for a friend pair's calls. Secret-derived (unguessable without the server secret)
 * and lowercase with a `dm-` prefix, so it can never match ROOM_CODE (room pages can't open it).
 */
export function callCode(secret: string, pair: string, nonce: string) {
	return (
		'dm-' + createHmac('sha256', secret).update(`call:${pair}:${nonce}`).digest('hex').slice(0, 32)
	);
}

/** Unanswered rings stop after this long. */
export const RING_MS = 45_000;
/** How long "declined"/"ended" stays visible to the other side's poll. */
export const ENDED_MS = 10_000;
/** Call tickets are only checked when a peer joins; short so an old one can't join a later call. */
export const CALL_TICKET_MS = 10 * 60_000;
/** Answered calls are forgotten after this long if nobody hung up (closed tabs, crashes). */
export const CALL_MAX_MS = 6 * 3600 * 1000;
