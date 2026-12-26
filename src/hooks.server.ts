import { svelteKitHandler } from 'better-auth/svelte-kit';
import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import { auth } from '#lib/server/auth.ts';
import { profiles } from '#lib/server/social.ts';
import { isAdmin } from '#lib/server/admin.ts';
import { getSiteConfig } from '#lib/server/site.ts';
import { DB_DOWN, isDbDown } from '#lib/server/mongo.ts';
import { startAscii } from '#lib/ascii.ts';
import { AFTER_LOGIN, returnPath } from '#lib/server/after-login.ts';
import { LEGAL_PAGES } from '#lib/legal.ts';
import { ApiError, bearerOnly, errorResponse } from '#lib/server/app-api-pure.ts';

/** The native apps' API. Not for remote calls: there the route is whatever the client's header says. */
const isAppCall = (event: RequestEvent) =>
	!event.isRemoteRequest && event.route.id === '/api/app/[name]';

export async function handle({ event, resolve }) {
	const app = isAppCall(event);
	if (app) bearerOnly(event);
	let session;
	try {
		session = await auth.api.getSession({ headers: event.request.headers });
	} catch (e) {
		// Only the database can make this fail (better-auth wraps the driver error): 503 instead of a bare 500.
		console.error('getSession failed:', e);
		if (app) return errorResponse(new ApiError(503, DB_DOWN));
		error(503, DB_DOWN);
	}
	event.locals.user = session?.user ?? null;
	event.locals.session = session?.session ?? null;
	// Android TWA launches at /?source=twa; remember it across the /login redirect (see #lib/android.ts).
	if (event.url.searchParams.get('source') === 'twa')
		event.cookies.set('p2p_twa', '1', {
			path: '/',
			httpOnly: false,
			sameSite: 'lax',
			maxAge: 400 * 24 * 3600
		});
	const blocked = await maintenance(event);
	if (blocked) return blocked;
	await gate(event);
	const response = await svelteKitHandler({ event, resolve, auth, building: false });
	if (app) {
		response.headers.delete('set-cookie');
		response.headers.set('Cache-Control', 'no-store');
	}
	// Clickjacking (sign-out/delete-account forms), MIME sniffing, referrer leaks of room codes.
	response.headers.set('X-Frame-Options', 'DENY');
	if (!response.headers.has('Content-Security-Policy'))
		response.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
	response.headers.set('X-Content-Type-Options', 'nosniff');
	// Routes may ask for stricter (e.g. /api/handoff: no-referrer).
	if (!response.headers.has('Referrer-Policy'))
		response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	// These pages' HTML has no user data (only the site banner), so Vercel's CDN may serve it from the
	// visitor's edge region. Only signed-out renders without cookies set are stored; the banner lags
	// up to 15 s (+ one stale view in the next minute while it refreshes). Browsers don't see this header.
	if (
		event.request.method === 'GET' &&
		['/login', ...LEGAL_PAGES].includes(event.url.pathname) &&
		!event.url.search &&
		!event.isDataRequest &&
		!event.isRemoteRequest &&
		!event.locals.session &&
		response.status === 200 &&
		!response.headers.has('set-cookie')
	)
		response.headers.set('Vercel-CDN-Cache-Control', 'max-age=15, stale-while-revalidate=60');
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
	if (!page || LEGAL_PAGES.includes(pathname)) return;
	const on = (p: string) => pathname === p || pathname === p + '/';
	const get = event.request.method === 'GET';
	if (!user) {
		if (on('/welcome')) redirect(303, '/login');
		// Full page loads only (an opened link): an in-app navigation that finds no session is a tab or
		// Back button left over from a sign-out, and must not steer the next account to that page.
		const back = get && !event.isDataRequest && returnPath(pathname);
		if (back)
			event.cookies.set(AFTER_LOGIN, back, {
				path: '/',
				httpOnly: true,
				sameSite: 'lax',
				maxAge: 3600
			});
		return;
	}
	if (!user.emailVerified) {
		if (on('/verify') || on('/login') || on('/forgot') || on('/reset')) return;
		// No code was sent on this path (unlike sign-up/sign-in): `send=1` makes the page request one.
		redirect(303, '/verify?send=1&email=' + encodeURIComponent(user.email));
	}
	if (on('/verify')) redirect(303, '/');
	if (on('/login')) return;
	const hasName = !!(await profiles.findOne({ _id: user.id }, { projection: { _id: 1 } }));
	if (on('/welcome')) {
		if (hasName) redirect(303, '/');
	} else if (!hasName) redirect(303, '/welcome');
	else if (get && on('/')) {
		const back = event.cookies.get(AFTER_LOGIN);
		if (back === undefined) return;
		event.cookies.delete(AFTER_LOGIN, { path: '/' }); // once: a room that's gone 404s only once
		const to = returnPath(back);
		// A widget launch (/?action=create|join) asks for something else.
		if (to && !event.url.searchParams.has('action')) redirect(303, to);
	}
}

const esc = (s: string) =>
	s.replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
	);

/**
 * Remote functions (and the same names in the app API) that stay callable: the forms of the pages that stay up (an admin may still be signed in
 * to a non-admin account there), and `roomCheckIn`, or rooms with people in them would be deleted as empty
 * (it checks for a signed-in user itself).
 */
const OPEN_REMOTE = new Set([
	'signOut',
	'signIn',
	'signInWithGoogle',
	'signInWithApple',
	'appInfo',
	'verifyEmail',
	'resendCode',
	'requestReset',
	'resetPassword',
	'roomCheckIn'
]);

/**
 * Maintenance mode (set in /admin): non-admins get a 503. Pages: everything except /login,
 * /verify, /forgot and /reset (admins sign in / recover there), /privacy and /terms. Remote functions: only for signed-in
 * non-admins, except OPEN_REMOTE (the app API likewise). The rest of /api (auth callbacks) is untouched.
 */
async function maintenance(event: RequestEvent): Promise<Response | undefined> {
	const { pathname } = event.url;
	const user = event.locals.user;
	if (user && isAdmin(user.id)) return;
	const app = isAppCall(event);
	// For remote calls event.url is the calling page's (a client-sent header): never trust `pathname` there.
	const remote = event.isRemoteRequest;
	if (!app && !remote && (pathname.startsWith('/api/') || pathname.startsWith('/.well-known/')))
		return;
	const cfg = (await getSiteConfig()).maintenance;
	if (!cfg.on) return;
	const message = cfg.message || 'Down for maintenance. Please try again soon.';
	if (app) {
		if (!user || OPEN_REMOTE.has(event.params.name ?? '')) return;
		return errorResponse(new ApiError(503, message, { code: 'maintenance' }));
	}
	// Remote function id, <hash>/<name>: from /_app/remote/<id>, or ?/remote=<id> on a form posted without JS.
	const id = remote
		? new URL(event.request.url).pathname.split('/remote/')[1]
		: event.url.searchParams.get('/remote');
	const allowed = !user || OPEN_REMOTE.has(id?.split('/')[1] ?? '');
	if (remote) {
		if (allowed) return;
		error(503, message);
	}
	if (event.route.id === null) return;
	// /signed-out: where pop-outs land (their window has no close button of its own).
	const open = ['/login', '/verify', '/forgot', '/reset', '/signed-out', ...LEGAL_PAGES];
	if (open.includes(pathname) && (!id || allowed)) return;
	if (event.isDataRequest) error(503, message);
	return new Response(maintenancePage(message), {
		status: 503,
		headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '300' }
	});
}

/** Raw HTML (no app bundle or Tailwind): colors and the login panel's ASCII art are inlined. */
function maintenancePage(message: string) {
	return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Maintenance · Burble</title>
<style>
:root{color-scheme:light dark;--bg:oklch(1 0 0);--fg:oklch(0.145 0 0);--card:oklch(1 0 0);--line:oklch(0.145 0 0/10%)}
@media (prefers-color-scheme:dark){:root{--bg:oklch(0.145 0 0);--fg:oklch(0.985 0 0);--card:oklch(0.205 0 0);--line:oklch(0.985 0 0/10%)}}
body{box-sizing:border-box;display:flex;min-height:100dvh;align-items:center;justify-content:center;margin:0;padding:1rem;font:16px system-ui;text-align:center;background:var(--bg);color:var(--fg)}
pre{position:fixed;inset:0;margin:0;overflow:hidden;font:12px/14px ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono','Courier New',monospace;color:color-mix(in oklab,var(--fg) 50%,transparent);user-select:none}
main{position:relative;box-sizing:border-box;width:100%;max-width:26rem;padding:1rem 2rem;overflow-wrap:anywhere;background:var(--card);border:1px solid var(--line);border-radius:24px;box-shadow:0 25px 50px -12px rgb(0 0 0/25%)}
</style>
<pre aria-hidden="true"></pre>
<main><h1>Maintenance</h1><p>${esc(message)}</p></main>
<script>{const pre = document.querySelector('pre'); (${startAscii.toString()})(pre, pre);}</script>
</html>`;
}
