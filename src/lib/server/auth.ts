import { betterAuth } from 'better-auth/minimal';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { bearer, emailOTP } from 'better-auth/plugins';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { getRequestEvent } from '$app/server';
import { dev } from '$app/env';
import { db } from './mongo.ts';
import { sendEmail } from './email.ts';
import { codeEmail } from './email-pure.ts';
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
	'/verify-email'
];

export const auth = betterAuth({
	baseURL: BETTER_AUTH_URL,
	secret: BETTER_AUTH_SECRET,
	database: mongodbAdapter(db),
	socialProviders: {
		google: {
			clientId: GOOGLE_CLIENT_ID as string,
			clientSecret: GOOGLE_CLIENT_SECRET as string
		}
	},
	emailAndPassword: { enabled: true, requireEmailVerification: true },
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
				await sendEmail({ to: email, ...codeEmail(otp) });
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
	trustedOrigins: dev ? [BETTER_AUTH_URL, 'http://localhost:5173'] : [BETTER_AUTH_URL],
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
