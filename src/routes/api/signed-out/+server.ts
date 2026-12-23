import { redirect } from '@sveltejs/kit';
import { loginPath } from '#lib/server/after-login.ts';

/**
 * Where a page goes when one of its queries finds the session gone (`userOrLogin`). Not a page, so the
 * browser loads it for real: nothing of the account stays in memory, and the query never settles. A
 * redirect to a page would settle it with `undefined` when two of them race, and crash the open page.
 */
export function GET({ locals, request }) {
	if (locals.user) redirect(303, '/'); // signed in again meanwhile
	redirect(303, loginPath(URL.parse(request.headers.get('referer') ?? '')?.search ?? ''));
}
