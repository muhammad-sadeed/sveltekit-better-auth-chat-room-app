import { randomBytes } from 'node:crypto';
import { command, form, query, getRequestEvent } from '$app/server';
import { error, invalid, redirect } from '@sveltejs/kit';
import { ObjectId, type WithId } from 'mongodb';
import { z } from 'zod';
import {
	CHANGED_MS,
	DM_PAGE,
	ENDED_DAYS,
	MAX_GIF,
	dmReactions,
	dmText,
	type DmMessage,
	type DmPage,
	type DmThread
} from '#lib/chat/dm.ts';
import { REACTIONS, cleanDim } from '#lib/chat/protocol.ts';
import { dmPhotos, readPhoto } from '#lib/server/dm-photos.ts';
import { returnPath } from '#lib/server/after-login.ts';
import { TOO_MANY, overLimit, rateLimit } from '#lib/server/ratelimit.ts';
import {
	heldByOther,
	RESERVED,
	MAX_BLOCKS,
	NEWEST,
	ONLINE_MS,
	blockedBy,
	blocks,
	hasBlocked,
	indexes,
	pairKey,
	profiles,
	friendships,
	dms,
	calls,
	endFriendship,
	endedChats,
	eraseMessage,
	findUser,
	finishEnded,
	handleOf,
	hiddenConv,
	hideChat,
	makeRoom,
	namesOf,
	notHidden,
	photosOf,
	prunePhotos,
	storeDm,
	trimConversation,
	type Dm
} from '#lib/server/social.ts';
import { username } from '#lib/server/social-pure.ts';
import { userIdArg } from '#lib/server/admin-pure.ts';
import { rotateInboxes, topicOf } from '#lib/server/inbox-db.ts';
import { deliver, inBackground, push } from '#lib/server/push.ts';

const MAX_DM = 4000;
/** Caps what one user can accumulate, so request spam can't bloat their friends list. */
const MAX_PENDING_IN = 50;
const MAX_FRIENDS = 500;

function requireUser() {
	const { locals } = getRequestEvent();
	if (!locals.user) error(401, 'Not signed in');
	return locals.user;
}

/** For the queries open pages poll: a tab whose session ended goes to /login, not to an error page. */
function userOrLogin() {
	const { locals, request } = getRequestEvent();
	if (locals.user) return locals.user;
	// The page that asks (queries get no `event.url`). On others, e.g. /login after a wrong password, it's
	// a leftover query being refreshed: a redirect would reload the page and lose what it says.
	const from = URL.parse(request.headers.get('referer') ?? '')?.pathname;
	if (from === '/' || returnPath(from)) redirect(307, '/api/signed-out');
	error(401, 'Not signed in');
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
	const user = userOrLogin();
	finishEnded();
	const all = await friendships.find({ users: user.id }).sort({ createdAt: -1 }).toArray();
	// Requests from people I blocked wait forever on their side, and never show on mine.
	const asking = all.filter((f) => f.status === 'pending' && f.from !== user.id);
	const hidden = asking.length
		? await blocks.distinct('to', { _id: { $in: asking.map((f) => `${user.id}:${f.from}`) } })
		: [];
	const docs = all.filter((f) => !hidden.includes(f.from));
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
			/** Only a friend's (null for requests). */
			id: string | null;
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
			id: f.status === 'accepted' ? others[i] : null,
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

/** Accepts `other`'s request to me. False if there is none (any more). */
async function acceptFrom(me: string, other: string) {
	const _id = pairKey(me, other);
	const { modifiedCount } = await friendships.updateOne(
		{ _id, status: 'pending', from: other },
		{ $set: { status: 'accepted' } }
	);
	if (!modifiedCount) return false;
	// A block made just now either deletes this friendship itself, or is seen here.
	const blocked = await blocks.findOne({ _id: { $in: [`${me}:${other}`, `${other}:${me}`] } });
	if (blocked) await friendships.deleteOne({ _id });
	return !blocked;
}

export const addFriend = form(z.object({ username }), async ({ username }, issue) => {
	const user = requireUser();
	if (await overLimit(`friendreq:${user.id}`, 30, 3600)) invalid(issue.username(TOO_MANY));
	const other = await idOf(username);
	if (!other) invalid(issue.username('No one has that username'));
	if (other === user.id) invalid(issue.username("That's you"));
	const _id = pairKey(user.id, other);
	const unblockFirst = `Unblock @${username} first`;
	if (await hasBlocked(user.id, other)) invalid(issue.username(unblockFirst));
	// If they blocked me, everything below looks the same to me: the request is stored (friends()
	// hides it from them) and only their notification is left out.

	// They already asked you: adding them back accepts.
	const accept = () => acceptFrom(user.id, other);
	if (await accept()) {
		push(other, 'accepted', user);
		friends().refresh();
		return { ok: 'You are now friends' };
	}
	const existing = await friendships.findOne({ _id });
	if (existing?.status === 'accepted') invalid(issue.username('Already friends'));
	if (existing) invalid(issue.username('Request already sent'));

	// Requests they can't see (from people they blocked) don't take up their room.
	const unseen = await blocks.distinct('to', { from: other });
	const [theirPending, myFriends] = await Promise.all([
		friendships.countDocuments({
			users: other,
			status: 'pending',
			from: { $nin: [other, ...unseen] }
		}),
		friendships.countDocuments({ users: user.id, status: 'accepted' })
	]);
	if (theirPending >= MAX_PENDING_IN)
		invalid(issue.username("They can't take more requests right now"));
	if (myFriends >= MAX_FRIENDS) invalid(issue.username('You have too many friends'));
	// Friends again start with an empty chat: finish the job if ending the last one was cut short.
	const left = await Promise.all([
		dms.findOne({ conv: _id }, { projection: { _id: 1 } }),
		endedChats.findOne({ _id, expiresAt: { $exists: false } }, { projection: { _id: 1 } })
	]);
	if (left.some(Boolean)) await hideChat(_id);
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
		if (!(await accept())) invalid(issue.username('Request already sent'));
		push(other, 'accepted', user);
		friends().refresh();
		return { ok: 'You are now friends' };
	}
	const [mine, theirs] = await Promise.all([
		hasBlocked(user.id, other),
		hasBlocked(other, user.id)
	]);
	if (mine) {
		// I blocked them from another tab meanwhile.
		await friendships.deleteOne({ _id, status: 'pending', from: user.id });
		invalid(issue.username(unblockFirst));
	}
	if (!theirs) push(other, 'request', user);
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
		const ok = accept
			? await acceptFrom(user.id, other)
			: (await friendships.deleteOne(filter)).deletedCount > 0;
		friends().refresh();
		if (!ok) error(404, 'That request is gone');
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
	await unfriend(user.id, other);
	friends().refresh();
	recentlyEnded().refresh();
});

/** Ends a friendship or a pending request, and hides what the two of them shared. */
async function unfriend(me: string, other: string) {
	const conv = pairKey(me, other);
	// First and alone: a message or call being made right now either sees this (and takes itself back)
	// or is already stored when the rest goes.
	const gone = await endFriendship(me, other);
	await Promise.all([
		hideChat(conv).catch(notHidden), // finishEnded gets to it
		stopCall(conv),
		// The ex-friend may have kept my inbox topic (and I theirs): new ones for both.
		gone && rotateInboxes(me, other)
	]);
}

/** Deletes the pair's call. Devices it's still ringing on stop; no `rung` yet: `ring()` sees to it. */
async function stopCall(conv: string) {
	const call = await calls.findOneAndDelete({ _id: conv });
	if (!call?.rung || call.acceptedAt || call.ended || call.expiresAt <= new Date()) return;
	const { from, to, rung: only } = call;
	const at = call.startedAt.getTime() + 1;
	inBackground(() => deliver(to, 'callover', { id: from, name: '' }, { at, only }));
}

/**
 * People whose friendship with me ended in the last ENDED_DAYS, so I can still report them, as they
 * were called then. Nothing here may differ between "they removed me" and "they blocked me".
 */
export const recentlyEnded = query(async () => {
	const user = userOrLogin();
	const docs = await endedChats
		.find({ users: user.id, at: { $gt: new Date(Date.now() - ENDED_DAYS * 24 * 3600_000) } })
		.sort({ at: -1 })
		.limit(50)
		.toArray();
	const again = docs.length
		? await friendships.distinct('_id', {
				_id: { $in: docs.map((d) => d._id) },
				status: 'accepted'
			})
		: [];
	return docs
		.filter((d) => !again.includes(d._id))
		.flatMap((d) => {
			const id = d.users.find((u) => u !== user.id)!;
			const { username, name } = d.knownAs[id];
			return username ? [{ id, username, name }] : [];
		});
});

export const blockedPeople = query(() => blockedBy(userOrLogin().id));

/** `id`: from a verified room ticket, which outlives a username change. */
export const blockUser = command(
	z.object({ username, id: userIdArg.optional() }),
	async ({ username: name, id }) => {
		const user = requireUser();
		await rateLimit(`block:${user.id}`, 60, 600);
		const other = await findUser(name, id);
		if (!other) error(404, 'Not found');
		if (other === user.id) error(400, "That's you");
		if (
			(await blocks.countDocuments({ from: user.id })) >= MAX_BLOCKS &&
			!(await hasBlocked(user.id, other))
		)
			error(400, `You can block up to ${MAX_BLOCKS} people. Unblock someone first`);
		// By an id, all I may know is an old username: then it's listed under that, not today's.
		const current = (await handleOf(other)) === `@${name}`;
		const known = current ? (await namesOf([other])).get(other)?.name : null;
		// First: a request or an accept in flight either sees this, or is there when the rest goes.
		await blocks.updateOne(
			{ _id: `${user.id}:${other}` },
			{
				$setOnInsert: {
					from: user.id,
					to: other,
					at: new Date(),
					username: name,
					name: known ?? name
				}
			},
			{ upsert: true }
		);
		await unfriend(user.id, other);
		friends().refresh();
		recentlyEnded().refresh();
		blockedPeople().refresh();
		return { id: other }; // for a report, whatever they're called by then
	}
);

export const unblockUser = command(userIdArg, async (other) => {
	const user = requireUser();
	await rateLimit(`block:${user.id}`, 60, 600);
	if (await hasBlocked(user.id, other)) {
		// A request they sent meanwhile goes too (they see a declined one, and can ask again), so
		// that unblocking doesn't announce it.
		await friendships.deleteOne({
			_id: pairKey(user.id, other),
			status: 'pending',
			from: other
		});
		await blocks.deleteOne({ _id: `${user.id}:${other}` });
	}
	friends().refresh();
	blockedPeople().refresh();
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
	const user = userOrLogin();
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
			/** Kept across retries by the sender (the app). */
			cid: z
				.string()
				.regex(/^[\w-]{8,64}$/)
				.optional(),
			photo: z.object({ file: z.file().max(MAX_GIF), w: dim, h: dim }).optional()
		})
		.refine((m) => !!m.text !== !!m.photo, 'Send a message or a photo'),
	async ({ username: name, text, re, cid, photo }) => {
		const user = requireUser();
		/** What the first send of this `cid` answered, if there was one. */
		const sentBefore = async () => {
			const other = cid && (await idOf(name));
			if (!other || !(await areFriends(user.id, other))) return null;
			const first = await dms.findOne(
				{ conv: pairKey(user.id, other), from: user.id, cid },
				{ projection: { photo: 1 } }
			);
			return first && { inbox: await quietly(inboxOf(user.id, other)), photo: first.photo?.id };
		};
		// A retry after a lost answer: nothing stored, pushed or counted a second time.
		const before = await sentBefore();
		if (before) return before;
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
		if (upload && !(await makeRoom(upload.size, conv, user.id)))
			error(507, "Photos can't be sent right now");
		const _id = new ObjectId();
		const photoId = photo && randomBytes(16).toString('hex');
		try {
			await storeDm(
				{
					_id,
					conv,
					from: user.id,
					text,
					ts: new Date(),
					...(cid && { cid }),
					...(target && { re: target._id }),
					...(photo && { photo: { id: photoId, w: photo.w, h: photo.h } })
				},
				upload
			);
		} catch (e) {
			// Sent twice at the same moment: the other one stored it.
			const first = isDuplicate(e) && (await sentBefore());
			if (!first) throw e;
			return first;
		}
		// Unfriended between the check and the insert: don't leave a message behind.
		if ((await quietly(areFriends(user.id, other))) === false) {
			await Promise.all([dms.deleteOne({ _id }), dmPhotos.deleteMany(photosOf(conv, [_id]))]);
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
		const mine = { _id: new ObjectId(id), from: user.id };
		// In our chat as it is: what an ended one left behind isn't mine to erase any more. Erased wherever
		// it is a moment later, as the chat may be ending right now.
		if (
			!(await dms.findOne({ ...mine, conv }, { projection: { _id: 1 } })) ||
			!(await eraseMessage({ ...mine, conv: { $in: [conv, hiddenConv(conv)] } }))
		)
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
