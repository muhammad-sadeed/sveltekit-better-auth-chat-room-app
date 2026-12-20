import { error, redirect } from '@sveltejs/kit';
import { ROOM_CODE, ticketSigner, touchRoom } from '#lib/server/rooms.ts';
import { iceServersFor, roomKeyOf } from '#lib/server/ice.ts';
import { rateLimit } from '#lib/server/ratelimit.ts';

export const load = async ({ params, locals }) => {
	if (!locals.user) redirect(303, '/login');

	const code = params.code.toUpperCase();
	if (!ROOM_CODE.test(code)) error(404, 'Room not found');
	await rateLimit(`join:${locals.user.id}`, 30, 600);
	if (!(await touchRoom(code))) error(404, 'Room not found');

	return {
		code,
		roomKey: roomKeyOf(code),
		iceServers: iceServersFor(locals.user.id),
		ticketKey: ticketSigner.publicKey,
		me: { id: locals.user.id, name: locals.user.name }
	};
};
