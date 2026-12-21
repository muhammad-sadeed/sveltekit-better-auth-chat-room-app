import { command, form, query, getRequestEvent } from '$app/server';
import { error, invalid } from '@sveltejs/kit';
import { Binary, ObjectId } from 'mongodb';
import { z } from 'zod';
import { sniffImage } from '#lib/chat/protocol.ts';
import { auth } from '#lib/server/auth.ts';
import { avatars, MAX_AVATAR, type AvatarType } from '#lib/server/avatars.ts';
import { db } from '#lib/server/mongo.ts';
import { TOO_MANY, overLimit } from '#lib/server/ratelimit.ts';
import {
	HOLD_DAYS,
	RESERVED,
	heldByOther,
	indexes,
	profiles,
	usernameHolds
} from '#lib/server/social.ts';
import { safeImage, username } from '#lib/server/social-pure.ts';
import { friends, myUsername } from './social.remote.ts';

function requireUser() {
	const { locals } = getRequestEvent();
	if (!locals.user) error(401, 'Not signed in');
	return locals.user;
}

function isDuplicate(e: unknown) {
	return !!e && typeof e === 'object' && 'code' in e && e.code === 11000;
}

async function setImage(userId: string, image: string | null) {
	const ctx = await auth.$context;
	await ctx.internalAdapter.updateUser(userId, { image });
}

export const myProfile = query(async () => {
	const user = requireUser();
	const [doc, profile] = await Promise.all([
		db.collection('user').findOne({ _id: new ObjectId(user.id) }, { projection: { image: 1 } }),
		profiles.findOne({ _id: user.id })
	]);
	return {
		name: user.name,
		email: user.email,
		username: profile?.username ?? null,
		image: safeImage(doc?.image ?? user.image, user.id)
	};
});

export const uploadAvatar = form(
	z.object({ file: z.file().max(MAX_AVATAR, 'Image is too large (max 200 KB)') }),
	async ({ file }, issue) => {
		const user = requireUser();
		if (await overLimit(`avatar:${user.id}`, 20, 3600)) invalid(issue.file(TOO_MANY));
		if (file.size > MAX_AVATAR) invalid(issue.file('Image is too large (max 200 KB)'));
		const bytes = new Uint8Array(await file.arrayBuffer());
		if (bytes.length > MAX_AVATAR) invalid(issue.file('Image is too large (max 200 KB)'));
		const type = sniffImage(bytes);
		if (type !== 'image/png' && type !== 'image/jpeg' && type !== 'image/webp')
			invalid(issue.file('Use a PNG, JPEG or WebP image'));
		const updatedAt = new Date();
		const image = `/api/avatar/${user.id}?v=${updatedAt.getTime()}`;
		// user.image first: if the account was deleted meanwhile this throws, so no orphaned avatar.
		await setImage(user.id, image);
		await avatars.updateOne(
			{ _id: user.id },
			{ $set: { data: new Binary(bytes), type: type as AvatarType, updatedAt } },
			{ upsert: true }
		);
		myProfile().refresh();
		friends().refresh();
		return { image };
	}
);

export const removeAvatar = command(async () => {
	const user = requireUser();
	await avatars.deleteOne({ _id: user.id });
	await setImage(user.id, null);
	myProfile().refresh();
	friends().refresh();
});

export const changeUsername = form(z.object({ username }), async ({ username }, issue) => {
	const user = requireUser();
	const current = (await profiles.findOne({ _id: user.id }))?.username;
	if (!current) invalid(issue.username('Choose a username first'));
	if (current === username) return { username, unchanged: true };
	// Probing names is cheap, so cap attempts separately from the (stricter) rename limit.
	if (await overLimit(`username:${user.id}`, 10, 3600)) invalid(issue.username(TOO_MANY));
	if (RESERVED.has(username) || (await heldByOther(username, user.id)))
		invalid(issue.username('That username is taken'));
	const since = new Date(Date.now() - HOLD_DAYS * 24 * 3600 * 1000);
	const recent = ((await profiles.findOne({ _id: user.id }))?.renames ?? []).filter(
		(d) => d > since
	);
	if (recent.length >= 3)
		invalid(issue.username('You can change your username 3 times per 30 days'));
	await indexes;
	// Hold the old name first so there's no window where someone else can grab it.
	await usernameHolds.updateOne(
		{ _id: current },
		{ $set: { userId: user.id, until: new Date(Date.now() + HOLD_DAYS * 24 * 3600 * 1000) } },
		{ upsert: true }
	);
	try {
		await profiles.updateOne(
			{ _id: user.id },
			{ $set: { username, renames: [...recent, new Date()] } }
		);
	} catch (e) {
		await usernameHolds.deleteOne({ _id: current, userId: user.id });
		if (!isDuplicate(e)) throw e;
		invalid(issue.username('That username is taken'));
	}
	// Someone renamed away from this name a moment ago and their hold landed after our check: give it back.
	if (await heldByOther(username, user.id)) {
		await profiles.updateOne({ _id: user.id }, { $set: { username: current!, renames: recent } });
		await usernameHolds.deleteOne({ _id: current, userId: user.id });
		invalid(issue.username('That username is taken'));
	}
	// Reclaiming a name we held releases that hold.
	await usernameHolds.deleteOne({ _id: username, userId: user.id });
	myUsername().refresh();
	myProfile().refresh();
	friends().refresh();
	return { username, unchanged: false };
});
