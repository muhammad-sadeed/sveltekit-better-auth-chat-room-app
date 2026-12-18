import { BETTER_AUTH_SECRET } from '$app/env/private';
import { db } from './mongo.ts';
import { makeTicketSigner } from './tickets.ts';

/** Rooms nobody has opened for this long are deleted by MongoDB's TTL monitor. */
const ROOM_IDLE_TTL_SECONDS = 30 * 24 * 3600;

/** Accepts old 6-char and new 10-char codes. */
export const ROOM_CODE = /^[A-Z2-9]{6,10}$/;

export const rooms = db.collection<{
	_id: string;
	ownerId: string;
	createdAt: Date;
	lastUsedAt: Date;
}>('rooms');

// Idempotent; runs once per server instance.
rooms
	.createIndex({ lastUsedAt: 1 }, { expireAfterSeconds: ROOM_IDLE_TTL_SECONDS })
	.catch((err) => console.error('Failed to create rooms TTL index:', err));

/** Marks a room as used (resetting its expiry). Returns false if it doesn't exist. */
export async function touchRoom(code: string) {
	const res = await rooms.updateOne({ _id: code }, { $set: { lastUsedAt: new Date() } });
	return res.matchedCount > 0;
}

export const ticketSigner = makeTicketSigner(BETTER_AUTH_SECRET);
