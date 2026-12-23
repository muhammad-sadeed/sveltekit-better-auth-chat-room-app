import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import { db, ensureIndexes } from './mongo.ts';

// Binds an email code to the browser that proved the password (sign-up / sign-in). Without it, someone
// who signs up first with another person's email keeps their password: when the real owner later
// verifies that inbox, they'd verify the squatter's account. Re-signing up replaces the password
// (latest wins) and this nonce, so a verify only succeeds from the browser of the latest sign-up.
const pending = db.collection<{ _id: string; nonce: string; at: Date }>('pendingVerify');
ensureIndexes(pending, [{ key: { at: 1 }, expireAfterSeconds: 24 * 3600 }]);

const COOKIE = 'pv';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export async function startVerification(cookies: Cookies, email: string) {
	const nonce = randomBytes(24).toString('base64url');
	await pending.updateOne(
		{ _id: email.toLowerCase() },
		{ $set: { nonce: sha(nonce), at: new Date() } },
		{ upsert: true }
	);
	cookies.set(COOKIE, nonce, {
		path: '/',
		httpOnly: true,
		secure: true,
		sameSite: 'lax',
		maxAge: 24 * 3600
	});
}

export async function mayVerify(cookies: Cookies, email: string) {
	const nonce = cookies.get(COOKIE);
	if (!nonce) return false;
	const doc = await pending.findOne({ _id: email.toLowerCase() });
	if (!doc) return false;
	const a = Buffer.from(sha(nonce));
	const b = Buffer.from(doc.nonce);
	return a.length === b.length && timingSafeEqual(a, b);
}

export const forgetVerification = (email: string) =>
	pending.deleteOne({ _id: email.toLowerCase() });

export async function endVerification(cookies: Cookies, email: string) {
	cookies.delete(COOKIE, { path: '/' });
	await forgetVerification(email);
}
