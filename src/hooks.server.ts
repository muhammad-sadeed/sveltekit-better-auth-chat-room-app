import { svelteKitHandler } from 'better-auth/svelte-kit';
import { auth } from '#lib/server/auth.ts';

export async function handle({ event, resolve }) {
	const session = await auth.api.getSession({ headers: event.request.headers });
	event.locals.user = session?.user ?? null;
	event.locals.session = session?.session ?? null;
	// Android TWA launches at /?source=twa; remember it across the /login redirect (see #lib/android.ts).
	if (event.url.searchParams.get('source') === 'twa')
		event.cookies.set('p2p_android', '1', {
			path: '/',
			httpOnly: false,
			sameSite: 'lax',
			maxAge: 400 * 24 * 3600
		});
	const response = await svelteKitHandler({ event, resolve, auth, building: false });
	// Clickjacking (sign-out/delete-account forms), MIME sniffing, referrer leaks of room codes.
	response.headers.set('X-Frame-Options', 'DENY');
	response.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
	response.headers.set('X-Content-Type-Options', 'nosniff');
	// Routes may ask for stricter (e.g. /api/handoff: no-referrer).
	if (!response.headers.has('Referrer-Policy'))
		response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	return response;
}
