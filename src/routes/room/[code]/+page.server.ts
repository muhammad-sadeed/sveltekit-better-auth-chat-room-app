import { redirect } from '@sveltejs/kit';
import { openRoom } from '#lib/server/open-room.ts';
import { loginPath } from '#lib/server/after-login.ts';

export const load = async ({ params, locals, url }) => {
	if (!locals.user) redirect(303, loginPath(url.search));

	const room = await openRoom(locals.user.id, params.code.toUpperCase());
	if (!room) redirect(303, '/welcome');
	return room;
};
