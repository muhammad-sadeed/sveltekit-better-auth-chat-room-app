// Dependency-free helpers for social.ts (kept out of it so they can be unit tested
// without the SvelteKit env / Mongo imports).

/** Lowercase, 3–20 chars of a-z 0-9 _. Stored and compared lowercase. */
export const USERNAME = /^[a-z0-9_]{3,20}$/;

/** One id per pair, same whichever side asks. */
export function pairKey(a: string, b: string) {
	return a < b ? `${a}:${b}` : `${b}:${a}`;
}
