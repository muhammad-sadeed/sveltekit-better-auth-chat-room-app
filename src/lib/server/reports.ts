import type { ObjectId } from 'mongodb';
import { db, ensureIndexes } from './mongo.ts';

export const REASONS = ['spam', 'harassment', 'impersonation', 'inappropriate', 'other'] as const;

export type Report = {
	_id?: ObjectId;
	kind: 'bug' | 'user' | 'message';
	reporterId: string;
	targetUserId?: string;
	/** `photo`: id in `reportPhotos` (how long: `dateCopies` in admin.remote.ts); null if it couldn't be copied. */
	message?: { id: string; text: string; ts: Date; from: string; photo?: string | null };
	/** Newest first: what the reporter chose to attach when reporting a person. `photo`: as above, absent if not copied. */
	messages?: { text: string; ts: Date; photo?: string | null }[];
	reason: string;
	details: string;
	page?: string;
	userAgent?: string;
	status: 'open' | 'resolved';
	createdAt: Date;
	resolvedAt?: Date;
	messageDeleted?: boolean;
};
export const reports = db.collection<Report>('reports');

ensureIndexes(reports, [{ key: { status: 1, createdAt: -1 } }]);
