import { error } from '@sveltejs/kit';
import { db } from './mongo.ts';

// Shared across serverless instances (in-memory counters would reset per instance).
const hits = db.collection<{ _id: string; count: number; expiresAt: Date }>('ratelimits');
hits
	.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
	.catch((err) => console.error('Failed to create ratelimits TTL index:', err));

export const TOO_MANY = 'Too many attempts. Try again in a bit.';

/** Fixed-window limiter: true once `key` is used more than `max` times in `windowSec`. */
export async function overLimit(key: string, max: number, windowSec: number) {
	const window = Math.floor(Date.now() / 1000 / windowSec);
	const doc = await hits.findOneAndUpdate(
		{ _id: `${key}:${window}` },
		{ $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 1) * windowSec * 1000) } },
		{ upsert: true, returnDocument: 'after' }
	);
	return !!doc && doc.count > max;
}

/** For loads/commands with no form to show an error in: throws 429. */
export async function rateLimit(key: string, max: number, windowSec: number) {
	if (await overLimit(key, max, windowSec)) error(429, TOO_MANY);
}

/** Sliding cooldown: claims `key` and returns true unless it was claimed in the last `sec` seconds. */
export async function cooldown(key: string, sec: number) {
	const now = new Date();
	try {
		// A live claim doesn't match the filter, so the upsert's insert hits the duplicate _id.
		await hits.updateOne(
			{ _id: `cd:${key}`, expiresAt: { $lte: now } },
			{ $set: { count: 1, expiresAt: new Date(now.getTime() + sec * 1000) } },
			{ upsert: true }
		);
		return true;
	} catch (e) {
		if ((e as { code?: number }).code === 11000) return false;
		throw e;
	}
}
