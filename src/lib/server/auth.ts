import { betterAuth } from 'better-auth/minimal';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { bearer } from 'better-auth/plugins';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { getRequestEvent } from '$app/server';
import { dev } from '$app/env';
import { db } from './mongo.ts';
import {
	BETTER_AUTH_URL,
	BETTER_AUTH_SECRET,
	GOOGLE_CLIENT_ID,
	GOOGLE_CLIENT_SECRET
} from '$app/env/private';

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
	emailAndPassword: { enabled: true },
	plugins: [bearer(), sveltekitCookies(getRequestEvent)],
	// Profile pictures go only through uploadAvatar/removeAvatar (our stored bytes). Letting /update-user
	// set any URL would let a user show someone else's avatar or a tracking pixel to their friends.
	hooks: {
		before: createAuthMiddleware(async (ctx) => {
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
