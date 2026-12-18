import { db } from './mongo.ts';
import { hashHandoffToken, newHandoffToken } from './handoff.ts';

const TTL_MS = 60_000;

/** One-time sign-in tokens for the Android bubble WebView. `_id` is sha256(token), never the token. */
const handoffs = db.collection<{ _id: string; userId: string; expiresAt: Date }>('handoffs');
handoffs
	.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
	.catch((err) => console.error('Failed to create handoffs TTL index:', err));

export async function mintHandoff(userId: string) {
	const token = newHandoffToken();
	await handoffs.insertOne({
		_id: hashHandoffToken(token),
		userId,
		expiresAt: new Date(Date.now() + TTL_MS)
	});
	return token;
}

/** Single use: deletes the token and returns its user id, or null if unknown/expired. */
export async function consumeHandoff(token: string) {
	const doc = await handoffs.findOneAndDelete({
		_id: hashHandoffToken(token),
		expiresAt: { $gt: new Date() }
	});
	return doc?.userId ?? null;
}
