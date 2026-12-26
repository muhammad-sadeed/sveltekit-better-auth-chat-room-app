import { APNS_KEY, APPLE_SIGNIN_KEY } from '$app/env/private';
import { appleTokens } from './apple-pure.ts';

/** Sign in with Apple (the iPhone app), or null when not set up. One key may serve this and APNs. */
export const apple = appleTokens(APPLE_SIGNIN_KEY || APNS_KEY);
