import { command, form, getRequestEvent } from '$app/server';
import { error, invalid } from '@sveltejs/kit';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { TOO_MANY, overLimit, rateLimit } from '#lib/server/ratelimit.ts';
import { REPORT_PHOTO_DAYS, dmPhotos, reportPhotos, roomFor } from '#lib/server/dm-photos.ts';
import { REASONS, reports } from '#lib/server/reports.ts';
import { dms, profiles } from '#lib/server/social.ts';
import { username } from '#lib/server/social-pure.ts';

function requireUser() {
	const { locals } = getRequestEvent();
	if (!locals.user) error(401, 'Not signed in');
	return locals.user;
}

/**
 * Copies a photo for the admins, so the report still shows it once the message is deleted or the
 * photo made room. Reported again: the same copy, kept longer. Null if it's gone or there's no room.
 */
async function copyPhoto(_id: string | undefined) {
	if (!_id) return null;
	const expiresAt = new Date(Date.now() + REPORT_PHOTO_DAYS * 24 * 3600_000);
	if ((await reportPhotos.updateOne({ _id }, { $set: { expiresAt } })).matchedCount) return _id;
	const photo = await dmPhotos.findOne({ _id });
	if (!photo || !(await roomFor(photo.size))) return null;
	const { data, type } = photo;
	await reportPhotos.updateOne({ _id }, { $set: { data, type, expiresAt } }, { upsert: true });
	return _id;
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
	z.object({ username, reason, details }),
	async ({ username: name, reason, details }) => {
		const user = requireUser();
		await rateLimit(`report:user:${user.id}`, 10, 3600);
		const target = await profiles.findOne({ username: name });
		if (!target) error(404, 'Not found');
		if (target._id === user.id) error(400, "You can't report yourself");
		await reports.insertOne({
			kind: 'user',
			reporterId: user.id,
			targetUserId: target._id,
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
		if (!ObjectId.isValid(messageId)) error(404, 'Not found');
		const msg = await dms.findOne({ _id: new ObjectId(messageId) });
		// Must be a conversation you're in, and a message the other side wrote.
		if (!msg || !msg.conv.split(':').includes(user.id) || msg.from === user.id || msg.deleted)
			error(404, 'Not found');
		const photo = msg.photo && { photo: await copyPhoto(msg.photo.id) };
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
