import { betterAuth } from 'better-auth/minimal';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { bearer, emailOTP } from 'better-auth/plugins';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { getRequestEvent } from '$app/server';
import { dev } from '$app/env';
import { db, ensureIndexes } from './mongo.ts';
import { sendEmail } from './email.ts';
import { pushSubs } from './push.ts';
import { codeEmail, resetEmail } from './email-pure.ts';
import {
	BETTER_AUTH_URL,
	BETTER_AUTH_SECRET,
	GOOGLE_CLIENT_ID,
	GOOGLE_CLIENT_SECRET
} from '$app/env/private';

const HTTP_BLOCKED = [
	'/sign-up/email',
	'/sign-in/email',
	'/email-otp/',
	'/forget-password/email-otp',
	'/send-verification-email',
	'/verify-email',
	// Reset goes only through requestReset/resetPassword (limits, timing pad, our /reset page).
	'/request-password-reset',
	'/reset-password'
];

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
ensureIndexes(db.collection('rateLimit'), [{ key: { key: 1 } }]);

export const auth = betterAuth({
	baseURL: BETTER_AUTH_URL,
	secret: BETTER_AUTH_SECRET,
	database: mongodbAdapter(db),
	databaseHooks: {
		session: {
			delete: {
				// Signed out (here, by an admin, by a password reset): that browser gets no more notifications.
				after: async ({ id }) =>
					void (await pushSubs
						.deleteMany({ sid: id })
						.catch((e) => console.error('push cleanup failed:', e)))
			}
		}
	},
	socialProviders: {
		google: {
			clientId: GOOGLE_CLIENT_ID as string,
			clientSecret: GOOGLE_CLIENT_SECRET as string
		}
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
		bearer(),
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
	// Profile pictures go only through uploadAvatar/removeAvatar (our stored bytes). Letting /update-user
	// set any URL would let a user show someone else's avatar or a tracking pixel to their friends.
	hooks: {
		before: createAuthMiddleware(async (ctx) => {
			// Email/password + code flows go only through our remote functions (rate limits, verify binding).
			// ctx.request is set only for HTTP calls to /api/auth/*; our own auth.api.* calls pass.
			if (ctx.request && HTTP_BLOCKED.some((p) => ctx.path.startsWith(p)))
				throw new APIError('NOT_FOUND');
			if (
				ctx.path === '/update-user' &&
				ctx.body &&
				typeof ctx.body === 'object' &&
				'image' in ctx.body
			)
				throw new APIError('BAD_REQUEST', { message: 'Change your picture in Settings' });
		})
	},
	// The old vercel.app address stays trusted: desktop/Android shells before v1.0.1 still load it.
	trustedOrigins: dev
		? [BETTER_AUTH_URL, 'http://localhost:5173']
		: [BETTER_AUTH_URL, 'https://sveltekit-better-auth-chat-room-app.vercel.app'],
	// Memory storage is per serverless instance; the DB is shared.
	rateLimit: { storage: 'database' },
	// Electron loads the hosted site first-party, so cookies never need to be cross-site.
	// `lax` still works for the OAuth callback (top-level GET) and blocks cross-site POSTs.
	advanced: {
		useSecureCookies: true,
		defaultCookieAttributes: {
			sameSite: 'lax',
			secure: true
		}
	},
	user: {
		deleteUser: {
			enabled: true
		}
	}
});
