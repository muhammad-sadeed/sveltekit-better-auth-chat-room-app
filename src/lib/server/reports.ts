import type { ObjectId } from 'mongodb';
import { db, ensureIndexes } from './mongo.ts';

export const REASONS = ['spam', 'harassment', 'impersonation', 'inappropriate', 'other'] as const;

export const reports = db.collection<{
	_id?: ObjectId;
	kind: 'bug' | 'user' | 'message';
	reporterId: string;
	targetUserId?: string;
	message?: { id: string; text: string; ts: Date; from: string };
	reason: string;
	details: string;
	page?: string;
	userAgent?: string;
	status: 'open' | 'resolved';
	createdAt: Date;
	resolvedAt?: Date;
	messageDeleted?: boolean;
}>('reports');

ensureIndexes(reports, [{ key: { status: 1, createdAt: -1 } }]);
