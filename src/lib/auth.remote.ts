import { form, query, getRequestEvent } from '$app/server';
import { redirect, error } from '@sveltejs/kit';
import { z } from 'zod';
import { APIError } from 'better-auth/api';
import { auth } from '#lib/server/auth.ts';
import { rooms } from '#lib/server/rooms.ts';
import { deleteSocial } from '#lib/server/social.ts';
import { safeImage } from '#lib/server/social-pure.ts';
import { TOO_MANY, overLimit } from '#lib/server/ratelimit.ts';

/** User-safe message: better-auth's own errors pass through, anything else is logged and hidden. */
function authError(e: unknown, fallback: string) {
	if (e instanceof APIError) return e.message || fallback;
	console.error(e);
	return 'Something went wrong. Try again.';
}

const creds = z.object({
	email: z.email(),
	password: z.string().min(8)
});

export const signIn = form(creds, async ({ email, password }) => {
	// auth.api.* skips better-auth's HTTP rate limiter, so limit here.
	const ip = getRequestEvent().getClientAddress();
	if (
		(await overLimit(`signin:ip:${ip}`, 20, 600)) ||
		// Keyed by IP too, so a stranger can't lock the real owner out of their account.
		(await overLimit(`signin:email:${ip}:${email.toLowerCase()}`, 10, 600))
	)
		return { error: TOO_MANY };
	try {
		await auth.api.signInEmail({ body: { email, password } });
	} catch (caughtError) {
		// Never fall through to the success redirect on an unknown failure.
		if (caughtError instanceof APIError) return { error: 'Invalid email or password' };
		return { error: authError(caughtError, 'Sign-in failed') };
	}
	redirect(303, '/');
});

export const signUp = form(
	creds.extend({ name: z.string().trim().min(1).max(40) }),
	async (data) => {
		if (await overLimit(`signup:ip:${getRequestEvent().getClientAddress()}`, 20, 3600))
			return { error: TOO_MANY };
		try {
			await auth.api.signUpEmail({ body: data });
		} catch (caughtError) {
			// Never fall through to the success redirect on an unknown failure.
			return { error: authError(caughtError, 'Sign-up failed') };
		}
		redirect(303, '/');
	}
);

export const signOut = form('unchecked', async () => {
	const { request } = getRequestEvent();
	await auth.api.signOut({ headers: request.headers });
	redirect(303, '/login');
});

export const getUser = query(async () => {
	const { locals } = getRequestEvent();
	if (!locals.user) redirect(307, '/login');
	return { ...locals.user, image: safeImage(locals.user.image, locals.user.id) };
});

export const signInWithGoogle = form('unchecked', async () => {
	const res = await auth.api.signInSocial({
		body: { provider: 'google', callbackURL: '/' }
	});
	if (!res.url) error(500, 'Could not start Google sign-in');
	redirect(303, res.url, { external: true });
});

export const deleteAccount = form('unchecked', async () => {
	const { locals, request } = getRequestEvent();
	if (!locals.user) error(401, 'Not authenticated');
	try {
		await auth.api.deleteUser({ body: {}, headers: request.headers });
	} catch (caughtError) {
		// better-auth requires a session younger than 24h to delete without a password.
		if (caughtError instanceof APIError)
			return { error: 'Sign in again, then delete your account' };
		return { error: authError(caughtError, 'Could not delete account') };
	}
	// The account is already gone: a cleanup failure must not 500 the redirect.
	await Promise.all([
		rooms.deleteMany({ ownerId: locals.user.id }),
		deleteSocial(locals.user.id)
	]).catch((e) => console.error('Account cleanup failed:', locals.user?.id, e));
	redirect(303, '/login');
});
