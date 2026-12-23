import { redirect } from '@sveltejs/kit';
import { isAdmin } from '#lib/server/admin.ts';

// Signed out: redirect before the home page's code is loaded or rendered (cheaper cold start than
// letting getUser() redirect mid-render).
export function load({ locals }) {
	if (!locals.user) redirect(307, '/login');
	// `admin` only shows the Admin button (/admin checks for itself); `userId` keys the Rejoin memory.
	return { admin: isAdmin(locals.user.id), userId: locals.user.id };
}
