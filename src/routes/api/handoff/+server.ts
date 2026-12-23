import { auth } from '#lib/server/auth.ts';
import { consumeHandoff } from '#lib/server/handoffs.ts';
import { HANDOFF_TOKEN, safeNext, signCookieValue } from '#lib/server/handoff.ts';
import { overLimit } from '#lib/server/ratelimit.ts';

const headers = {
	'Content-Type': 'text/plain; charset=utf-8',
	'Cache-Control': 'no-store',
	'Referrer-Policy': 'no-referrer'
};

const fail = (status: number, msg: string) => new Response(msg, { status, headers });

/**
 * Signs the Android bubble WebView in with a one-time token from `mintHandoff`
 * (it can't share Chrome's cookies, and Google blocks OAuth in WebViews).
 */
export async function GET({ url, cookies, request, getClientAddress }) {
	if (await overLimit(`handoff:ip:${getClientAddress()}`, 30, 600))
		return fail(429, 'Too many attempts. Try again in a bit.');

	// Only the native bubble sends this header (WebView.loadUrl extra headers). A plain link can't,
	// so a stranger can't send someone a link that signs them in to the stranger's account.
	if (request.headers.get('x-p2p-bubble') !== '1')
		return fail(400, 'Open this from the Burble app.');

	const token = url.searchParams.get('token') ?? '';
	const from = HANDOFF_TOKEN.test(token) ? await consumeHandoff(token) : null;
	const ctx = await auth.$context;
	if (!from || !(await ctx.internalAdapter.findUserById(from.userId)))
		return fail(400, 'This sign-in link expired or was already used. Open the bubble again.');

	const session = await ctx.internalAdapter.createSession(
		from.userId,
		false,
		{
			ipAddress: getClientAddress(),
			userAgent: request.headers.get('user-agent') ?? '',
			// Deleting an account may ask for a recent sign-in, and this isn't one.
			createdAt: from.signedInAt
		},
		true // or better-auth sets createdAt to now
	);
	// Same cookie better-auth's setSessionCookie writes (signed token, its name and attributes).
	const { name, attributes } = ctx.authCookies.sessionToken;
	cookies.set(name, signCookieValue(session.token, ctx.secret), {
		path: '/',
		domain: attributes.domain,
		httpOnly: attributes.httpOnly,
		secure: attributes.secure,
		sameSite: attributes.sameSite?.toLowerCase() as 'lax' | 'strict' | 'none' | undefined,
		maxAge: ctx.sessionConfig.expiresIn
	});
	return new Response(null, {
		status: 303,
		headers: { ...headers, Location: safeNext(url.searchParams.get('next')) }
	});
}
