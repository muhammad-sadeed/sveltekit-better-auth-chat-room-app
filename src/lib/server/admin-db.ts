import { error } from '@sveltejs/kit';
import type { Document, Filter } from 'mongodb';
import { db } from './mongo.ts';
import { valueCandidates } from './admin-pure.ts';

/** Collections `adminDeleteDoc` refuses (use the user tools, which clean up everything). */
// users/accounts: delete via Users (full cleanup); adminlog + reports: audit trail and evidence stay tamper-free.
export const PROTECTED = new Set(['user', 'account', 'adminlog', 'reports', 'reportPhotos']);

/** The collection must exist (404 otherwise), so a typed name can't create or probe anything else. */
export async function collectionOf(name: string) {
	const found = await db.listCollections({ name }, { nameOnly: true }).toArray();
	if (!found.length) error(404, 'Not found');
	return db.collection(name);
}

/** `_id` as the string, an ObjectId (24 hex) or a number. */
export const idFilter = (id: string) => ({ _id: { $in: valueCandidates(id) } }) as Filter<Document>;
