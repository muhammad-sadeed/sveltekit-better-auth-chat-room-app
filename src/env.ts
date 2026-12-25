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
