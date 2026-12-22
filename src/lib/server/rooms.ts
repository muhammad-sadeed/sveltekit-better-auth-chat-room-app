import { BETTER_AUTH_SECRET } from '$app/env/private';
import { db, ensureIndexes } from './mongo.ts';
import { makeTicketSigner } from './tickets.ts';

/** A room nobody has had open for this long is deleted by MongoDB's TTL monitor. */
const ROOM_EMPTY_MS = 30 * 60 * 1000;
/** Only for rooms without `expiresAt` (made before it existed): they keep the old rule until next opened. */
const ROOM_IDLE_TTL_SECONDS = 30 * 24 * 3600;

/** Accepts old 6-char and new 10-char codes. */
export const ROOM_CODE = /^[A-Z2-9]{6,10}$/;

export const rooms = db.collection<{
	_id: string;
	ownerId: string;
	createdAt: Date;
	lastUsedAt: Date;
	expiresAt?: Date;
}>('rooms');

// Idempotent; runs once per server instance.
ensureIndexes(rooms, [
	{ key: { lastUsedAt: 1 }, expireAfterSeconds: ROOM_IDLE_TTL_SECONDS },
	{ key: { expiresAt: 1 }, expireAfterSeconds: 0 }
]);

/** The fields that record a room as in use right now. */
export function roomInUse() {
	const now = Date.now();
	return { lastUsedAt: new Date(now), expiresAt: new Date(now + ROOM_EMPTY_MS) };
}

/** Marks a room as used (resetting its expiry). Returns false if it doesn't exist. */
export async function touchRoom(code: string) {
	const res = await rooms.updateOne({ _id: code }, { $set: roomInUse() });
	return res.matchedCount > 0;
}

export const ticketSigner = makeTicketSigner(BETTER_AUTH_SECRET);
