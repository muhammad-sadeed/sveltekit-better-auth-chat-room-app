import { error } from '@sveltejs/kit';
import { isAdmin } from '#lib/server/admin.ts';

export function load({ locals }) {
	// 404 for everyone else (signed out too), so /admin's existence isn't revealed.
	if (!locals.user || !isAdmin(locals.user.id)) error(404, 'Not found');
	return {};
}
