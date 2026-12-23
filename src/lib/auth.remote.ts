import { form, query, command, getRequestEvent } from '$app/server';
import { redirect, error, invalid } from '@sveltejs/kit';
import { z } from 'zod';
import { APIError } from 'better-auth/api';
import { auth } from '#lib/server/auth.ts';
import { db } from '#lib/server/mongo.ts';
import { rooms } from '#lib/server/rooms.ts';
import { deleteSocial } from '#lib/server/social.ts';
import { safeImage } from '#lib/server/social-pure.ts';
import { TOO_MANY, cooldown, overLimit, rateLimit } from '#lib/server/ratelimit.ts';
import { AFTER_LOGIN } from '#lib/server/after-login.ts';
import { endVerification, mayVerify, startVerification } from '#lib/server/pending-verify.ts';

/** User-safe message: better-auth's own errors pass through, anything else is logged and hidden. */
function authError(e: unknown, fallback: string) {
	if (e instanceof APIError) return e.message || fallback;
	console.error(e);
	return 'Something went wrong. Try again.';
}

/** Same response time whether or not the email has an account (the Resend call is awaited). */
const padTo = (start: number, ms = 2000) =>
	new Promise((r) => setTimeout(r, Math.max(0, start + ms - Date.now())));

const verifyUrl = (email: string) => '/verify?email=' + encodeURIComponent(email);

const errCode = (e: unknown) =>
	e instanceof APIError ? (e.body as { code?: string } | undefined)?.code : undefined;
const isNotVerified = (e: unknown) => errCode(e) === 'EMAIL_NOT_VERIFIED';

const creds = z.object({
	email: z.email('Enter a valid email'),
	password: z.string().min(8, 'Use at least 8 characters').max(128, 'Use 128 characters or fewer')
});

// Sign-in doesn't state password rules: a wrong length is just a wrong password.
const signInCreds = creds.extend({ password: z.string() });

export const signIn = form(signInCreds, async ({ email, password }) => {
	// auth.api.* skips better-auth's HTTP rate limiter, so limit here.
	const ip = getRequestEvent().getClientAddress();
	if (
		(await overLimit(`signin:ip:${ip}`, 20, 600)) ||
		// Keyed by IP too, so a stranger can't lock the real owner out of their account.
		(await overLimit(`signin:email:${ip}:${email.toLowerCase()}`, 10, 600))
	)
		return { error: TOO_MANY };
	if (password.length < 8 || password.length > 128) return { error: 'Invalid email or password' };
	try {
		await auth.api.signInEmail({ body: { email, password } });
	} catch (caughtError) {
		// Never fall through to the success redirect on an unknown failure.
		// Thrown only after the password checked out; better-auth already mailed a fresh code (sendOnSignIn).
		if (isNotVerified(caughtError)) {
			await startVerification(getRequestEvent().cookies, email);
			redirect(303, verifyUrl(email));
		}
		if (caughtError instanceof APIError) return { error: 'Invalid email or password' };
		return { error: authError(caughtError, 'Sign-in failed') };
	}
	redirect(303, '/');
});

export const signUp = form(
	creds.extend({
		name: z.string().trim().min(1, 'Enter your name').max(40, 'Use 40 characters or fewer'),
		confirm: z.string().max(128, 'Use 128 characters or fewer')
	}),
	async ({ confirm, ...data }, issue) => {
		if (data.password !== confirm) invalid(issue.confirm("Passwords don't match"));
		if (await overLimit(`signup:ip:${getRequestEvent().getClientAddress()}`, 20, 3600))
			return { error: TOO_MANY };
		const start = Date.now();
		try {
			const ctx = await auth.$context;
			const existing = await ctx.internalAdapter.findUserByEmail(data.email);
			if (existing && !existing.user.emailVerified) {
				// Latest sign-up wins: the earlier one never proved the inbox (may be a squatter).
				const { id } = existing.user;
				await ctx.internalAdapter.updatePassword(id, await ctx.password.hash(data.password));
				await ctx.internalAdapter.updateUser(id, { name: data.name });
				await ctx.internalAdapter.deleteUserSessions(id);
				await auth.api.sendVerificationOTP({
					body: { email: data.email, type: 'email-verification' }
				});
			} else {
				// With requireEmailVerification this creates no session, and a verified duplicate email
				// gets the same generic success response as a new one (no account enumeration).
				await auth.api.signUpEmail({ body: data });
			}
			await startVerification(getRequestEvent().cookies, data.email);
		} catch (caughtError) {
			// Never fall through to the success redirect on an unknown failure.
			return { error: authError(caughtError, 'Sign-up failed') };
		}
		await padTo(start);
		redirect(303, verifyUrl(data.email));
	}
);

export const signOut = form('unchecked', async () => {
	const { request, cookies } = getRequestEvent();
	await auth.api.signOut({ headers: request.headers });
	cookies.delete(AFTER_LOGIN, { path: '/' }); // the next account must not land on this one's page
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

export const verifyEmail = form(
	z.object({ email: z.email(), otp: z.string().regex(/^\d{6}$/) }),
	async ({ email, otp }, issue) => {
		const { request, getClientAddress, cookies, locals } = getRequestEvent();
		const ip = getClientAddress();
		if (
			(await overLimit(`verify:${ip}:${email.toLowerCase()}`, 10, 600)) ||
			(await overLimit(`verify:ip:${ip}`, 30, 600))
		)
			invalid(issue.otp(TOO_MANY));
		// Only the browser that last signed up / signed in for this email (or its own signed-in session).
		const own = locals.user?.email.toLowerCase() === email.toLowerCase();
		if (!own && !(await mayVerify(cookies, email)))
			invalid(issue.otp('Sign up or sign in again on this device to get a new code'));
		try {
			// autoSignInAfterVerification sets the session cookie (via sveltekitCookies).
			await auth.api.verifyEmailOTP({ body: { email, otp }, headers: request.headers });
		} catch (e) {
			const code = errCode(e);
			if (code === 'TOO_MANY_ATTEMPTS')
				invalid(issue.otp('Too many wrong codes. Request a new code.'));
			if (code === 'INVALID_OTP' || code === 'OTP_EXPIRED' || code === 'USER_NOT_FOUND')
				invalid(issue.otp('That code is wrong or expired'));
			invalid(issue.otp(authError(e, 'Could not verify')));
		}
		await endVerification(cookies, email);
		redirect(303, '/welcome');
	}
);

/** Always `{ ok: true }`, padded: never reveals whether the email has an account. */
export const resendCode = command(z.object({ email: z.email() }), async ({ email }) => {
	const ip = getRequestEvent().getClientAddress();
	await rateLimit(`resend:ip:${ip}`, 10, 3600);
	if (!(await cooldown(`resend:${email.toLowerCase()}`, 60))) error(429, TOO_MANY);
	const start = Date.now();
	try {
		await auth.api.sendVerificationOTP({ body: { email, type: 'email-verification' } });
	} catch (e) {
		console.error('resendCode failed:', e);
	}
	await padTo(start);
	return { ok: true };
});

/** Always `{ ok: true }`, padded to a fixed time: never reveals whether the email has an account. */
export const requestReset = command(z.object({ email: z.email() }), async ({ email }) => {
	const start = Date.now();
	const ip = getRequestEvent().getClientAddress();
	const e = email.toLowerCase();
	await rateLimit(`reset:ip:${ip}`, 10, 3600);
	// Caps mail to one address (any IP). A stranger can use it up; links already sent keep working.
	await rateLimit(`reset:email:${e}`, 30, 3600);
	// Per IP+email, so a stranger requesting for your address can't hold your own cooldown.
	if (!(await cooldown(`reset:${ip}:${e}`, 60))) error(429, TOO_MANY);
	try {
		await auth.api.requestPasswordReset({ body: { email } });
	} catch (err) {
		console.error('requestReset failed:', err);
	}
	await padTo(start);
	return { ok: true };
});

export const resetPassword = form(
	z.object({
		token: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
		password: creds.shape.password,
		confirm: z.string().max(128)
	}),
	async ({ token, password, confirm }, issue) => {
		if (password !== confirm) invalid(issue.confirm("Passwords don't match"));
		if (await overLimit(`resetpw:ip:${getRequestEvent().getClientAddress()}`, 30, 600))
			invalid(issue.password(TOO_MANY));
		const expired = () =>
			invalid(issue.password('This link is invalid or expired. Request a new one.'));
		const ctx = await auth.$context;
		// Read before the reset consumes the token: we need the email to sign in afterwards.
		const v = await ctx.internalAdapter.findVerificationValue(`reset-password:${token}`);
		const user =
			v && v.expiresAt > new Date() ? await ctx.internalAdapter.findUserById(v.value) : null;
		if (!user) return expired();
		try {
			// Sets the password (creates one for Google-only accounts), consumes the token and revokes
			// every session (revokeSessionsOnPasswordReset).
			await auth.api.resetPassword({ body: { token, newPassword: password } });
		} catch (e) {
			if (errCode(e) === 'INVALID_TOKEN' || errCode(e) === 'USER_NOT_FOUND') expired();
			invalid(issue.password(authError(e, 'Could not reset password')));
		}
		try {
			// Older links (e.g. requested by someone who had the inbox) must not undo this reset.
			await db
				.collection('verification')
				.deleteMany({ identifier: /^reset-password:/, value: user.id });
			// The link proved the inbox.
			if (!user.emailVerified)
				await ctx.internalAdapter.updateUser(user.id, { emailVerified: true });
			await auth.api.signInEmail({ body: { email: user.email, password } });
		} catch (e) {
			console.error('sign-in after reset failed:', e);
			redirect(303, '/login');
		}
		redirect(303, '/');
	}
);
