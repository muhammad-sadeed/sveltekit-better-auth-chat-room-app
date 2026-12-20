import { redirect } from '@sveltejs/kit';

// Signed out: redirect before the home page's code is loaded or rendered (cheaper cold start than
// letting getUser() redirect mid-render).
export function load({ locals }) {
	if (!locals.user) redirect(307, '/login');
}
