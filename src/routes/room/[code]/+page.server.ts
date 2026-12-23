import { error, redirect } from '@sveltejs/kit';
import { ROOM_CODE, ticketSigner, touchRoom } from '#lib/server/rooms.ts';
import { iceServersFor, roomKeyOf } from '#lib/server/ice.ts';
import { blockedBy, handleOf } from '#lib/server/social.ts';
import { loginPath } from '#lib/server/after-login.ts';
import { rateLimit } from '#lib/server/ratelimit.ts';

export const load = async ({ params, locals, url }) => {
	if (!locals.user) redirect(303, loginPath(url.search));

	const code = params.code.toUpperCase();
	if (!ROOM_CODE.test(code)) error(404, 'Room not found');
	await rateLimit(`join:${locals.user.id}`, 30, 600);
	const [exists, name, blocked] = await Promise.all([
		touchRoom(code),
		handleOf(locals.user.id),
		blockedBy(locals.user.id)
	]);
	if (!exists) error(404, 'Room not found');
	if (!name) redirect(303, '/welcome');

	return {
		code,
		roomKey: roomKeyOf(code),
		iceServers: iceServersFor(),
		ticketKey: ticketSigner.publicKey,
		me: { id: locals.user.id, name },
		/** People I blocked: this page hides them (nothing else could, a room has no server). */
		blocked
	};
};
