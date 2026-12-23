import { randomBytes } from 'node:crypto';
import { command, form, query, getRequestEvent } from '$app/server';
import { error, invalid } from '@sveltejs/kit';
import { ObjectId, type WithId } from 'mongodb';
import { z } from 'zod';
import {
	CHANGED_MS,
	DM_PAGE,
	MAX_GIF,
	dmReactions,
	dmText,
	type DmMessage,
	type DmPage,
	type DmThread
} from '#lib/chat/dm.ts';
import { REACTIONS, cleanDim } from '#lib/chat/protocol.ts';
import { dmPhotos, readPhoto, roomFor } from '#lib/server/dm-photos.ts';
import { TOO_MANY, overLimit, rateLimit } from '#lib/server/ratelimit.ts';
import {
	heldByOther,
	RESERVED,
	NEWEST,
	ONLINE_MS,
	indexes,
	pairKey,
	profiles,
	friendships,
	dms,
	calls,
	eraseMessage,
	namesOf,
	prunePhotos,
	storeDm,
	trimConversation,
	type Dm
} from '#lib/server/social.ts';
import { username } from '#lib/server/social-pure.ts';
import { rotateInboxes, topicOf } from '#lib/server/inbox-db.ts';
import { push } from '#lib/server/push.ts';

const MAX_DM = 4000;
/** Caps what one user can accumulate, so request spam can't bloat their friends list. */
const MAX_PENDING_IN = 50;
const MAX_FRIENDS = 500;

function requireUser() {
	const { locals } = getRequestEvent();
	if (!locals.user) error(401, 'Not signed in');
	return locals.user;
}

function isDuplicate(e: unknown) {
	return !!e && typeof e === 'object' && 'code' in e && e.code === 11000;
}

async function idOf(name: string) {
	return (await profiles.findOne({ username: name }))?._id ?? null;
}

async function areFriends(a: string, b: string) {
	return !!(await friendships.findOne({ _id: pairKey(a, b), status: 'accepted' }));
}

/** The other user, only if you're friends with them. */
async function friendId(me: string, name: string) {
	const id = await idOf(name);
	if (!id || !(await areFriends(me, id))) error(404, 'Not friends');
	return id;
}

export const myUsername = query(async () => {
	const user = requireUser();
	return (await profiles.findOne({ _id: user.id }))?.username ?? null;
});

// Errors go through invalid(): a returned result counts as success, which resets the form and
// refreshes every query on the page (wiping what the user is retyping).

/** Set once: a rename would free the old name for someone else to impersonate. */
export const setUsername = form(z.object({ username }), async ({ username }, issue) => {
	const user = requireUser();
	if (await overLimit(`username:${user.id}`, 10, 3600)) invalid(issue.username(TOO_MANY));
	if (RESERVED.has(username) || (await heldByOther(username, user.id)))
		invalid(issue.username('That username is taken'));
	await indexes;
	try {
		await profiles.insertOne({ _id: user.id, username });
	} catch (e) {
		if (!isDuplicate(e)) throw e;
		// Same user double-submitting hits _id; anyone else's name hits the username index.
		if ((await profiles.findOne({ _id: user.id }))?.username !== username)
			invalid(issue.username('That username is taken'));
	}
	myUsername().refresh();
});

export const friends = query(async () => {
	const user = requireUser();
	const docs = await friendships.find({ users: user.id }).sort({ createdAt: -1 }).toArray();
	const others = docs.map((f) => f.users.find((u) => u !== user.id) ?? '');
	const [names, handles, rings] = await Promise.all([
		namesOf(others),
		profiles.find({ _id: { $in: others } }).toArray(),
		// Friends ringing me right now (unanswered).
		calls
			.find(
				{
					to: user.id,
					acceptedAt: { $exists: false },
					ended: { $exists: false },
					expiresAt: { $gt: new Date() }
				},
				{ projection: { from: 1 } }
			)
			.toArray()
	]);
	const handle = new Map(handles.map((p) => [p._id, p.username]));
	const ringing = new Set(rings.map((c) => c.from));
	const seen = new Map(handles.map((p) => [p._id, p.lastSeen?.getTime() ?? 0]));
	const accepted = docs.filter((f) => f.status === 'accepted');
	const convs = accepted.map((f) => f._id);
	const [unreadCounts, latestDms] = await Promise.all([
		// One index range per conversation, only as long as what's unread there.
		accepted.length
			? dms
					.aggregate<{ _id: string; n: number }>([
						{
							$match: {
								$or: accepted.map((f) => ({
									conv: f._id,
									from: f.users.find((u) => u !== user.id),
									ts: { $gt: f.read?.[user.id] ?? new Date(0) },
									deleted: { $ne: true as const } // nothing left to read
								}))
							}
						},
						{ $group: { _id: '$conv', n: { $sum: 1 } } }
					])
					.toArray()
			: [],
		dms
			.aggregate<Pick<Dm, 'text' | 'from' | 'ts' | 'photo' | 'deleted'> & { _id: string }>([
				{ $match: { conv: { $in: convs } } },
				{ $sort: { conv: 1, ...NEWEST } },
				{
					$group: {
						_id: '$conv',
						text: { $first: '$text' },
						from: { $first: '$from' },
						ts: { $first: '$ts' },
						photo: { $first: '$photo' },
						deleted: { $first: '$deleted' }
					}
				}
			])
			.toArray()
	]);
	const latest = new Map(latestDms.map((m) => [m._id, m]));
	const unread = new Map(unreadCounts.map((c) => [c._id, c.n]));
	const list = { friends: [], incoming: [], outgoing: [] } as Record<
		'friends' | 'incoming' | 'outgoing',
		{
			username: string;
			name: string;
			image: string | null;
			unread: number;
			online: boolean;
			/** This friend is calling me (unanswered ring). */
			ringing: boolean;
			last: { text: string; mine: boolean; ts: number; deleted?: true } | null;
		}[]
	>;
	docs.forEach((f, i) => {
		const u = handle.get(others[i]);
		if (!u) return; // other side deleted their account
		const who = names.get(others[i]);
		const entry = {
			username: u,
			name: who?.name ?? u,
			image: who?.image ?? null,
			unread: unread.get(f._id) ?? 0,
			// Only friends see each other's presence; requests don't reveal it.
			online: f.status === 'accepted' && Date.now() - (seen.get(others[i]) ?? 0) < ONLINE_MS,
			ringing: f.status === 'accepted' && ringing.has(others[i]),
			last: lastOf(latest.get(f._id), user.id)
		};
		if (f.status === 'accepted') list.friends.push(entry);
		else list[f.from === user.id ? 'outgoing' : 'incoming'].push(entry);
	});
	list.friends.sort((a, b) => b.unread - a.unread); // stable: unread first, then newest friendship
	return list;
});

/** Preview of a conversation's newest message (trimmed: the home page shows one line). */
function lastOf(m: Pick<Dm, 'text' | 'from' | 'ts' | 'photo' | 'deleted'> | undefined, me: string) {
	return m
		? {
				text: dmText(m).slice(0, 140),
				mine: m.from === me,
				ts: m.ts.getTime(),
				...(m.deleted && { deleted: m.deleted })
			}
		: null;
}

export const addFriend = form(z.object({ username }), async ({ username }, issue) => {
	const user = requireUser();
	if (await overLimit(`friendreq:${user.id}`, 30, 3600)) invalid(issue.username(TOO_MANY));
	const other = await idOf(username);
	if (!other) invalid(issue.username('No one has that username'));
	if (other === user.id) invalid(issue.username("That's you"));
	const _id = pairKey(user.id, other);

	// They already asked you: adding them back accepts.
	const accept = () =>
		friendships.updateOne(
			{ _id, status: 'pending', from: other },
			{ $set: { status: 'accepted' } }
		);
	if ((await accept()).modifiedCount) {
		push(other, 'accepted', user);
		friends().refresh();
		return { ok: 'You are now friends' };
	}
	const existing = await friendships.findOne({ _id });
	if (existing?.status === 'accepted') invalid(issue.username('Already friends'));
	if (existing) invalid(issue.username('Request already sent'));

	const [theirPending, myFriends] = await Promise.all([
		friendships.countDocuments({ users: other, status: 'pending', from: { $ne: other } }),
		friendships.countDocuments({ users: user.id, status: 'accepted' })
	]);
	if (theirPending >= MAX_PENDING_IN)
		invalid(issue.username("They can't take more requests right now"));
	if (myFriends >= MAX_FRIENDS) invalid(issue.username('You have too many friends'));
	try {
		await friendships.insertOne({
			_id,
			users: [user.id, other],
			from: user.id,
			status: 'pending',
			createdAt: new Date()
		});
	} catch (e) {
		if (!isDuplicate(e)) throw e;
		// They sent theirs at the same moment: accept it.
		if (!(await accept()).modifiedCount) invalid(issue.username('Request already sent'));
		push(other, 'accepted', user);
		friends().refresh();
		return { ok: 'You are now friends' };
	}
	push(other, 'request', user);
	friends().refresh();
	return { ok: 'Request sent' };
});

export const respondFriend = command(
	z.object({ username, accept: z.boolean() }),
	async ({ username, accept }) => {
		const user = requireUser();
		await rateLimit(`friendact:${user.id}`, 60, 600);
		const other = await idOf(username);
		if (!other) error(404, 'Not found');
		// Only the receiver can accept; either side can decline/cancel a pending request.
		const filter = { _id: pairKey(user.id, other), status: 'pending' as const };
		const res = accept
			? await friendships.updateOne({ ...filter, from: other }, { $set: { status: 'accepted' } })
			: await friendships.deleteOne(filter);
		friends().refresh();
		if (!('modifiedCount' in res ? res.modifiedCount : res.deletedCount))
			error(404, 'That request is gone');
		if (accept) push(other, 'accepted', user);
		// They're friends now, so handing over their poke topic is fine (the requester's tab refreshes
		// at once). Never done for a pending request: non-friends get no topics, so incoming
		// requests reach the receiver by polling only.
		// Re-checked after the write: an unfriend in between rotated the topic, don't hand out a stale one.
		const inbox =
			accept && (await areFriends(user.id, other)) ? await topicOf(other).catch(() => null) : null;
		return { inbox };
	}
);

export const removeFriend = command(username, async (name) => {
	const user = requireUser();
	await rateLimit(`friendact:${user.id}`, 60, 600);
	const other = await idOf(name);
	if (!other) error(404, 'Not found');
	const conv = pairKey(user.id, other);
	// First and alone: a message or call being made right now either sees this (and takes itself back)
	// or is already stored when the rest goes.
	const gone = await friendships.deleteOne({ _id: conv });
	await Promise.all([
		dms.deleteMany({ conv }),
		dmPhotos.deleteMany({ conv }),
		calls.deleteOne({ _id: conv }),
		// The ex-friend may have kept my inbox topic (and I theirs): new ones for both.
		gone.deletedCount && rotateInboxes(user.id, other)
	]);
	friends().refresh();
});

/** A stored message as `me` sees it. */
function show(m: WithId<Dm>, me: string): DmMessage {
	const reactions = dmReactions(m.reactions, me);
	return {
		id: m._id.toString(),
		mine: m.from === me,
		text: dmText(m),
		ts: m.ts.getTime(),
		...(m.deleted && { deleted: true }),
		...(m.re && { re: m.re.toString() }),
		...(m.photo && { photo: { id: m.photo.id ?? null, w: m.photo.w, h: m.photo.h } }),
		...(reactions && { reactions })
	};
}

/** The newest DM_PAGE messages matching `filter`, oldest first, with what they answer. */
async function pageOf(conv: string, me: string, filter: object = {}): Promise<DmPage> {
	const docs = (await dms
		.find({ conv, ...filter })
		.sort(NEWEST)
		.limit(DM_PAGE + 1)
		.toArray()) as WithId<Dm>[];
	const more = docs.length > DM_PAGE;
	const messages = docs
		.slice(0, DM_PAGE)
		.reverse()
		.map((m) => show(m, me));
	const have = new Set(messages.map((m) => m.id));
	const missing = messages.flatMap((m) => (m.re && !have.has(m.re) ? [new ObjectId(m.re)] : []));
	const quoted = missing.length ? await dms.find({ _id: { $in: missing }, conv }).toArray() : [];
	return {
		messages,
		more,
		quoted: quoted.map((m) => {
			const q = show(m, me);
			return { ...q, text: q.text.slice(0, 200) };
		})
	};
}

/** Messages before this one, newest first by NEWEST. */
const olderThan = (m: { ts: number; id: string }) => ({
	ts: { $lte: new Date(m.ts) },
	$or: [{ ts: { $lt: new Date(m.ts) } }, { _id: { $lt: new ObjectId(m.id) } }]
});

/** The newest page, and what changed lately on the messages before it. */
async function threadOf(conv: string, me: string): Promise<DmThread> {
	const at = Date.now();
	const page = await pageOf(conv, me);
	const docs = page.more
		? await dms
				.find({
					conv,
					changedAt: { $gt: new Date(at - CHANGED_MS) },
					...olderThan(page.messages[0])
				})
				.sort({ changedAt: -1 })
				.limit(DM_PAGE)
				.toArray()
		: [];
	return {
		...page,
		changed: docs.map((m) => show(m, me)),
		changedTo: docs[0]?.changedAt?.getTime() ?? 0,
		changedFrom: docs.length === DM_PAGE ? docs.at(-1)!.changedAt!.getTime() : null,
		at
	};
}

export const dmThread = query(username, async (name) => {
	const user = requireUser();
	const other = await friendId(user.id, name);
	const conv = pairKey(user.id, other);
	const [names, thread, pair, theirProfile, ring] = await Promise.all([
		namesOf([other]),
		threadOf(conv, user.id),
		friendships.findOne({ _id: conv }, { projection: { read: 1 } }),
		profiles.findOne({ _id: other }, { projection: { lastSeen: 1 } }),
		calls.findOne({ _id: conv, ended: { $exists: false }, expiresAt: { $gt: new Date() } })
	]);
	const lastSeen = theirProfile?.lastSeen?.getTime() ?? null;
	// Viewing the thread marks it read. Conditional, so the 3s poll only writes when something new arrived.
	const newestAt = thread.messages.findLast((m) => !m.mine)?.ts;
	const newest = newestAt === undefined ? undefined : new Date(newestAt);
	const advanced =
		!!newest &&
		(
			await friendships.updateOne(
				{
					_id: conv,
					$or: [
						{ [`read.${user.id}`]: { $exists: false } },
						{ [`read.${user.id}`]: { $lt: newest } }
					]
				},
				{ $set: { [`read.${user.id}`]: newest } }
			)
		).modifiedCount > 0;
	return {
		friend: {
			username: name,
			name: names.get(other)?.name ?? name,
			image: names.get(other)?.image ?? null,
			online: !!lastSeen && Date.now() - lastSeen < ONLINE_MS,
			lastSeen
		},
		/**
		 * This fetch marked new messages read: the client pokes the friend (their "Seen" updates now).
		 * Only when something advanced, so two open threads can't poke each other back and forth.
		 */
		readPoke:
			advanced && (await areFriends(user.id, other))
				? { inbox: await topicOf(other), at: newest!.getTime() }
				: null,
		/** My messages at or before this time have been seen by the friend (read receipts). */
		seenUpTo: pair?.read?.[other]?.getTime() ?? 0,
		/** A live call between us; `incoming` = they're ringing me and nobody answered yet. */
		call: ring
			? { incoming: ring.to === user.id && !ring.acceptedAt, startedAt: ring.startedAt.getTime() }
			: null,
		/** The newest page; `more`: older ones exist (dmOlder). `quoted`: answered messages not in it. */
		...thread
	};
});

const messageId = z.string().regex(/^[a-f0-9]{24}$/);

/** The page of messages before a given one (scrolling up). */
export const dmOlder = command(
	z.object({
		username,
		before: z.object({ ts: z.number().int().min(0).max(8.64e15), id: messageId })
	}),
	async ({ username: name, before }) => {
		const user = requireUser();
		await rateLimit(`dmold:${user.id}`, 120, 60);
		const conv = pairKey(user.id, await friendId(user.id, name));
		return pageOf(conv, user.id, olderThan(before));
	}
);

/** The friend's poke inbox, so the client can tell their tabs right away (still friends?). */
async function inboxOf(me: string, other: string) {
	return (await areFriends(me, other)) ? await topicOf(other) : null;
}

const dim = z.number().transform(cleanDim); // only for layout

/** For what follows once a message is stored: null on failure, which must not look like a failed send. */
const quietly = <T>(p: Promise<T>) =>
	p.catch((e) => {
		console.error('after sending a DM:', e);
		return null;
	});

export const sendDm = command(
	z
		.object({
			username,
			text: z.string().trim().max(MAX_DM).default(''),
			re: messageId.optional(),
			photo: z.object({ file: z.file().max(MAX_GIF), w: dim, h: dim }).optional()
		})
		.refine((m) => !!m.text !== !!m.photo),
	async ({ username: name, text, re, photo }) => {
		const user = requireUser();
		await rateLimit(`dm:${user.id}`, 30, 60);
		await rateLimit(`dmday:${user.id}`, 2000, 24 * 3600); // bounds what one account can store
		if (photo) {
			await rateLimit(`dmphoto:${user.id}`, 30, 600);
			await rateLimit(`dmphotos:${user.id}`, 50, 24 * 3600);
		}
		const other = await friendId(user.id, name);
		const conv = pairKey(user.id, other);
		// Only a message of this conversation; one deleted just now makes this a plain message.
		const target =
			re &&
			(await dms.findOne(
				{ _id: new ObjectId(re), conv, deleted: { $exists: false } },
				{ projection: { _id: 1 } }
			));
		const upload = photo && (await readPhoto(photo.file));
		if (upload && !(await roomFor(upload.size))) error(507, "Photos can't be sent right now");
		const _id = new ObjectId();
		const photoId = photo && randomBytes(16).toString('hex');
		await storeDm(
			{
				_id,
				conv,
				from: user.id,
				text,
				ts: new Date(),
				...(target && { re: target._id }),
				...(photo && { photo: { id: photoId, w: photo.w, h: photo.h } })
			},
			upload
		);
		// Unfriended between the check and the insert: don't leave a message behind.
		if ((await quietly(areFriends(user.id, other))) === false) {
			await Promise.all([dms.deleteOne({ _id }), dmPhotos.deleteMany({ conv, msg: _id })]);
			error(404, 'Not friends');
		}
		push(other, 'dm', user, dmText({ text, photo }));
		await quietly(Promise.all([trimConversation(conv), photo && prunePhotos(conv, user.id)]));
		dmThread(name).refresh();
		return { inbox: await quietly(inboxOf(user.id, other)), photo: photoId };
	}
);

/** One of each kind per person. */
export const reactDm = command(
	z.object({ username, id: messageId, emoji: z.enum(REACTIONS), on: z.boolean() }),
	async ({ username: name, id, emoji, on }) => {
		const user = requireUser();
		await rateLimit(`dmreact:${user.id}`, 60, 60);
		const other = await friendId(user.id, name);
		const who = { [`reactions.${emoji}`]: user.id };
		const { matchedCount } = await dms.updateOne(
			{ _id: new ObjectId(id), conv: pairKey(user.id, other), deleted: { $exists: false } },
			{ ...(on ? { $addToSet: who } : { $pull: who }), $set: { changedAt: new Date() } }
		);
		if (!matchedCount) error(404, 'That message is gone');
		dmThread(name).refresh();
		return { inbox: await inboxOf(user.id, other) };
	}
);

/** Deletes my own message for both of us. */
export const deleteDm = command(
	z.object({ username, id: messageId }),
	async ({ username: name, id }) => {
		const user = requireUser();
		await rateLimit(`dmdel:${user.id}`, 60, 600);
		const other = await friendId(user.id, name);
		const conv = pairKey(user.id, other);
		if (!(await eraseMessage({ _id: new ObjectId(id), conv, from: user.id })))
			error(404, 'That message is gone');
		dmThread(name).refresh();
		return { inbox: await inboxOf(user.id, other) };
	}
);

/** Presence ping from visible tabs (root layout, every 60s). Writes at most every 30s per user. */
export const heartbeat = command(async () => {
	const { locals } = getRequestEvent();
	if (!locals.user) return; // signed out: nothing to record, and no error noise from the layout
	await rateLimit(`hb:${locals.user.id}`, 10, 60);
	const now = new Date();
	await profiles.updateOne(
		{
			_id: locals.user.id,
			$or: [
				{ lastSeen: { $exists: false } },
				{ lastSeen: { $lt: new Date(now.getTime() - 30_000) } }
			]
		},
		{ $set: { lastSeen: now } }
	);
});
