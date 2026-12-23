import { error, redirect } from '@sveltejs/kit';
import { loginPath } from '#lib/server/after-login.ts';
import { USERNAME } from '#lib/server/social.ts';

export const load = ({ locals, params, url }) => {
	if (!locals.user) redirect(303, loginPath(url.search));
	const username = params.username.toLowerCase();
	if (!USERNAME.test(username)) error(404, 'Not found');
	return { username };
};
