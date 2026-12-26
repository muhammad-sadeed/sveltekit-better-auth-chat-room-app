import { betterAuth } from 'better-auth/minimal';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { bearer, emailOTP } from 'better-auth/plugins';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { getRequestEvent } from '$app/server';
import { dev } from '$app/env';
import { db, ensureIndexes } from './mongo.ts';
import { APP_ID } from './apns.ts';
import { apple } from './apple.ts';
import { sendEmail } from './email.ts';
import { dropHandoffs } from './handoffs.ts';
import { SESSION_SEC, pushSubs } from './push.ts';
import { overLimit } from './ratelimit.ts';
import { codeEmail, resetEmail } from './email-pure.ts';
import {
	BETTER_AUTH_URL,
	BETTER_AUTH_SECRET,
	GOOGLE_CLIENT_ID,
	GOOGLE_CLIENT_SECRET,
	GOOGLE_IOS_CLIENT_ID
} from '$app/env/private';

// Everything else goes only through our remote functions (rate limits, verify binding, confirmations):
// over HTTP better-auth would e.g. hand out session tokens (/get-session, /list-sessions), check
// passwords (/verify-password) or change the account behind Settings' back.
const HTTP_ALLOWED = ['/callback/', '/error', '/ok'];

// better-auth's Mongo adapter creates no indexes: without these, the session lookup on every request
// (and sign-in by email, OTP/reset lookups) scans the whole collection. Idempotent, once per instance.
// TTLs only delete rows better-auth already treats as expired.
ensureIndexes(db.collection('session'), [
	{ key: { token: 1 } },
	{ key: { userId: 1 } },
	{ key: { expiresAt: 1 }, expireAfterSeconds: 0 }
]);
ensureIndexes(db.collection('account'), [{ key: { userId: 1 } }]);
ensureIndexes(db.collection('user'), [{ key: { email: 1 } }]);
ensureIndexes(db.collection('verification'), [
	{ key: { identifier: 1 } },
	{ key: { expiresAt: 1 }, expireAfterSeconds: 0 }
]);

// Two sign-ups at the same moment (a double tap) made two users for one person, after which Google refused
// both. On their own: if duplicates exist already these can't be built (logged), and the rest still is.
ensureIndexes(db.collection('user'), [{ key: { email: 1 }, unique: true, name: 'email_unique' }]);
ensureIndexes(db.collection('account'), [
	{ key: { providerId: 1, accountId: 1 }, unique: true, name: 'provider_account_unique' }
]);

export const auth = betterAuth({
	baseURL: BETTER_AUTH_URL,
	secret: BETTER_AUTH_SECRET,
	database: mongodbAdapter(db),
	// Extended at most once a day (better-auth's default updateAge).
	session: { expiresIn: SESSION_SEC },
	databaseHooks: {
		session: {
			update: {
				// Extended (once a day while in use): its notifications last as long.
				after: async (session) =>
					void (await pushSubs
						.updateMany({ sid: session?.id }, { $set: { at: new Date() } })
						.catch((e) => console.error('push renewal failed:', e)))
			},
			delete: {
				// Signed out (here, by an admin, by a password reset): that browser gets no more notifications.
				after: async ({ id, userId }) =>
					void (await Promise.all([pushSubs.deleteMany({ sid: id }), dropHandoffs(userId)]).catch(
						(e) => console.error('session cleanup failed:', e)
					))
			}
		}
	},
	socialProviders: {
		google: {
			// ID tokens for any of these are accepted; the website's own sign-in uses the first.
			clientId: GOOGLE_IOS_CLIENT_ID
				? [GOOGLE_CLIENT_ID as string, GOOGLE_IOS_CLIENT_ID]
				: (GOOGLE_CLIENT_ID as string),
			clientSecret: GOOGLE_CLIENT_SECRET as string
		},
		// Only the iPhone app's ID tokens (app-api.ts): the website has no Apple button, so no client secret.
		...(apple && { apple: { clientId: APP_ID, appBundleIdentifier: APP_ID } })
	},
	emailAndPassword: {
		enabled: true,
		requireEmailVerification: true,
		// Recovery after a compromise: a reset signs every other device out.
		revokeSessionsOnPasswordReset: true,
		// Link, not a code: a 1-hour random token per request can't be guessed, and a stranger's
		// request doesn't invalidate yours. Points at our /reset page, not better-auth's GET callback.
		sendResetPassword: async ({ user, token }) =>
			sendEmail({ to: user.email, ...resetEmail(BETTER_AUTH_URL as string, token) })
	},
	emailVerification: { sendOnSignIn: true, autoSignInAfterVerification: true },
	plugins: [
		// The native apps' sign-in (app-api.ts). Signed only: a token read from the database is no use.
		bearer({ requireSignature: true }),
		emailOTP({
			otpLength: 6,
			expiresIn: 600,
			allowedAttempts: 5,
			sendVerificationOnSignUp: true,
			// Re-sending mails the same code and keeps its attempt count: 5 guesses per code, not per resend.
			resendStrategy: 'reuse',
			disableSignUp: true,
			overrideDefaultEmailVerification: true,
			async sendVerificationOTP({ email, otp, type }) {
				if (type !== 'email-verification') throw new Error(`Unsupported OTP type: ${type}`);
				await sendEmail({ to: email, ...codeEmail(BETTER_AUTH_URL as string, otp) });
			}
		}),
		sveltekitCookies(getRequestEvent)
	],
	hooks: {
		before: createAuthMiddleware(async (ctx) => {
			// ctx.request is set only for HTTP calls to /api/auth/*; our own auth.api.* calls pass.
			if (ctx.request && !HTTP_ALLOWED.some((p) => ctx.path.startsWith(p)))
				throw new APIError('NOT_FOUND');
		}),
		after: createAuthMiddleware(async (ctx) => {
			// Signed in with Google while signed in already (deleting an account asks for that): the new
			// session replaces this browser's old one instead of leaving it behind.
			const { newSession, authCookies, secret, internalAdapter } = ctx.context;
			if (!newSession || !ctx.path.startsWith('/callback/')) return;
			const old = await ctx.getSignedCookie(authCookies.sessionToken.name, secret);
			if (old && old !== newSession.session.token) await internalAdapter.deleteSession(old);
		})
	},
	// The old vercel.app address stays trusted: desktop/Android shells before v1.0.1 still load it.
	trustedOrigins: dev
		? [BETTER_AUTH_URL, 'http://localhost:5173']
		: [BETTER_AUTH_URL, 'https://sveltekit-better-auth-chat-room-app.vercel.app'],
	// Counted like everything else (ratelimit.ts): shared by all instances, and deleted when over.
	// better-auth's own table only drops old rows, with their IP addresses, when it happens to be used.
	rateLimit: {
		customStorage: {
			consume: async (key, { max, window }) => {
				const over = await overLimit(`auth:${key}`, max, window);
				return { allowed: !over, retryAfter: over ? window : null };
			}
		}
	},
	// Electron loads the hosted site first-party, so cookies never need to be cross-site.
	// `lax` still works for the OAuth callback (top-level GET) and blocks cross-site POSTs.
	advanced: {
		useSecureCookies: true,
		defaultCookieAttributes: {
			sameSite: 'lax',
			secure: true
		}
	}
});
