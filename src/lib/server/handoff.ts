import { createHash, createHmac, randomBytes } from 'node:crypto';

/** Pure helpers for the Android bubble sign-in handoff (see routes/api/handoff). */

/** 32 random bytes, base64url. Given to the client once; only its hash is stored. */
export const newHandoffToken = () => randomBytes(32).toString('base64url');

export const hashHandoffToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Shape of a token we minted: rejects junk before touching the DB. */
export const HANDOFF_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const NEXT = /^\/room\/[A-Z2-9]{6,10}(\?overlay=1)?$/;

/** Only a room page on this site; anything else (other paths, `//host`, absolute URLs) → `/`. */
export const safeNext = (next: string | null) => (next && NEXT.test(next) ? next : '/');

/** Cookie value exactly as better-call's `setSignedCookie` builds it (before URI encoding). */
export const signCookieValue = (value: string, secret: string) =>
	`${value}.${createHmac('sha256', secret).update(value).digest('base64')}`;
