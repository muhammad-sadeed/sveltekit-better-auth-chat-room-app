import { command, form, getRequestEvent } from '$app/server';
import { error, redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { roomInUse, rooms, ticketSigner, touchRoom } from '#lib/server/rooms.ts';

import { TOO_MANY, overLimit, rateLimit } from '#lib/server/ratelimit.ts';
import { ROOM_CODE } from '#lib/server/rooms.ts';
import { parseRoomCode } from '#lib/room-code.ts';
import { handleOf } from '#lib/server/social.ts';
import { mintHandoff as mint } from '#lib/server/handoffs.ts';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (no 0/O/1/I): no modulo bias

/** 10 chars × 5 bits = 50 bits, so codes can't be enumerated. Old 6-char rooms still work. */
function makeCode() {
	const bytes = crypto.getRandomValues(new Uint8Array(10));
	return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

function requireUser() {
	const { locals } = getRequestEvent();
	if (!locals.user) error(401, 'Not signed in');
	return locals.user;
}

export const createRoom = form('unchecked', async () => {
	const user = requireUser();
	if (await overLimit(`create:${user.id}`, 20, 3600)) return { error: TOO_MANY };
	let code = '';
	for (let i = 0; i < 5 && !code; i++) {
		const candidate = makeCode();
		try {
			await rooms.insertOne({
				_id: candidate,
				ownerId: user.id,
				createdAt: new Date(),
				...roomInUse()
			});
			code = candidate;
		} catch (e: unknown) {
			if (!(e && typeof e === 'object' && 'code' in e && e.code === 11000)) throw e; // 11000 = duplicate key, retry
		}
	}
	if (!code) error(500, 'Could not create room');
	redirect(303, `/room/${code}`);
});

export const joinRoom = form(
	// A code (rooms show it with a space in the middle) or a pasted invite link.
	z.object({
		code: z
			.string()
			.max(300, "That's not a room code")
			.transform((s) => parseRoomCode(s) ?? '')
			.pipe(z.string().min(1, "That's not a room code"))
	}),
	async ({ code }) => {
		const user = requireUser();
		if (await overLimit(`join:${user.id}`, 30, 600)) return { error: TOO_MANY };
		if (!(await touchRoom(code))) return { error: 'Room not found' };
		redirect(303, `/room/${code}`);
	}
);

/**
 * Sent by an open room page so the room isn't deleted as empty. False once the room is gone;
 * never recreates it.
 */
export const roomCheckIn = command(
	z.object({ code: z.string().regex(ROOM_CODE) }),
	async ({ code }) => {
		const user = requireUser();
		await rateLimit(`checkin:${user.id}`, 60, 600);
		return touchRoom(code);
	}
);

/**
 * Signs "this WebRTC peer id belongs to this user" so other peers can trust the @username shown.
 * Valid only for this room and this peer id, for 24h.
 */
export const roomTicket = command(
	z.object({
		code: z.string().trim().toUpperCase().regex(ROOM_CODE),
		peerId: z.string().min(1).max(64)
	}),
	async ({ code, peerId }) => {
		const user = requireUser();
		await rateLimit(`ticket:${user.id}`, 60, 600);
		const [room, name] = await Promise.all([
			rooms.findOne({ _id: code }, { projection: { _id: 1 } }),
			handleOf(user.id)
		]);
		if (!room) error(404, 'Room not found');
		if (!name) error(403, 'Pick a username first');
		return ticketSigner.sign({
			code,
			peerId,
			userId: user.id,
			name,
			exp: Date.now() + 24 * 3600 * 1000
		});
	}
);

/** One-time, 60s token that signs the Android bubble WebView in as this user (see /api/handoff). */
export const mintHandoff = command(async () => {
	const user = requireUser();
	await rateLimit(`handoff:${user.id}`, 10, 600);
	return mint(user.id, getRequestEvent().locals.session!.createdAt);
});
