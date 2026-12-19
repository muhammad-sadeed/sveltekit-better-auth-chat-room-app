import { z } from 'zod';

// Dependency-free helpers for admin.ts / admin.remote.ts (unit testable without the SvelteKit env).

/** True if `userId` is one of the configured admin ids. Ids only, never emails. */
export function isAdminIn(list: readonly string[], userId?: string | null): boolean {
	return !!userId && list.includes(userId);
}

/** Escapes a user string for use inside a RegExp. */
export function escapeRegex(s: string) {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A better-auth user id as admin functions accept it: lowercased 24-hex ObjectId. Canonical form
 * matters: ObjectId.isValid accepts uppercase, which would slip past the "not an admin" string check
 * and miss social docs keyed by the lowercase id.
 */
export const userIdArg = z
	.string()
	.trim()
	.toLowerCase()
	.regex(/^[a-f0-9]{24}$/);
