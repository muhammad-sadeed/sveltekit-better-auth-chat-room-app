import { ObjectId, type WithId } from 'mongodb';
import { client, db, ensureIndexes } from './mongo.ts';
import { DM_KEEP, PHOTO_KEEP, pastBudget } from '#lib/chat/dm.ts';
import { cleanName } from '#lib/chat/protocol.ts';
import { safeImage } from './social-pure.ts';
import { avatars } from './avatars.ts';
import { dmPhotos, type readPhoto } from './dm-photos.ts';
import { pushDeleted, pushSubs } from './push.ts';

import { pairKey } from './social-pure.ts';

export { USERNAME, pairKey } from './social-pure.ts';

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
export type Dm = {
	_id?: ObjectId;
	conv: string; // pairKey
	from: string;
	text: string;
	ts: Date;
	// Absent on messages from before replies, reactions, photos and deletion.
	re?: ObjectId;
	/** `id` goes when the photo makes room for newer ones. */
	photo?: { id?: string; w: number; h: number };
	/** Deleted by its author: only the place is kept. */
	deleted?: true;
	/** emoji → user ids */
	reactions?: Record<string, string[]>;
	/** Last reaction or deletion, so tabs that have it loaded hear about it (dmThread `changed`). */
	changedAt?: Date;
};
export const dms = db.collection<Dm>('dms');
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
	/** Push subscriptions (ids) that got the ring; absent while it's still being sent. */
	rung?: string[];
	/** Ring timeout until answered, then a cap for calls nobody hung up. TTL-deleted (lags; filter on it). */
	expiresAt: Date;
}>('calls');

// Idempotent; runs once per server instance. Awaited before claiming a username, so the
// unique index exists before any duplicate could slip in.
export const indexes = Promise.all([
	ensureIndexes(profiles, [{ key: { username: 1 }, unique: true }]),
	ensureIndexes(usernameHolds, [{ key: { until: 1 }, expireAfterSeconds: 0 }]),
	ensureIndexes(friendships, [{ key: { users: 1 } }]),
	ensureIndexes(dms, [
		{ key: { conv: 1, ts: -1, _id: -1 } },
		{ key: { conv: 1, from: 1, ts: -1, deleted: 1 } }, // unread counts
		{
			key: { conv: 1, changedAt: -1 },
			partialFilterExpression: { changedAt: { $exists: true } }
		}
	]),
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

/**
 * Keeps only the newest DM_KEEP messages of a conversation (and their photos). Deletes what is
 * past them right now, so messages arriving meanwhile are never touched.
 */
export async function trimConversation(conv: string) {
	const old = await dms
		.find({ conv }, { projection: { _id: 1 } })
		.sort(NEWEST)
		.skip(DM_KEEP)
		.toArray();
	if (!old.length) return;
	const ids = old.map((d) => d._id!);
	await Promise.all([
		dms.deleteMany({ _id: { $in: ids } }),
		dmPhotos.deleteMany({ conv, msg: { $in: ids } })
	]);
}

/** Stores a message; a photo together with it or not at all. */
export async function storeDm(m: WithId<Dm>, photo?: Awaited<ReturnType<typeof readPhoto>>) {
	if (!photo) return void (await dms.insertOne(m));
	const { conv, from, ts: createdAt } = m;
	const doc = { _id: m.photo!.id!, conv, msg: m._id, from, createdAt, ...photo };
	await client.withSession((session) =>
		session.withTransaction(
			async () => {
				await dmPhotos.insertOne(doc, { session });
				await dms.insertOne(m, { session });
			},
			{ readPreference: 'primary', timeoutMS: 15_000 } // the client's primaryPreferred isn't allowed here
		)
	);
}

/**
 * Makes room after `from` sent a photo: drops the conversation's photos past PHOTO_KEEP, and the
 * sender's own past their budget. Whoever runs last sees every photo, so it holds under races.
 */
export async function prunePhotos(conv: string, from: string) {
	const newest = (filter: { conv: string } | { from: string }) =>
		dmPhotos
			.find(filter, { projection: { _id: 1, msg: 1, size: 1 } })
			.sort({ createdAt: -1, _id: -1 })
			.toArray();
	const [chat, sender] = await Promise.all([newest({ conv }), newest({ from })]);
	const old = [...chat.slice(PHOTO_KEEP), ...pastBudget(sender)];
	if (!old.length) return;
	// Messages first: if this stops halfway, the next photo finishes the job.
	await dms.updateMany(
		{ _id: { $in: old.map((d) => d.msg) } },
		{ $unset: { 'photo.id': '' }, $set: { changedAt: new Date() } }
	);
	await dmPhotos.deleteMany({ _id: { $in: old.map((d) => d._id) } });
}

/** Deletes what a message said, showed and got as reactions; "Message deleted" stays in its place. */
export async function eraseMessage(filter: { _id: ObjectId; conv?: string; from?: string }) {
	const m = await dms.findOneAndUpdate(
		filter,
		{
			$set: { text: '', deleted: true, changedAt: new Date() },
			$unset: { re: '', photo: '', reactions: '' }
		},
		{ projection: { conv: 1, deleted: 1 } } // as it was before
	);
	if (m) await dmPhotos.deleteMany({ conv: m.conv, msg: m._id });
	if (m && !m.deleted) pushDeleted(m._id);
	return !!m;
}

/** Removes everything social a user owns (account deletion). */
export async function deleteSocial(userId: string) {
	// By conv id rather than current friendships, so DMs left by any race go too. Ids are hex.
	const conv = { $regex: `(^|:)${userId.replace(/[^a-zA-Z0-9]/g, '')}(:|$)` };
	try {
		// First: a message being sent right now either sees this (and takes itself back) or is already
		// stored when the messages go.
		await friendships.deleteMany({ users: userId });
	} finally {
		await Promise.all([
			profiles.deleteOne({ _id: userId }),
			avatars.deleteOne({ _id: userId }),
			pushSubs.deleteMany({ userId }),
			usernameHolds.deleteMany({ userId }),
			calls.deleteMany({ $or: [{ from: userId }, { to: userId }] }),
			dms.deleteMany({ conv }),
			dmPhotos.deleteMany({ conv })
		]);
	}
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
