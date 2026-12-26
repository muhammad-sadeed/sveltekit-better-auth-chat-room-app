import { createHash } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { waitUntil } from '@vercel/functions';
import { ObjectId } from 'mongodb';
import {
	APNS_KEY,
	APPLE_SIGNIN_KEY,
	BETTER_AUTH_SECRET,
	BETTER_AUTH_URL,
	FCM_SERVICE_ACCOUNT
} from '$app/env/private';
import { dmText } from '#lib/chat/dm.ts';
import { cleanName } from '#lib/chat/protocol.ts';
import { apns } from './apns.ts';
import { fcm } from './fcm.ts';
import { db, ensureIndexes } from './mongo.ts';
import {
	iphone,
	phone,
	pushFor,
	sealPush,
	vapidKeys,
	type PushKind,
	type PushMessage
} from './push-pure.ts';
import { cooldown, rateLimit } from './ratelimit.ts';

const vapid = vapidKeys(BETTER_AUTH_SECRET);
/** Browsers subscribe with this (applicationServerKey). */
export const pushKey = vapid.publicKey;
const phones = fcm(FCM_SERVICE_ACCOUNT);
const iphones = apns(APNS_KEY || APPLE_SIGNIN_KEY);

/** How long a sign-in lasts without use (better-auth's session, set in auth.ts, which imports this file). */
export const SESSION_SEC = 30 * 24 * 3600;

type Browser = { endpoint: string; p256dh: string; auth: string; token?: never; key?: never };
/** An iPhone's VoIP token (rings CallKit; none until the app has one) and APNs host. */
type Ios = { voip: string | null; sandbox: boolean };
/**
 * The native app: its notification token (FCM's, or with `ios` APNs') and the key only it and we have.
 */
type Phone = { token: string; key: string; ios?: Ios; endpoint?: never };

/** Browsers and phones that want notifications. Each has one owner: whoever registered there last. */
export const pushSubs = db.collection<
	{
		_id: string; // sha256 of the endpoint or token
		userId: string;
		/** better-auth session id: the session going away takes the subscription with it (see auth.ts). */
		sid: string;
		/** Last renewed: by a page load, or with its session (see auth.ts). */
		at: Date;
	} & (Browser | Phone)
>('pushSubs');
ensureIndexes(pushSubs, [
	{ key: { userId: 1, at: -1 } },
	{ key: { sid: 1 } },
	{ key: { 'ios.voip': 1 }, sparse: true },
	// Sessions expire this long after they were last extended, without telling anyone.
	{ key: { at: 1 }, expireAfterSeconds: SESSION_SEC }
]);

const MAX_PER_USER = 10;
export const subId = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex');

type Owner = { userId: string; sid: string };

export async function savePushSub(sub: Owner & { endpoint: string; p256dh: string; auth: string }) {
	await save(subId(sub.endpoint), sub);
}

/** Throws 501 when that phone system isn't set up, 429, or 400 for values that can't be tokens or a key. */
export async function savePhone({
	userId,
	sid,
	token,
	key,
	ios
}: Owner & { token: string; key: string; ios?: unknown }) {
	const apple = ios !== undefined;
	if (!(apple ? iphones : phones)) error(501, "Notifications aren't set up");
	await rateLimit(`push:${userId}`, 60, 600);
	const data = apple ? iphone.safeParse({ token, key, ios }) : phone.safeParse({ token, key });
	if (!data.success) error(400, "This phone's notification address isn't valid");
	await save(subId(data.data.token), { userId, sid, ...data.data });
}

/** Only the caller's own; anything else is left alone without saying so. */
export async function dropPhone(userId: string, token: string) {
	await rateLimit(`push:${userId}`, 60, 600);
	const data = phone.shape.token.safeParse(token);
	if (data.success) await pushSubs.deleteOne({ _id: subId(data.data), userId });
}

async function save(_id: string, sub: Owner & (Browser | Phone)) {
	const ios = (sub as Partial<Phone>).ios;
	await pushSubs.updateOne(
		{ _id },
		{ $set: { ...sub, at: new Date() }, ...(!ios && { $unset: { ios: '' } }) },
		{ upsert: true }
	);
	// An iPhone that got a new APNs token keeps its VoIP one: it must not ring once per old entry.
	if (ios?.voip) await pushSubs.deleteMany({ 'ios.voip': ios.voip, _id: { $ne: _id } });
	const old = await pushSubs
		.find({ userId: sub.userId }, { projection: { _id: 1 } })
		.sort({ at: -1 })
		.skip(MAX_PER_USER)
		.toArray();
	if (old.length) await pushSubs.deleteMany({ _id: { $in: old.map((d) => d._id) } });
}

/** Runs after the response (Vercel keeps the function alive for it); a failure only gets logged. */
export function inBackground(job: () => Promise<unknown>) {
	waitUntil(
		job().catch((e) => console.error('push failed:', (e as Error)?.name)) // never endpoints or text
	);
}

type From = { id: string; name: string };

/** Notifies `to`'s browsers about something `from` did. Doesn't slow down or fail the caller. */
export function push(to: string, kind: PushKind, from: From, text?: string) {
	const at = Date.now();
	inBackground(async () => {
		// Asking, cancelling and asking again would ring a stranger's phone each time.
		if (kind === 'request' && !(await cooldown(`pushreq:${from.id}:${to}`, 24 * 3600))) return;
		await deliver(to, kind, from, { at, text });
	});
}

/**
 * After a message was deleted: if the friend hasn't read it yet, their notification shows the
 * author's newest unread message instead, or "Message deleted".
 */
export function pushDeleted(id: ObjectId) {
	const at = Date.now();
	inBackground(async () => {
		const gone = await db.collection('dms').findOne({ _id: id });
		if (!gone) return;
		const { conv, from } = gone;
		const to = (conv as string).split(':').find((u) => u !== from)!;
		const friendship = await db
			.collection<{ _id: string; read?: Record<string, Date> }>('friendships')
			.findOne({ _id: conv });
		const read = friendship?.read?.[to] ?? new Date(0);
		if (!friendship || gone.ts <= read) return;
		const [left, author] = await Promise.all([
			db
				.collection<{ ts: Date; text: string; photo?: object }>('dms')
				.findOne(
					{ conv, from, ts: { $gt: read }, deleted: { $exists: false } },
					{ sort: { ts: -1, _id: -1 } }
				),
			db.collection('user').findOne({ _id: new ObjectId(from as string) })
		]);
		if (!author || (left && left.ts > gone.ts)) return; // it shows a newer message already
		const text = dmText(left ?? { text: '', deleted: true });
		await deliver(to, 'dmgone', { id: from, name: author.name }, { at, text });
	});
}

/**
 * Sends to `to`'s browsers and phones (`only`: just these) and returns the ids of those that may have got it, or
 * null if there was no one to tell. `at` (ms): devices ignore news older than what they had last.
 */
export async function deliver(
	to: string,
	kind: PushKind,
	from: From,
	{ at, text, only }: { at: number; text?: string; only?: string[] }
) {
	const all = await pushSubs.find({ userId: to, ...(only && { _id: { $in: only } }) }).toArray();
	if (!all.length) return null;
	const [sessions, profile] = await Promise.all([
		db
			.collection('session')
			.find(
				{ _id: { $in: all.map((s) => new ObjectId(s.sid)) }, expiresAt: { $gt: new Date() } },
				{ projection: { _id: 1 } }
			)
			.toArray(),
		db
			.collection<{ _id: string; username: string }>('profiles')
			.findOne({ _id: from.id }, { projection: { username: 1 } })
	]);
	// Sessions also end without anyone hearing of it (they expire): checked on every push.
	const live = new Set(sessions.map((s) => String(s._id)));
	const subs = all.filter((s) => live.has(s.sid));
	const ended = all.filter((s) => !live.has(s.sid)).map((s) => s.sid);
	if (ended.length) await pushSubs.deleteMany({ sid: { $in: ended } });
	if (!subs.length || !profile) return null;
	const { message, ttl, urgency } = pushFor(
		kind,
		{ name: cleanName(from.name), username: profile.username },
		text
	);
	/** Straight to Apple. A ring in CallKit needs no `callover`: it asks `callState` itself. */
	async function toIphone(sub: (typeof subs)[number] & Phone, ios: Ios) {
		if (kind === 'callover' && ios.voip) return [];
		const data = sealPush(sub.key, JSON.stringify({ ...message, at, kind }));
		const to = { sandbox: ios.sandbox, data, ttl, urgency };
		if (kind === 'call' && ios.voip) {
			const rung = await batch!.send(ios.voip, { ...to, voip: true });
			if (rung !== 'gone') return rung === 'failed' ? [] : [sub._id];
			// The ring arrives as a notification instead.
			await pushSubs.updateOne({ _id: sub._id }, { $set: { 'ios.voip': null } });
		}
		const { tag, silent } = message as PushMessage;
		const result = await batch!.send(sub.token, {
			...to,
			tag,
			silent: silent || kind === 'callover',
			key: sub.key
		});
		if (result === 'gone') await pushSubs.deleteOne({ _id: sub._id });
		return result === 'sent' || result === 'unknown' ? [sub._id] : [];
	}
	// Only loaded where there's a browser to notify.
	const webPush = subs.some((s) => s.token === undefined) ? await import('web-push') : null;
	const batch = subs.some((s) => s.token !== undefined && s.ios) ? iphones?.open() : undefined;
	const got = await Promise.all(
		subs.map(async (s) => {
			if (s.token !== undefined) {
				if (s.ios) return batch ? toIphone(s, s.ios) : [];
				if (!phones) return [];
				const data = sealPush(s.key, JSON.stringify({ ...message, at, kind }));
				const result = await phones.send(s.token, data, { ttl, urgency });
				if (result === 'gone') await pushSubs.deleteOne({ _id: s._id });
				return result === 'sent' || result === 'unknown' ? [s._id] : [];
			}
			try {
				// Follows no redirects (plain https.request).
				await webPush!.sendNotification(
					{ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
					JSON.stringify({ ...message, at }),
					{
						vapidDetails: { subject: BETTER_AUTH_URL.replace(/^http:/, 'https:'), ...vapid },
						TTL: ttl,
						urgency,
						// While the device is offline, only the newest of a topic is kept. "Missed call" has its
						// own: a later ring, or its end, must not replace it.
						topic: subId((kind === 'missed' ? 'missed:' : '') + message.tag).slice(0, 32),
						timeout: 5000
					}
				);
			} catch (e) {
				const { statusCode, code } = e as { statusCode?: number; code?: string };
				if (statusCode === 404 || statusCode === 410) await pushSubs.deleteOne({ _id: s._id });
				else console.error('push not delivered:', statusCode ?? code ?? (e as Error)?.name);
				if (statusCode) return []; // refused; without an answer it may have arrived
			}
			return [s._id];
		})
	).finally(() => batch?.close());
	return got.flat();
}
