import { command, query, getRequestEvent } from '$app/server';
import { error } from '@sveltejs/kit';
import type { Collection } from 'mongodb';
import { z } from 'zod';
import { BETTER_AUTH_SECRET } from '$app/env/private';
import { rateLimit } from '#lib/server/ratelimit.ts';
import { ticketSigner } from '#lib/server/rooms.ts';
import { iceServersFor, roomKeyOf } from '#lib/server/ice.ts';
import { callCode, CALL_MAX_MS, CALL_TICKET_MS, ENDED_MS, RING_MS } from '#lib/server/call-code.ts';
import { calls, friendOf, namesOf, pairKey, profiles } from '#lib/server/social.ts';
import { username } from '#lib/server/social-pure.ts';
import { topicOf } from '#lib/server/inbox-db.ts';
import { deliver, inBackground } from '#lib/server/push.ts';

// 1:1 voice calls between friends. The server only rings and hands out keys/tickets; audio goes
// peer to peer (trystero) in a room whose code only the two friends can get.

type User = { id: string; name: string };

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

/** The friend's poke inbox, returned by every call change so the client can poke them. */
const inboxOf = (id: string) => topicOf(id).catch(() => null);

/** Not ended and not expired (TTL deletes lag). */
const live = () => ({ ended: { $exists: false }, expiresAt: { $gt: new Date() } });
const unanswered = { acceptedAt: { $exists: false } };
const later = (ms: number) => new Date(Date.now() + ms);

function isDuplicate(e: unknown) {
	return !!e && typeof e === 'object' && 'code' in e && e.code === 11000;
}

/** Answers the friend's live, unanswered ring to me. True if there was one. */
async function answer(pair: string, me: string) {
	const doc = await calls.findOneAndUpdate(
		{ _id: pair, to: me, ...unanswered, ...live() },
		{ $set: { acceptedAt: new Date(), expiresAt: later(CALL_MAX_MS) } }
	);
	if (doc) notifyOver(doc, 'callover'); // my other devices stop showing the ring
	return !!doc;
}

/** Ends a live call for both sides: hang up, cancel or decline. In one step, so an answer can't slip in. */
async function end(filter: { _id: string } & Partial<typeof unanswered>, me: User) {
	const declined = { $and: [{ $eq: ['$to', me.id] }, { $not: ['$acceptedAt'] }] };
	const doc = await calls.findOneAndUpdate({ ...filter, ...live() }, [
		{
			$set: {
				ended: { $cond: [declined, 'declined', 'ended'] },
				// Kept briefly (not deleted) so the caller's poll can say "Declined" rather than "No answer".
				expiresAt: later(ENDED_MS)
			}
		}
	]);
	if (doc && !doc.acceptedAt) notifyOver(doc, doc.to === me.id ? 'callover' : 'missed', me.name);
	return !!doc;
}

type Call = typeof calls extends Collection<infer T> ? T : never;

/**
 * Notifications for a ring that's over: "Missed call", or (answered, declined) the browsers that show
 * the ring take it down. While the ring is still being sent (no `rung`), ring() does this after it, so
 * that the ring can't arrive last and stay.
 */
function notifyOver(call: Call, kind: 'missed' | 'callover', callerName = '') {
	const { from, to, startedAt, rung } = call;
	if (!rung) return;
	const only = kind === 'callover' ? rung : undefined;
	inBackground(() =>
		deliver(to, kind, { id: from, name: callerName }, { at: startedAt.getTime() + 1, only })
	);
}

/** Notifies the callee's browsers of a new ring, then of how it went if nobody else does. */
function ring(call: Call, callerName: string) {
	const { _id, nonce, from, to, startedAt } = call;
	const until = startedAt.getTime() + RING_MS - 1000; // before the TTL can delete the call
	inBackground(async () => {
		const at = startedAt.getTime();
		const rung = await deliver(to, 'call', { id: from, name: callerName }, { at });
		if (!rung) return; // nobody to tell: don't keep the function waiting
		const over = (kind: 'missed' | 'callover') => notifyOver({ ...call, rung }, kind, callerName);
		const now = await calls.findOneAndUpdate(
			{ _id, nonce },
			{ $set: { rung } },
			{ returnDocument: 'after' }
		);
		if (now?.ended === 'ended' && !now.acceptedAt) return over('missed');
		if (!now || now.ended || now.acceptedAt) return over('callover');
		await new Promise((r) => setTimeout(r, until - Date.now()));
		// Runs out here, so it can't be answered after "Missed call".
		const { modifiedCount } = await calls.updateOne(
			{ _id, nonce, ...unanswered, ended: { $exists: false } },
			{ $set: { expiresAt: new Date() } }
		);
		if (modifiedCount) over('missed');
		else if (!(await calls.findOne({ _id, nonce }))) over('callover'); // e.g. unfriended meanwhile
	});
}

/**
 * Rings a friend. If they're already ringing me (or start to at the same moment), this answers
 * instead (`joined: true`). Never replaces a live answered call.
 */
export const startCall = command(username, async (name) => {
	const user = requireUser();
	await rateLimit(`call:${user.id}`, 20, 600);
	const { other, pair } = await friendPair(user.id, name);
	const theirs = inboxOf(other); // read alongside the call writes
	const done = async (joined: boolean) => ({ joined, inbox: await theirs });
	if (await answer(pair, user.id)) return done(true);
	// One outgoing ring at a time (answered calls elsewhere are left alone).
	const rings = calls.find({ from: user.id, _id: { $ne: pair }, ...unanswered, ...live() });
	for (const { _id } of await rings.toArray()) await end({ _id, ...unanswered }, user);
	const now = new Date();
	const fresh = {
		from: user.id,
		to: other,
		startedAt: now,
		nonce: crypto.randomUUID(),
		expiresAt: later(RING_MS)
	};
	try {
		// Takes the slot only if it's free: no doc, an expired/ended one, or my own unanswered ring.
		// Otherwise the filter misses and the upsert's insert hits the duplicate _id.
		await calls.updateOne(
			{
				_id: pair,
				$or: [
					{ expiresAt: { $lte: now } },
					{ ended: { $exists: true } },
					{ from: user.id, ...unanswered }
				]
			},
			{ $set: fresh, $unset: { acceptedAt: '', ended: '', rung: '' } },
			{ upsert: true }
		);
		// Unfriended or blocked since the check above: don't leave a ring behind.
		if (!(await friendOf(user.id, name))) {
			await calls.deleteOne({ _id: pair, nonce: fresh.nonce });
			error(404, 'Not friends');
		}
		ring({ _id: pair, ...fresh }, user.name);
		return done(false);
	} catch (e) {
		if (!isDuplicate(e)) throw e;
	}
	// Their ring got there first (mutual call), or we're already in an answered call.
	if (await answer(pair, user.id)) return done(true);
	if (await calls.findOne({ _id: pair, acceptedAt: { $exists: true }, ...live() }))
		return done(true);
	error(409, 'Try again');
});

/** Answers a friend's ring. 404 if it already ended, expired or was answered elsewhere. */
export const acceptCall = command(username, async (name) => {
	const user = requireUser();
	await rateLimit(`callact:${user.id}`, 60, 600);
	const { other, pair } = await friendPair(user.id, name);
	if (!(await answer(pair, user.id))) error(404, 'That call has ended');
	return { inbox: await inboxOf(other) };
});

/** Hang up, cancel or decline: ends the call for both sides. */
export const endCall = command(username, async (name) => {
	const user = requireUser();
	await rateLimit(`callact:${user.id}`, 60, 600);
	const other = await friendOf(user.id, name);
	if (!other) return null;
	if (!(await end({ _id: pairKey(user.id, other) }, user))) return null;
	return { inbox: await inboxOf(other) };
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
			iceServers: iceServersFor(),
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
	await rateLimit(`callq:${user.id}`, 300, 60);
	const { pair } = await friendPair(user.id, name);
	const doc = await calls.findOne(
		{ _id: pair, expiresAt: { $gt: new Date() } },
		{ projection: { acceptedAt: 1, ended: 1 } }
	);
	if (!doc) return null;
	return doc.ended ?? (doc.acceptedAt ? 'accepted' : 'ringing');
});

/**
 * Newest unanswered ring for me, from anyone, plus my current inbox topic (it rotates on unfriend;
 * open tabs pick the new one up here). Polled by the root layout; null when signed out.
 * Limit has headroom for poke-triggered refetches (coalesced to one per 2s).
 */
export const incomingCall = query(async () => {
	const { locals } = getRequestEvent();
	if (!locals.user) return null;
	await rateLimit(`callq:${locals.user.id}`, 300, 60);
	const [ring, inbox] = await Promise.all([
		calls.findOne(
			{ to: locals.user.id, acceptedAt: { $exists: false }, ...live() },
			{ sort: { startedAt: -1 } }
		),
		topicOf(locals.user.id)
	]);
	return { inbox, ring: ring && (await ringFrom(ring)) };
});

/**
 * Why did the ring from this friend disappear from my incoming list? 'missed' only if it ran out
 * unanswered or the caller cancelled before anyone answered; answered/declined (on any of my
 * devices), unfriended, and signed-out all give null, so no false "Missed call".
 */
export const ringOutcome = command(z.object({ username, startedAt: z.number() }), async (a) => {
	const user = requireUser();
	await rateLimit(`callq:${user.id}`, 300, 60);
	const { pair } = await friendPair(user.id, a.username);
	const doc = await calls.findOne({ _id: pair, to: user.id });
	// Same ring (not a newer one from the same friend).
	if (doc && doc.startedAt.getTime() === a.startedAt) {
		if (doc.acceptedAt || doc.ended === 'declined') return null;
		return doc.ended === 'ended' || doc.expiresAt <= new Date() ? 'missed' : null;
	}
	// Gone already (TTL): a ring that old ran out; younger ones were deleted by an unfriend.
	return !doc && Date.now() - a.startedAt > RING_MS ? ('missed' as const) : null;
});

async function ringFrom(ring: { from: string; startedAt: Date }) {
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
}
