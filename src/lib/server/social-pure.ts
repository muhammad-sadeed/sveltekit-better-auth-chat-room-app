// Dependency-free helpers for social.ts (kept out of it so they can be unit tested
// without the SvelteKit env / Mongo imports).
import { z } from 'zod';

/** Lowercase, 3–20 chars of a-z 0-9 _. Stored and compared lowercase. */
export const USERNAME = /^[a-z0-9_]{3,20}$/;

/** Form field schema. Lives here, not in a .remote.ts file: those may only export remote functions. */
export const username = z
	.string()
	.trim()
	.toLowerCase()
	.overwrite((v) => v.replace(/^@/, '')) // typed the way it's shown
	.regex(USERNAME, '3–20 letters, numbers or _');

/** One id per pair, same whichever side asks. */
export function pairKey(a: string, b: string) {
	return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/**
 * Only image URLs we're willing to hand to an <img>: the owner's own avatar route, or a Google
 * profile photo (Google sign-in). Anything else (another user's avatar, arbitrary hosts that could
 * log viewers' IPs, data:, javascript:, junk) becomes null.
 */
export function safeImage(v: unknown, ownerId: string): string | null {
	if (typeof v !== 'string' || v.length > 500) return null;
	const own = /^\/api\/avatar\/([a-zA-Z0-9]{1,64})(\?v=\d{1,15})?$/.exec(v);
	if (own) return own[1] === ownerId ? v : null;
	if (!v.startsWith('https://') || /[\s\p{Cc}]/u.test(v)) return null;
	try {
		const u = new URL(v);
		return u.protocol === 'https:' && u.hostname.endsWith('.googleusercontent.com') ? v : null;
	} catch {
		return null;
	}
}
