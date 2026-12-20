import { createHmac } from 'node:crypto';

/**
 * A user's poke inbox: the Nostr topic their tabs subscribe to (see `chat/inbox.svelte.ts`).
 * Secret-derived, so only the user and friends the server handed it to can address it; `seed` is
 * per user and rotated on unfriend, so an ex-friend's copy goes dead. Pokes carry no data, so
 * knowing a topic only lets someone trigger refetches (and see when pokes happen).
 */
export function inboxTopic(secret: string, userId: string, seed: string) {
	return createHmac('sha256', secret).update(`inbox:${userId}:${seed}`).digest('hex').slice(0, 32);
}
