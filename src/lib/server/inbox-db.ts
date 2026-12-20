import { randomBytes } from 'node:crypto';
import { BETTER_AUTH_SECRET } from '$app/env/private';
import { db } from './mongo.ts';
import { inboxTopic } from './inbox.ts';

// Same collection as social.ts `profiles`; only the inbox seed field is used here.
const profiles = db.collection<{ _id: string; inboxSeed?: string }>('profiles');
const newSeed = () => randomBytes(12).toString('hex');

/** The user's current inbox topic (seed created on first use). Null without a profile (no username yet). */
export async function topicOf(userId: string) {
	let seed = (await profiles.findOne({ _id: userId }, { projection: { inboxSeed: 1 } }))?.inboxSeed;
	if (seed === undefined) {
		// Only sets a missing seed, so two first uses at once still agree (re-read below).
		await profiles.updateOne(
			{ _id: userId, inboxSeed: { $exists: false } },
			{ $set: { inboxSeed: newSeed() } }
		);
		seed = (await profiles.findOne({ _id: userId }, { projection: { inboxSeed: 1 } }))?.inboxSeed;
	}
	return seed ? inboxTopic(BETTER_AUTH_SECRET, userId, seed) : null;
}

/** New topics for both (unfriend): copies the other side kept stop working. */
export async function rotateInboxes(...userIds: string[]) {
	await Promise.all(
		userIds.map((_id) => profiles.updateOne({ _id }, { $set: { inboxSeed: newSeed() } }))
	);
}
