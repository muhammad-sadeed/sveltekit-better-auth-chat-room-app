import { ObjectId, type ClientSession, type WithId } from 'mongodb';
import { client, db, ensureIndexes } from './mongo.ts';
import {
	ALL_PHOTO_BYTES,
	DM_KEEP,
	ENDED_DAYS,
	ENDED_KEEP,
	PHOTO_KEEP,
	SENDER_PHOTO_BYTES,
	pastBudget,
	toFree
} from '#lib/chat/dm.ts';
import { cleanName } from '#lib/chat/protocol.ts';
import { safeImage } from './social-pure.ts';
import { avatars } from './avatars.ts';
import { bytesIn, dmPhotos, type readPhoto } from './dm-photos.ts';
import { inBackground, pushDeleted, pushSubs } from './push.ts';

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
	conv: string; // pairKey, or its hiddenConv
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
	/** Of an ended chat (hideChat). TTL-deleted. */
	expiresAt?: Date;
	/** The sender's own id for it, so that sending it again stores nothing (sendDm). */
	cid?: string;
};
export const dms = db.collection<Dm>('dms');
/** How someone was called when a friendship ended or a block was made. Later renames are none of the other's business. */
type KnownAs = { username: string | null; name: string };
/** Friendships that ended lately, whoever ended them and however: both sides see the same, and can still report. */
export const endedChats = db.collection<{
	_id: string; // pairKey
	users: string[];
	knownAs: Record<string, KnownAs>;
	at: Date;
	/** Set once the chat is hidden (hideChat): until then finishEnded finds it, and the TTL doesn't. */
	expiresAt?: Date;
}>('endedChats');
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

/**
 * People who don't want to hear from someone. Written before the friendship is deleted, and checked
 * after every friendship write, so an accepted friendship and a block never stay side by side: what
 * needs a friendship (DMs, photos, calls, pokes, presence) needs no check of its own.
 */
export const blocks = db.collection<
	KnownAs & {
		username: string;
		_id: string; // `${from}:${to}`
		from: string; // who blocked
		to: string;
		at: Date;
	}
>('blocks');
export const MAX_BLOCKS = 500;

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
		},
		{ key: { expiresAt: 1 }, expireAfterSeconds: 0, sparse: true },
		{
			key: { conv: 1, from: 1, cid: 1 },
			unique: true,
			partialFilterExpression: { cid: { $exists: true } }
		}
	]),
	ensureIndexes(endedChats, [
		{ key: { users: 1, at: -1 } },
		{ key: { expiresAt: 1 }, expireAfterSeconds: 0 }
	]),
	ensureIndexes(calls, [
		{ key: { expiresAt: 1 }, expireAfterSeconds: 0 },
		{ key: { to: 1 } },
		{ key: { from: 1 } }
	]),
	ensureIndexes(blocks, [{ key: { from: 1, at: -1, to: 1 } }, { key: { to: 1 } }])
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

/** What an ended chat's messages and photos get as `conv`. No friendship has it as its id, so no page finds them. */
export const hiddenConv = (conv: string) => `ended:${conv}`;
/** Of some messages, wherever their chat is: it may be ending right now. */
export const photosOf = (conv: string, msgs: ObjectId[]) => ({
	conv: { $in: [conv, hiddenConv(conv)] },
	msg: { $in: msgs }
});

/**
 * Keeps only the newest messages of a conversation (and their photos). Deletes what is past them
 * right now, so messages arriving meanwhile are never touched.
 */
export async function trimConversation(conv: string, keep = DM_KEEP) {
	const old = await dms
		.find({ conv }, { projection: { _id: 1 } })
		.sort(NEWEST)
		.skip(keep)
		.toArray();
	if (!old.length) return;
	const ids = old.map((d) => d._id!);
	await Promise.all([
		dms.deleteMany({ _id: { $in: ids } }),
		dmPhotos.deleteMany(photosOf(conv, ids))
	]);
}

/** Stores a message; a photo together with it or not at all. */
export async function storeDm(m: WithId<Dm>, photo?: Awaited<ReturnType<typeof readPhoto>>) {
	if (!photo) return void (await dms.insertOne(m));
	const { conv, from, ts: createdAt } = m;
	const doc = { _id: m.photo!.id!, conv, msg: m._id, from, createdAt, ...photo };
	await inOneStep(async (session) => {
		await dmPhotos.insertOne(doc, { session });
		await dms.insertOne(m, { session });
	});
}

const inOneStep = <T>(steps: (session: ClientSession) => Promise<T>) =>
	client.withSession((session) =>
		session.withTransaction(
			() => steps(session),
			{ readPreference: 'primary', timeoutMS: 15_000 } // the client's primaryPreferred isn't allowed here
		)
	);

/**
 * Drops the conversation's photos past PHOTO_KEEP, and those of `from` past their budget, counting
 * one of `coming` bytes they're about to send. Whoever runs last sees every photo, so it holds under
 * races. The budget leaves hidden chats alone: nobody may destroy evidence by sending more.
 */
export async function prunePhotos(conv: string, from?: string, coming = 0) {
	// Only what the indexes hold, filtered here: anything else would read the images.
	const newest = (filter: { conv: string } | { from: string }) =>
		dmPhotos
			.find(filter, { projection: { _id: 1, msg: 1, size: 1, conv: 1 } })
			.sort({ createdAt: -1, _id: -1 })
			.toArray();
	const [chat, sent] = await Promise.all([newest({ conv }), from ? newest({ from }) : []]);
	const live = sent.filter((p) => !p.conv.startsWith(hiddenConv('')));
	await dropPhotos([
		...chat.slice(PHOTO_KEEP - (coming ? 1 : 0)),
		...pastBudget(live, SENDER_PHOTO_BYTES - coming)
	]);
}

/** Deletes photos; their messages say "no longer available". */
async function dropPhotos(old: { _id: string; msg: ObjectId }[]) {
	if (!old.length) return;
	// Messages first: if this stops halfway, whoever makes room next finishes the job.
	await dms.updateMany(
		{ _id: { $in: old.map((d) => d.msg) } },
		{ $unset: { 'photo.id': '' }, $set: { changedAt: new Date() } }
	);
	await dmPhotos.deleteMany({ _id: { $in: old.map((d) => d._id) } });
}

/**
 * Makes sure `from` can add `size` bytes to `conv` under ALL_PHOTO_BYTES: at the ceiling their own
 * photos past their budget go first, then the oldest of all. False if what's stored can't be measured,
 * or if more had to go than one request may do (the next one carries on).
 */
export function makeRoom(size: number, conv: string, from: string) {
	const claimed = turn.then(() => claim(size, conv, from));
	turn = Promise.race([claimed, new Promise((r) => setTimeout(r, 5000))]); // a stuck one holds up nobody
	return claimed;
}
/** One at a time per instance: together they'd each drop photos for the same missing bytes. */
let turn: Promise<unknown> = Promise.resolve();

async function claim(size: number, conv: string, from: string) {
	try {
		for (let tries = 0; tries < 6; tries++) {
			// Measured every time: nobody's photos go for room that a deletion has made meanwhile.
			const over = (await bytesIn(dmPhotos)) + size - ALL_PHOTO_BYTES;
			if (over <= 0) return true;
			if (Number.isNaN(over)) return false;
			if (!tries) {
				await prunePhotos(conv, from, size);
				continue;
			}
			const oldest = await dmPhotos
				.find({}, { projection: { _id: 1, msg: 1, size: 1 } })
				.sort({ createdAt: 1, _id: 1 })
				.limit(100)
				.toArray();
			if (!oldest.length) return false;
			await dropPhotos(toFree(oldest, over));
		}
	} catch (e) {
		console.error('no room made for a photo:', (e as Error)?.name);
	}
	return false;
}

/**
 * Ends a friendship or a pending request; returns what it was. A friendship's end is noted in the same
 * step, so that whatever cuts hideChat short, finishEnded knows there is something left to hide.
 */
export async function endFriendship(me: string, other: string) {
	const _id = pairKey(me, other);
	const users = [me, other];
	const [handles, names] = await Promise.all([
		profiles.find({ _id: { $in: users } }, { projection: { username: 1 } }).toArray(),
		namesOf(users)
	]);
	const knownAs = Object.fromEntries(
		users.map((id) => {
			const username = handles.find((p) => p._id === id)?.username ?? null;
			return [id, { username, name: names.get(id)?.name ?? username ?? 'Unknown' }];
		})
	);
	return inOneStep(async (session) => {
		const gone = await friendships.findOneAndDelete({ _id }, { session });
		if (gone?.status === 'accepted')
			await endedChats.replaceOne(
				{ _id },
				{ users, knownAs, at: new Date() },
				{ upsert: true, session }
			);
		return gone;
	});
}

/**
 * A chat ended: hides it from both, until ENDED_DAYS after that. Run it after the friendship is gone;
 * running it again finishes what was cut short. One hidden chat per pair, so ending it again and again
 * keeps no more than ending it once.
 */
export async function hideChat(conv: string) {
	// What is newer than this belongs to a new friendship, or is being taken back by its sender.
	const now = new Date();
	const hidden = hiddenConv(conv);
	const [row, again] = await Promise.all([
		endedChats.findOne({ _id: conv }),
		friendships.findOne({ _id: conv, status: 'accepted' }, { projection: { _id: 1 } })
	]);
	const expiresAt = new Date((row?.at ?? now).getTime() + ENDED_DAYS * 24 * 3600_000);
	if (!again) {
		const $set = { conv: hidden, expiresAt };
		await dms.deleteMany({ conv, deleted: true, ts: { $lte: now } });
		await trimConversation(conv, ENDED_KEEP);
		await Promise.all([
			dms.updateMany(
				{ conv, ts: { $lte: now } },
				// `cid` too: one used again by new friends would clash here and stop the move.
				{ $set, $unset: { re: '', reactions: '', changedAt: '', cid: '' } }
			),
			dmPhotos.updateMany({ conv, createdAt: { $lte: now } }, { $set })
		]);
		await trimConversation(hidden, ENDED_KEEP);
		await prunePhotos(hidden);
		if (await dms.findOne({ conv }, { projection: { _id: 1 } })) return; // finishEnded looks again
	}
	if (row && !row.expiresAt)
		await endedChats.updateOne({ _id: conv, at: row.at }, { $set: { expiresAt } });
}

let looked = 0;
/** Hides ended chats that were left halfway, whoever's they are. Cheap: friends() calls it on every poll. */
export function finishEnded() {
	if (Date.now() - looked < 60_000) return;
	looked = Date.now();
	inBackground(async () => {
		const left = await endedChats
			.find({ expiresAt: { $exists: false }, at: { $lt: new Date(looked - 60_000) } })
			.limit(20)
			.toArray();
		for (const { _id } of left) await hideChat(_id).catch(notHidden);
	});
}
export const notHidden = (e: unknown) =>
	console.error('ended chat not hidden yet:', (e as Error)?.name);

/** Deletes what a message said, showed and got as reactions; "Message deleted" stays in its place. */
export async function eraseMessage(filter: {
	_id: ObjectId;
	conv?: { $in: string[] };
	from?: string;
}) {
	const m = await dms.findOneAndUpdate(
		filter,
		{
			$set: { text: '', deleted: true, changedAt: new Date() },
			$unset: { re: '', photo: '', reactions: '' }
		},
		{ projection: { conv: 1, deleted: 1 } } // as it was before
	);
	if (m) await dmPhotos.deleteMany(photosOf(m.conv, [m._id]));
	if (m && !m.deleted) pushDeleted(m._id);
	return !!m;
}

/** Removes everything social a user owns (account deletion); the username goes with the account (delete-user.ts). */
export async function deleteSocial(userId: string) {
	// By conv id rather than current friendships: ended chats, and DMs left by any race, go too. Ids are hex.
	const conv = { $regex: `(^|:)${userId.replace(/[^a-zA-Z0-9]/g, '')}(:|$)` };
	try {
		// First: a message being sent right now either sees this (and takes itself back) or is already
		// stored when the messages go.
		await friendships.deleteMany({ users: userId });
	} finally {
		await Promise.all([
			avatars.deleteOne({ _id: userId }),
			pushSubs.deleteMany({ userId }),
			calls.deleteMany({ $or: [{ from: userId }, { to: userId }] }),
			blocks.deleteMany({ $or: [{ from: userId }, { to: userId }] }),
			endedChats.deleteMany({ users: userId }),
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

/** Who a block or report is about. `id` (from a room ticket) also finds someone without a username any more. */
export async function findUser(username: string, id?: string) {
	if (!id) return (await profiles.findOne({ username }, { projection: { _id: 1 } }))?._id ?? null;
	const user = await db
		.collection('user')
		.findOne({ _id: new ObjectId(id) }, { projection: { _id: 1 } });
	return user && id;
}

export async function hasBlocked(from: string, to: string) {
	return !!(await blocks.findOne({ _id: `${from}:${to}` }, { projection: { _id: 1 } }));
}

/** Everyone `userId` blocked, newest first, as they were called then. */
export async function blockedBy(userId: string) {
	const docs = await blocks.find({ from: userId }).sort({ at: -1 }).limit(MAX_BLOCKS).toArray();
	return docs.map(({ to: id, username, name }) => ({ id, username, name }));
}

/** Heartbeats come every 60s from visible tabs; a bit of slack for a late one. */
export const ONLINE_MS = 90_000;
