import { svelteKitHandler } from 'better-auth/svelte-kit';
import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import { auth } from '#lib/server/auth.ts';
import { profiles } from '#lib/server/social.ts';
import { isAdmin } from '#lib/server/admin.ts';
import { getSiteConfig } from '#lib/server/site.ts';
import { DB_DOWN, isDbDown } from '#lib/server/mongo.ts';
import { startAscii } from '#lib/ascii.ts';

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
	const blocked = await maintenance(event);
	if (blocked) return blocked;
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
	// /login's HTML has no user data (only the site banner), so Vercel's CDN may serve it from the
	// visitor's edge region. Only signed-out renders without cookies set are stored; the banner lags
	// up to 15 s (+ one stale view in the next minute while it refreshes). Browsers don't see this header.
	if (
		event.request.method === 'GET' &&
		event.url.pathname === '/login' &&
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
	if (!page) return;
	const on = (p: string) => pathname === p || pathname === p + '/';
	if (!user) {
		if (on('/welcome')) redirect(303, '/login');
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
}

const esc = (s: string) =>
	s.replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
	);

/**
 * Maintenance mode (set in /admin): non-admins get a 503. Pages: everything except /login,
 * /verify, /forgot and /reset (admins sign in / recover there). Remote functions: only for signed-in non-admins, except signOut
 * (signed-out sign-in forms keep working). /api (auth callbacks) is untouched.
 */
async function maintenance(event: RequestEvent): Promise<Response | undefined> {
	const { pathname } = event.url;
	const user = event.locals.user;
	if (user && isAdmin(user.id)) return;
	if (pathname.startsWith('/api/') || pathname.startsWith('/.well-known/')) return;
	const cfg = (await getSiteConfig()).maintenance;
	if (!cfg.on) return;
	const message = cfg.message || 'Down for maintenance. Please try again soon.';
	if (event.isRemoteRequest) {
		if (!user || pathname.split('/').includes('signOut')) return;
		error(503, message);
	}
	if (event.route.id === null) return;
	if (
		pathname === '/login' ||
		pathname === '/verify' ||
		pathname === '/forgot' ||
		pathname === '/reset'
	)
		return;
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
