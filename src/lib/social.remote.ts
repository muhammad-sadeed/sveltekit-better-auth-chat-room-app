import { command, form, query, getRequestEvent } from '$app/server';
import { error, invalid } from '@sveltejs/kit';
import { z } from 'zod';
import { TOO_MANY, overLimit, rateLimit } from '#lib/server/ratelimit.ts';
import {
	DM_KEEP,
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
	namesOf,
	trimConversation
} from '#lib/server/social.ts';
import { username } from '#lib/server/social-pure.ts';
import { rotateInboxes, topicOf } from '#lib/server/inbox-db.ts';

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
	// At most DM_KEEP messages per conversation, so fetching their timestamps is cheap.
	const accepted = docs.filter((f) => f.status === 'accepted');
	const convs = accepted.map((f) => f._id);
	const [incomingDms, latestDms] = await Promise.all([
		dms
			.find({ conv: { $in: convs }, from: { $ne: user.id } }, { projection: { conv: 1, ts: 1 } })
			.toArray(),
		dms
			.aggregate<{ _id: string; text: string; from: string; ts: Date }>([
				{ $match: { conv: { $in: convs } } },
				{ $sort: { conv: 1, ...NEWEST } },
				{
					$group: {
						_id: '$conv',
						text: { $first: '$text' },
						from: { $first: '$from' },
						ts: { $first: '$ts' }
					}
				}
			])
			.toArray()
	]);
	const latest = new Map(latestDms.map((m) => [m._id, m]));
	const unread = new Map<string, number>();
	for (const f of accepted) {
		const seen = f.read?.[user.id] ?? new Date(0);
		unread.set(f._id, incomingDms.filter((m) => m.conv === f._id && m.ts > seen).length);
	}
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
			last: { text: string; mine: boolean; ts: number } | null;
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
function lastOf(m: { text: string; from: string; ts: Date } | undefined, me: string) {
	return m ? { text: m.text.slice(0, 140), mine: m.from === me, ts: m.ts.getTime() } : null;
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
		friends().refresh();
		return { ok: 'You are now friends' };
	}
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
	const [gone] = await Promise.all([
		friendships.deleteOne({ _id: conv }),
		dms.deleteMany({ conv }),
		calls.deleteOne({ _id: conv })
	]);
	// The ex-friend may have kept my inbox topic (and I theirs): new ones for both.
	if (gone.deletedCount) await rotateInboxes(user.id, other);
	friends().refresh();
});

export const dmThread = query(username, async (name) => {
	const user = requireUser();
	const other = await friendId(user.id, name);
	const conv = pairKey(user.id, other);
	const [names, docs, pair, theirProfile, ring] = await Promise.all([
		namesOf([other]),
		dms.find({ conv }).sort(NEWEST).limit(DM_KEEP).toArray(),
		friendships.findOne({ _id: conv }, { projection: { read: 1 } }),
		profiles.findOne({ _id: other }, { projection: { lastSeen: 1 } }),
		calls.findOne({ _id: conv, ended: { $exists: false }, expiresAt: { $gt: new Date() } })
	]);
	const lastSeen = theirProfile?.lastSeen?.getTime() ?? null;
	// Viewing the thread marks it read. Conditional, so the 3s poll only writes when something new arrived.
	const newest = docs.find((m) => m.from === other)?.ts;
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
		messages: docs.reverse().map((m) => ({
			id: m._id!.toString(),
			mine: m.from === user.id,
			text: m.text,
			ts: m.ts.getTime()
		}))
	};
});

export const sendDm = command(
	z.object({ username, text: z.string().trim().min(1).max(MAX_DM) }),
	async ({ username: name, text }) => {
		const user = requireUser();
		await rateLimit(`dm:${user.id}`, 30, 60);
		const other = await friendId(user.id, name);
		const conv = pairKey(user.id, other);
		const { insertedId } = await dms.insertOne({ conv, from: user.id, text, ts: new Date() });
		// Unfriended between the check and the insert: don't leave a message behind.
		if (!(await areFriends(user.id, other))) {
			await dms.deleteOne({ _id: insertedId });
			error(404, 'Not friends');
		}
		await trimConversation(conv);
		dmThread(name).refresh();
		// The friend's poke inbox, so the client can tell their tabs right away (still friends?).
		return { inbox: (await areFriends(user.id, other)) ? await topicOf(other) : null };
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
