import { command, query, getRequestEvent } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { BETTER_AUTH_SECRET } from '$app/env/private';
import { rateLimit } from '#lib/server/ratelimit.ts';
import { ticketSigner } from '#lib/server/rooms.ts';
import { iceServersFor, roomKeyOf } from '#lib/server/ice.ts';
import { callCode, CALL_MAX_MS, CALL_TICKET_MS, ENDED_MS, RING_MS } from '#lib/server/call-code.ts';
import { calls, friendOf, namesOf, pairKey, profiles } from '#lib/server/social.ts';
import { username } from '#lib/server/social-pure.ts';

// 1:1 voice calls between friends. The server only rings and hands out keys/tickets; audio goes
// peer to peer (trystero) in a room whose code only the two friends can get.

function requireUser() {
	const { locals } = getRequestEvent();
	if (!locals.user) error(401, 'Not signed in');
	return locals.user;
}

/** The friend's id + the pair key, or 404 (not a friend, or no such user). */
async function friendPair(me: string, name: string) {
	const other = await friendOf(me, name);
	if (!other) error(404, 'Not friends');
	return { other, pair: pairKey(me, other) };
}

/** Not ended and not expired (TTL deletes lag). */
const live = () => ({ ended: { $exists: false }, expiresAt: { $gt: new Date() } });
const later = (ms: number) => new Date(Date.now() + ms);

function isDuplicate(e: unknown) {
	return !!e && typeof e === 'object' && 'code' in e && e.code === 11000;
}

/** Answers the friend's live, unanswered ring to me. True if there was one. */
async function answer(pair: string, me: string) {
	const res = await calls.updateOne(
		{ _id: pair, to: me, acceptedAt: { $exists: false }, ...live() },
		{ $set: { acceptedAt: new Date(), expiresAt: later(CALL_MAX_MS) } }
	);
	return res.modifiedCount > 0;
}

/**
 * Rings a friend. If they're already ringing me (or start to at the same moment), this answers
 * instead (`joined: true`). Never replaces a live answered call.
 */
export const startCall = command(username, async (name) => {
	const user = requireUser();
	await rateLimit(`call:${user.id}`, 20, 600);
	const { other, pair } = await friendPair(user.id, name);
	if (await answer(pair, user.id)) return { joined: true };
	// One outgoing ring at a time (answered calls elsewhere are left alone).
	await calls.deleteMany({ from: user.id, _id: { $ne: pair }, acceptedAt: { $exists: false } });
	const now = new Date();
	try {
		// Takes the slot only if it's free: no doc, an expired/ended one, or my own unanswered ring.
		// Otherwise the filter misses and the upsert's insert hits the duplicate _id.
		await calls.updateOne(
			{
				_id: pair,
				$or: [
					{ expiresAt: { $lte: now } },
					{ ended: { $exists: true } },
					{ from: user.id, acceptedAt: { $exists: false } }
				]
			},
			{
				$set: {
					from: user.id,
					to: other,
					startedAt: now,
					nonce: crypto.randomUUID(),
					expiresAt: later(RING_MS)
				},
				$unset: { acceptedAt: '', ended: '' }
			},
			{ upsert: true }
		);
		return { joined: false };
	} catch (e) {
		if (!isDuplicate(e)) throw e;
	}
	// Their ring got there first (mutual call), or we're already in an answered call.
	if (await answer(pair, user.id)) return { joined: true };
	if (await calls.findOne({ _id: pair, acceptedAt: { $exists: true }, ...live() }))
		return { joined: true };
	error(409, 'Try again');
});

/** Answers a friend's ring. 404 if it already ended, expired or was answered elsewhere. */
export const acceptCall = command(username, async (name) => {
	const user = requireUser();
	await rateLimit(`callact:${user.id}`, 60, 600);
	const { pair } = await friendPair(user.id, name);
	if (!(await answer(pair, user.id))) error(404, 'That call has ended');
});

/** Hang up, cancel or decline: ends the call for both sides. */
export const endCall = command(username, async (name) => {
	const user = requireUser();
	await rateLimit(`callact:${user.id}`, 60, 600);
	const other = await friendOf(user.id, name);
	if (!other) return;
	const pair = pairKey(user.id, other);
	const doc = await calls.findOne({ _id: pair, ...live() });
	if (!doc) return;
	// Kept briefly (not deleted) so the caller's poll can say "Declined" rather than "No answer".
	const declined = doc.to === user.id && !doc.acceptedAt;
	await calls.updateOne(
		{ _id: pair, nonce: doc.nonce, ended: { $exists: false } },
		{ $set: { ended: declined ? 'declined' : 'ended', expiresAt: later(ENDED_MS) } }
	);
});

/**
 * Everything needed to join this call's P2P room, with a short-lived ticket bound to this peer id.
 * Only once the call is answered, so neither side hears the other before Accept.
 */
export const callTicket = command(
	z.object({ username, peerId: z.string().min(1).max(64) }),
	async ({ username: name, peerId }) => {
		const user = requireUser();
		await rateLimit(`ticket:${user.id}`, 60, 600);
		const { other, pair } = await friendPair(user.id, name);
		const doc = await calls.findOne({ _id: pair, acceptedAt: { $exists: true }, ...live() });
		if (!doc) error(404, 'That call has ended');
		const code = callCode(BETTER_AUTH_SECRET, pair, doc.nonce);
		return {
			code,
			roomKey: roomKeyOf(code),
			iceServers: iceServersFor(user.id),
			ticketKey: ticketSigner.publicKey,
			ticket: ticketSigner.sign({
				code,
				peerId,
				userId: user.id,
				name: user.name,
				exp: Date.now() + CALL_TICKET_MS
			}),
			me: { name: user.name },
			/** Only this user's peers count in the call (not my own other devices). */
			onlyUser: other
		};
	}
);

/** My call with this friend: 'ringing' | 'accepted' | 'declined' | 'ended' | null (none / no answer). */
export const callState = query(username, async (name) => {
	const user = requireUser();
	await rateLimit(`callq:${user.id}`, 120, 60);
	const { pair } = await friendPair(user.id, name);
	const doc = await calls.findOne(
		{ _id: pair, expiresAt: { $gt: new Date() } },
		{ projection: { acceptedAt: 1, ended: 1 } }
	);
	if (!doc) return null;
	return doc.ended ?? (doc.acceptedAt ? 'accepted' : 'ringing');
});

/** Newest unanswered ring for me, from anyone. Polled by the root layout; null when signed out. */
export const incomingCall = query(async () => {
	const { locals } = getRequestEvent();
	if (!locals.user) return null;
	await rateLimit(`callq:${locals.user.id}`, 120, 60);
	const ring = await calls.findOne(
		{ to: locals.user.id, acceptedAt: { $exists: false }, ...live() },
		{ sort: { startedAt: -1 } }
	);
	if (!ring) return null;
	const [names, profile] = await Promise.all([
		namesOf([ring.from]),
		profiles.findOne({ _id: ring.from }, { projection: { username: 1 } })
	]);
	if (!profile) return null;
	return {
		username: profile.username,
		name: names.get(ring.from)?.name ?? profile.username,
		image: names.get(ring.from)?.image ?? null,
		startedAt: ring.startedAt.getTime()
	};
});
