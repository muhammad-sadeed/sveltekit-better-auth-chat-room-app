import { error, redirect } from '@sveltejs/kit';
import { USERNAME } from '#lib/server/social.ts';

export const load = ({ locals, params }) => {
	if (!locals.user) redirect(303, '/login');
	const username = params.username.toLowerCase();
	if (!USERNAME.test(username)) error(404, 'Not found');
	return { username };
};
