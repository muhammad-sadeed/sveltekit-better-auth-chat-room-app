import { command, form, getRequestEvent } from '$app/server';
import { error, invalid } from '@sveltejs/kit';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { REPORTER_PHOTO_BYTES, REPORT_PHOTO_BYTES } from '#lib/chat/dm.ts';
import { TOO_MANY, overLimit, rateLimit } from '#lib/server/ratelimit.ts';
import { REPORT_PHOTO_DAYS, bytesIn, dmPhotos, reportPhotos } from '#lib/server/dm-photos.ts';
import { REASONS, reports } from '#lib/server/reports.ts';
import { NEWEST, dms, findUser, hiddenConv, pairKey } from '#lib/server/social.ts';
import { username } from '#lib/server/social-pure.ts';
import { userIdArg } from '#lib/server/admin-pure.ts';

function requireUser() {
	const { locals } = getRequestEvent();
	if (!locals.user) error(401, 'Not signed in');
	return locals.user;
}

/**
 * Copies a photo for the admins, so the report still shows it once the message is deleted or the
 * photo made room. Reported again: the same copy, kept longer. Null if it's gone, or if the copies'
 * own space (or `by`'s part of it for today) is full.
 */
async function copyPhoto(_id: string | undefined, by: string) {
	if (!_id) return null;
	const expiresAt = new Date(Date.now() + REPORT_PHOTO_DAYS * 24 * 3600_000);
	if ((await reportPhotos.updateOne({ _id }, { $set: { expiresAt } })).matchedCount) return _id;
	const photo = await dmPhotos.findOne({ _id });
	if (!photo) return null;
	const { data, type, size } = photo;
	const at = new Date();
	await reportPhotos.updateOne(
		{ _id },
		{ $set: { data, type, size, by, at, expiresAt } },
		{ upsert: true }
	);
	// Counted with it in: copies made at the same time see each other.
	// If that can't be read the report goes without the photo, never missing altogether.
	const [all, theirs] = await Promise.all([
		bytesIn(reportPhotos).catch(() => Infinity),
		reportPhotos
			.aggregate<{ size: number }>([
				{ $match: { by, at: { $gt: new Date(at.getTime() - 24 * 3600_000) } } },
				{ $group: { _id: null, size: { $sum: '$size' } } }
			])
			.next()
	]);
	if (all <= REPORT_PHOTO_BYTES && (theirs?.size ?? 0) <= REPORTER_PHOTO_BYTES) return _id;
	await reportPhotos.deleteOne({ _id });
	return null;
}

/** Newest messages `from` sent `me`, in our chat or the one that ended; at most 3 photos. */
async function recentMessages(from: string, me: string) {
	const conv = pairKey(from, me);
	const docs = await dms
		.find({
			conv: { $in: [conv, hiddenConv(conv)] },
			from,
			deleted: { $ne: true },
			expiresAt: { $not: { $lte: new Date() } } // TTL deletes lag
		})
		.sort(NEWEST)
		.limit(20)
		.toArray();
	const copied = docs.filter((m) => m.photo).slice(0, 3);
	const photos = new Map<unknown, string | null>();
	// One by one: at once, the last ones that fit could all be refused.
	for (const m of copied) photos.set(m, await copyPhoto(m.photo?.id, me));
	return docs.map((m) => ({
		text: m.photo ? '[Photo]' : m.text.slice(0, 1000),
		ts: m.ts,
		...(photos.has(m) && { photo: photos.get(m) })
	}));
}

const reason = z.enum(REASONS);
const details = z.string().trim().max(1000).default('');

export const reportBug = form(
	z.object({
		details: z.string().trim().min(5).max(2000),
		page: z.string().max(200).optional()
	}),
	async (data, issue) => {
		const user = requireUser();
		if (await overLimit(`report:bug:${user.id}`, 10, 3600)) invalid(issue.details(TOO_MANY));
		await reports.insertOne({
			kind: 'bug',
			reporterId: user.id,
			reason: 'bug',
			details: data.details,
			...(data.page && { page: data.page }),
			userAgent: (getRequestEvent().request.headers.get('user-agent') ?? '').slice(0, 300),
			status: 'open',
			createdAt: new Date()
		});
		return { ok: true };
	}
);

export const reportUser = command(
	z.object({
		username,
		id: userIdArg.optional(),
		reason,
		details,
		/** Attach their newest messages to me. */
		messages: z.boolean().default(false)
	}),
	async ({ username: name, id, reason, details, messages }) => {
		const user = requireUser();
		await rateLimit(`report:user:${user.id}`, 10, 3600);
		await rateLimit(`report:userday:${user.id}`, 30, 24 * 3600); // reports have no end date
		const target = await findUser(name, id);
		if (!target) error(404, 'Not found');
		if (target === user.id) error(400, "You can't report yourself");
		await reports.insertOne({
			kind: 'user',
			reporterId: user.id,
			targetUserId: target,
			...(messages && { messages: await recentMessages(target, user.id) }),
			reason,
			details,
			status: 'open',
			createdAt: new Date()
		});
		return { ok: true };
	}
);

export const reportMessage = command(
	z.object({ messageId: z.string(), reason, details }),
	async ({ messageId, reason, details }) => {
		const user = requireUser();
		await rateLimit(`report:message:${user.id}`, 10, 3600);
		await rateLimit(`report:messageday:${user.id}`, 30, 24 * 3600);
		if (!ObjectId.isValid(messageId)) error(404, 'Not found');
		const msg = await dms.findOne({ _id: new ObjectId(messageId) });
		// Must be a conversation you're in, and a message the other side wrote.
		if (!msg || !msg.conv.split(':').includes(user.id) || msg.from === user.id || msg.deleted)
			error(404, 'Not found');
		const photo = msg.photo && { photo: await copyPhoto(msg.photo.id, user.id) };
		await reports.insertOne({
			kind: 'message',
			reporterId: user.id,
			targetUserId: msg.from,
			message: {
				id: messageId,
				text: msg.photo ? '[Photo]' : msg.text,
				ts: msg.ts,
				from: msg.from,
				...photo
			},
			reason,
			details,
			status: 'open',
			createdAt: new Date()
		});
		return { ok: true };
	}
);
