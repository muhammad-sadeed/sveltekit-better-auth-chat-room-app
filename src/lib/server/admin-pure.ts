import { z } from 'zod';
import { ObjectId } from 'mongodb';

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

// ---- Users filter ----

export const usersFilter = z
	.object({
		verified: z.enum(['any', 'yes', 'no']).default('any'),
		username: z.enum(['any', 'yes', 'no']).default('any'),
		provider: z.enum(['any', 'credential', 'google']).default('any'),
		joinedAfter: z.string().date().optional(),
		joinedBefore: z.string().date().optional()
	})
	.default({
		verified: 'any',
		username: 'any',
		provider: 'any'
	});
export type UsersFilter = z.infer<typeof usersFilter>;

const toObjectIds = (ids: string[]) => ids.filter(ObjectId.isValid).map((i) => new ObjectId(i));

/**
 * Mongo filter on better-auth's `user` collection. `profileIds` (users with a username) and
 * `providerUserIds` (users with an account of the chosen provider) are looked up by the caller and
 * only needed when the matching filter is set. Returns clauses to `$and` together.
 */
export function userFilterClauses(
	f: UsersFilter,
	ctx: { profileIds?: string[]; providerUserIds?: string[] }
): Record<string, unknown>[] {
	const clauses: Record<string, unknown>[] = [];
	if (f.verified === 'yes') clauses.push({ emailVerified: true });
	if (f.verified === 'no') clauses.push({ emailVerified: { $ne: true } });
	if (f.username !== 'any')
		clauses.push({
			_id: { [f.username === 'yes' ? '$in' : '$nin']: toObjectIds(ctx.profileIds ?? []) }
		});
	if (f.provider !== 'any') clauses.push({ _id: { $in: toObjectIds(ctx.providerUserIds ?? []) } });
	const created: Record<string, Date> = {};
	if (f.joinedAfter) created.$gte = new Date(f.joinedAfter + 'T00:00:00.000Z');
	// Inclusive of the whole "before" day.
	if (f.joinedBefore) created.$lt = new Date(Date.parse(f.joinedBefore + 'T00:00:00.000Z') + 864e5);
	if (Object.keys(created).length) clauses.push({ createdAt: created });
	return clauses;
}

// ---- Database browser ----

/** Keys whose values never leave the server (session tokens, password hashes, OAuth tokens, OTPs,
 * verification identifiers — `reset-password:<token>`, push subscriptions, phones' encryption keys and tokens, ntfy addresses). */
export const REDACT_KEY =
	/^(token|identifier|password|accessToken|refreshToken|idToken|access_token|refresh_token|id_token|value|nonce|secret|otp|hash|code|endpoint|p256dh|auth|key|voip|ntfy)$/i;

export const redactedField = (field: string) => field.split('.').some((s) => REDACT_KEY.test(s));

/** JSON.stringify replacer: BSON values to readable strings, secrets redacted. Use as a function (needs `this`). */
export function docReplacer(this: unknown, key: string, value: unknown) {
	if (REDACT_KEY.test(key)) return '[redacted]';
	// toJSON has already run on `value`; look at the original to tell Date/Binary/ObjectId apart.
	const orig = (this as Record<string, unknown> | null)?.[key];
	if (orig instanceof Date) return isNaN(orig.getTime()) ? null : orig.toISOString();
	if (typeof orig === 'bigint') return orig.toString();
	if (orig instanceof Uint8Array) return `<binary ${orig.byteLength} bytes>`;
	if (orig && typeof orig === 'object' && '_bsontype' in orig) {
		const o = orig as { _bsontype: string; length?: unknown; toString(): string };
		if (o._bsontype === 'Binary') {
			const n = typeof o.length === 'function' ? (o.length as () => number).call(o) : o.length;
			return `<binary ${n} bytes>`;
		}
		return o.toString();
	}
	return value;
}

export const DOC_MAX = 20_000;

export function docJson(doc: unknown, max = DOC_MAX) {
	const s = JSON.stringify(doc, docReplacer, 2) ?? 'null';
	return s.length > max ? s.slice(0, max) + '\n… truncated' : s;
}

/** A user-typed string as the values it could be in Mongo: string, ObjectId, number, boolean. */
export function valueCandidates(s: string): (string | ObjectId | number | boolean)[] {
	const out: (string | ObjectId | number | boolean)[] = [s];
	if (/^[a-fA-F0-9]{24}$/.test(s)) out.push(new ObjectId(s));
	if (s.trim() !== '' && Number.isFinite(Number(s))) out.push(Number(s));
	if (s === 'true') out.push(true);
	if (s === 'false') out.push(false);
	return out;
}
