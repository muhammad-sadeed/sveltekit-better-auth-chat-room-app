import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	MONGODB_URI: {},
	BETTER_AUTH_SECRET: {},
	BETTER_AUTH_URL: {},
	GOOGLE_CLIENT_ID: {},
	GOOGLE_CLIENT_SECRET: {},
	TURN_URL: {},
	TURN_SECRET: {},
	/** Optional. Firebase service account JSON, for the native app's notifications. Unset: phones can't register. */
	FCM_SERVICE_ACCOUNT: { schema: (v: string | undefined) => v ?? '' },
	/**
	 * Optional. `{"keyId","teamId","key"}` (the .p8 file's text) for iPhone notifications and for Sign in
	 * with Apple. One key may be enabled for both: either variable stands in for the other when unset.
	 */
	APNS_KEY: { schema: (v: string | undefined) => v ?? '' },
	APPLE_SIGNIN_KEY: { schema: (v: string | undefined) => v ?? '' },
	/** Optional. ntfy.sh access token: counts our messages per account, not per (shared) server address. */
	NTFY_TOKEN: { schema: (v: string | undefined) => v?.trim() ?? '' },
	/** Optional. Apple team id, for apple-app-site-association (links open the iPhone app). Unset: 404. */
	APPLE_TEAM_ID: { schema: (v: string | undefined) => v?.trim() ?? '' },
	/** Optional. The iPhone app's Google OAuth client id: its ID tokens are accepted too. */
	GOOGLE_IOS_CLIENT_ID: { schema: (v: string | undefined) => v?.trim() ?? '' },
	/** Optional. Resend API key + sender (e.g. `Burble <no-reply@name.runs-on.dev>`). Unset: dev logs codes, prod sign-up fails. */
	/** Optional (sendEmail logs codes in dev, fails sign-up in prod without them). Unset in CI/previews. */
	RESEND_API_KEY: { schema: (v: string | undefined) => v ?? '' },
	EMAIL_FROM: { schema: (v: string | undefined) => v ?? '' },
	/** Optional. Comma-separated SHA-256 signing-cert fingerprints of the Android app (assetlinks.json). */
	ANDROID_CERT_SHA256: {
		schema: (v: string | undefined) =>
			(v ?? '')
				.split(',')
				.map((s) => s.trim().toUpperCase())
				.filter(Boolean)
	},
	/** Optional. Comma-separated better-auth user ids allowed into /admin. Ids only, never emails. */
	ADMIN_USER_IDS: {
		schema: (v: string | undefined) =>
			(v ?? '')
				.split(',')
				.map((s) => s.trim().toLowerCase())
				.filter(Boolean)
	}
});
