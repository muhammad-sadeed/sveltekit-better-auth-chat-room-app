import { ObjectId } from 'mongodb';
import { db, ensureIndexes } from './mongo.ts';
import { cleanName } from '#lib/chat/protocol.ts';
import { safeImage } from './social-pure.ts';
import { avatars } from './avatars.ts';

import { pairKey } from './social-pure.ts';

export { USERNAME, pairKey } from './social-pure.ts';

/** DMs kept per conversation; older ones are deleted on send. */
export const DM_KEEP = 20;

export const profiles = db.collection<{
	_id: string; // user id
	username: string;
	renames?: Date[];
	/** Last heartbeat from any open, visible tab. */
	lastSeen?: Date;
}>('profiles');
export const friendships = db.collection<{
	_id: string; // pairKey
	users: [string, string];
	from: string; // who sent the request
	status: 'pending' | 'accepted';
	createdAt: Date;
	/** userId → newest message from the other side that this user has seen. */
	read?: Record<string, Date>;
}>('friendships');
/** A renamed-away username, reserved for its previous owner until `until`. */
export const usernameHolds = db.collection<{ _id: string; userId: string; until: Date }>(
	'usernameHolds'
);
export const HOLD_DAYS = 30;
export const dms = db.collection<{
	_id?: ObjectId;
	conv: string; // pairKey
	from: string;
	text: string;
	ts: Date;
}>('dms');
/** One ringing or answered call per friend pair (see calls.remote.ts). */
export const calls = db.collection<{
	_id: string; // pairKey
	from: string; // caller
	to: string; // callee
	startedAt: Date;
	acceptedAt?: Date;
	/** Per-call random value: part of the P2P code, so each call gets a fresh room. */
	nonce: string;
	/** Set by endCall; the doc lingers briefly so the other side can tell "declined" from "no answer". */
	ended?: 'declined' | 'ended';
	/** Ring timeout until answered, then a cap for calls nobody hung up. TTL-deleted (lags; filter on it). */
	expiresAt: Date;
}>('calls');

// Idempotent; runs once per server instance. Awaited before claiming a username, so the
// unique index exists before any duplicate could slip in.
export const indexes = Promise.all([
	ensureIndexes(profiles, [{ key: { username: 1 }, unique: true }]),
	ensureIndexes(usernameHolds, [{ key: { until: 1 }, expireAfterSeconds: 0 }]),
	ensureIndexes(friendships, [{ key: { users: 1 } }]),
	ensureIndexes(dms, [{ key: { conv: 1, ts: -1, _id: -1 } }]),
	ensureIndexes(calls, [
		{ key: { expiresAt: 1 }, expireAfterSeconds: 0 },
		{ key: { to: 1 } },
		{ key: { from: 1 } }
	])
]);
indexes.catch(() => {}); // logged by ensureIndexes; awaited (and rethrown) where it matters

/** Names nobody can claim (look official). */
export const RESERVED = new Set([
	'admin',
	'administrator',
	'support',
	'help',
	'system',
	'mod',
	'moderator',
	'staff',
	'official',
	'p2pchat',
	'root'
]);

/** Newest first; _id breaks ties between messages in the same millisecond. */
export const NEWEST = { ts: -1, _id: -1 } as const;

/** True if `name` is held for a different user (TTL deletes lag, so check `until`). */
export async function heldByOther(name: string, userId: string) {
	const hold = await usernameHolds.findOne({ _id: name });
	return !!hold && hold.userId !== userId && hold.until > new Date();
}

/** What people in rooms see instead of a (non-unique) display name; null before a username is picked. */
export async function handleOf(userId: string) {
	const p = await profiles.findOne({ _id: userId }, { projection: { username: 1 } });
	return p ? `@${p.username}` : null;
}

/** Display names and avatars live on better-auth's user documents (_id is an ObjectId). */
export async function namesOf(ids: string[]) {
	const docs = await db
		.collection('user')
		.find(
			{ _id: { $in: ids.filter(ObjectId.isValid).map((id) => new ObjectId(id)) } },
			{ projection: { name: 1, image: 1 } }
		)
		.toArray();
	return new Map(
		docs.map((d) => [
			d._id.toString(),
			{ name: cleanName(d.name), image: safeImage(d.image, d._id.toString()) }
		])
	);
}

/** Keeps only the newest DM_KEEP messages of a conversation. */
export async function trimConversation(conv: string) {
	const keep = await dms
		.find({ conv }, { projection: { _id: 1 } })
		.sort(NEWEST)
		.limit(DM_KEEP)
		.toArray();
	if (keep.length === DM_KEEP)
		await dms.deleteMany({ conv, _id: { $nin: keep.map((d) => d._id!) } });
}

/** Removes everything social a user owns (account deletion). */
export async function deleteSocial(userId: string) {
	await Promise.all([
		profiles.deleteOne({ _id: userId }),
		avatars.deleteOne({ _id: userId }),
		usernameHolds.deleteMany({ userId }),
		friendships.deleteMany({ users: userId }),
		calls.deleteMany({ $or: [{ from: userId }, { to: userId }] }),
		// By conv id rather than current friendships, so DMs left by any race go too. Ids are hex.
		dms.deleteMany({ conv: { $regex: `(^|:)${userId.replace(/[^a-zA-Z0-9]/g, '')}(:|$)` } })
	]);
}

/** The other user's id, only if `name` exists and is an accepted friend of `me`. */
export async function friendOf(me: string, name: string) {
	const id = (await profiles.findOne({ username: name }, { projection: { _id: 1 } }))?._id;
	if (!id) return null;
	const f = await friendships.findOne(
		{ _id: pairKey(me, id), status: 'accepted' },
		{ projection: { _id: 1 } }
	);
	return f ? id : null;
}

/** Heartbeats come every 60s from visible tabs; a bit of slack for a late one. */
export const ONLINE_MS = 90_000;
