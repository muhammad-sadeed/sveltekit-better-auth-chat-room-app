import { db, ensureIndexes } from './mongo.ts';
import { hashHandoffToken, newHandoffToken } from './handoff.ts';

const TTL_MS = 60_000;

/** One-time sign-in tokens for the Android bubble WebView. `_id` is sha256(token), never the token. */
const handoffs = db.collection<{
	_id: string;
	userId: string;
	/** When the session that asked for it was signed in: the new one isn't a fresh sign-in. */
	signedInAt: Date;
	expiresAt: Date;
}>('handoffs');
ensureIndexes(handoffs, [{ key: { expiresAt: 1 }, expireAfterSeconds: 0 }]);

export async function mintHandoff(userId: string, signedInAt: Date) {
	const token = newHandoffToken();
	await handoffs.insertOne({
		_id: hashHandoffToken(token),
		userId,
		signedInAt,
		expiresAt: new Date(Date.now() + TTL_MS)
	});
	return token;
}

/** A session ended: tokens it may have asked for must not start a new one. */
export const dropHandoffs = (userId: string) => handoffs.deleteMany({ userId });

/** Single use: deletes the token and returns whose it was, or null if unknown/expired. */
export const consumeHandoff = (token: string) =>
	handoffs.findOneAndDelete({
		_id: hashHandoffToken(token),
		expiresAt: { $gt: new Date() }
	});
