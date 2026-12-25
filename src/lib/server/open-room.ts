import { error } from '@sveltejs/kit';
import { ROOM_CODE, ticketSigner, touchRoom } from './rooms.ts';
import { iceServersFor, roomKeyOf } from './ice.ts';
import { blockedBy, handleOf } from './social.ts';
import { rateLimit } from './ratelimit.ts';

/** Everything needed to join a room (the room page, and the app's openRoom). Null: pick a username first. */
export async function openRoom(userId: string, code: string) {
	if (!ROOM_CODE.test(code)) error(404, 'Room not found');
	await rateLimit(`join:${userId}`, 30, 600);
	const [exists, name, blocked] = await Promise.all([
		touchRoom(code),
		handleOf(userId),
		blockedBy(userId)
	]);
	if (!exists) error(404, 'Room not found');
	if (!name) return null;

	return {
		code,
		roomKey: roomKeyOf(code),
		iceServers: iceServersFor(),
		ticketKey: ticketSigner.publicKey,
		me: { id: userId, name },
		/** People I blocked: the client hides them (nothing else could, a room has no server). */
		blocked
	};
}
