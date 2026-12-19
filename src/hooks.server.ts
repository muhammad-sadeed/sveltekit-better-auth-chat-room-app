import { svelteKitHandler } from 'better-auth/svelte-kit';
import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import { auth } from '#lib/server/auth.ts';
import { profiles } from '#lib/server/social.ts';
import { DB_DOWN, isDbDown } from '#lib/server/mongo.ts';

export async function handle({ event, resolve }) {
	let session;
	try {
		session = await auth.api.getSession({ headers: event.request.headers });
	} catch (e) {
		// Only the database can make this fail (better-auth wraps the driver error): 503 instead of a bare 500.
		console.error('getSession failed:', e);
		error(503, DB_DOWN);
	}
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
	await gate(event);
	const response = await svelteKitHandler({ event, resolve, auth, building: false });
	// Clickjacking (sign-out/delete-account forms), MIME sniffing, referrer leaks of room codes.
	response.headers.set('X-Frame-Options', 'DENY');
	if (!response.headers.has('Content-Security-Policy'))
		response.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
	response.headers.set('X-Content-Type-Options', 'nosniff');
	// Routes may ask for stricter (e.g. /api/handoff: no-referrer).
	if (!response.headers.has('Referrer-Policy'))
		response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	return response;
}

/** Database outages show a clear 503 "try again" instead of "Internal Error". */
export function handleError({ kind, error: e }) {
	if (kind !== 'unknown') return;
	console.error(e);
	if (isDbDown(e)) return { status: 503, message: DB_DOWN };
}

/**
 * Page requests only (not remote functions, /api, /.well-known, error pages): unverified -> /verify,
 * verified without username -> /welcome. Remote functions are separate HTTP calls and stay callable
 * (the verify/username forms need them); the pages are the gate.
 */
async function gate(event: RequestEvent) {
	const { pathname } = event.url;
	const user = event.locals.user;
	const page =
		!event.isRemoteRequest &&
		event.route.id !== null &&
		!pathname.startsWith('/api/') &&
		!pathname.startsWith('/.well-known/');
	if (!page) return;
	const on = (p: string) => pathname === p || pathname === p + '/';
	if (!user) {
		if (on('/welcome')) redirect(303, '/login');
		return;
	}
	if (!user.emailVerified) {
		if (on('/verify') || on('/login')) return;
		// No code was sent on this path (unlike sign-up/sign-in): `send=1` makes the page request one.
		redirect(303, '/verify?send=1&email=' + encodeURIComponent(user.email));
	}
	if (on('/verify')) redirect(303, '/');
	if (on('/login')) return;
	const hasName = !!(await profiles.findOne({ _id: user.id }, { projection: { _id: 1 } }));
	if (on('/welcome')) {
		if (hasName) redirect(303, '/');
	} else if (!hasName) redirect(303, '/welcome');
}
