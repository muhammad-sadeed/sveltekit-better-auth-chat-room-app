import { ObjectId } from 'mongodb';
import { db } from './mongo.ts';
import { cleanName } from '#lib/chat/protocol.ts';
import { safeImage } from './social-pure.ts';
import { avatars } from './avatars.ts';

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

// Idempotent; runs once per server instance. Awaited before claiming a username, so the
// unique index exists before any duplicate could slip in.
export const indexes = Promise.all([
	profiles.createIndex({ username: 1 }, { unique: true }),
	usernameHolds.createIndex({ until: 1 }, { expireAfterSeconds: 0 }),
	friendships.createIndex({ users: 1 }),
	dms.createIndex({ conv: 1, ts: -1, _id: -1 })
]);
indexes.catch((err) => console.error('Failed to create social indexes:', err));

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
		// By conv id rather than current friendships, so DMs left by any race go too. Ids are hex.
		dms.deleteMany({ conv: { $regex: `(^|:)${userId.replace(/[^a-zA-Z0-9]/g, '')}(:|$)` } })
	]);
}

/** Heartbeats come every 60s from visible tabs; a bit of slack for a late one. */
export const ONLINE_MS = 90_000;
