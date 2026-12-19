import { error } from '@sveltejs/kit';
import { getRequestEvent } from '$app/server';
import { ADMIN_USER_IDS } from '$app/env/private';
import { db } from './mongo.ts';
import { isAdminIn } from './admin-pure.ts';

export function isAdmin(userId?: string | null) {
	return isAdminIn(ADMIN_USER_IDS, userId);
}

/** Admin-only entry point; 404 (not 403) so /admin's existence isn't revealed. */
export function requireAdmin() {
	const { locals } = getRequestEvent();
	if (!locals.user || !isAdmin(locals.user.id)) error(404, 'Not found');
	return locals.user;
}

export const adminlog = db.collection<{
	adminId: string;
	action: string;
	targetUserId: string | null;
	at: Date;
	detail?: string;
}>('adminlog');

export async function logAdmin(
	adminId: string,
	action: string,
	targetUserId: string | null,
	detail?: string
) {
	await adminlog.insertOne({
		adminId,
		action,
		targetUserId,
		at: new Date(),
		...(detail && { detail })
	});
}

adminlog
	.createIndex({ at: -1 })
	.catch((err) => console.error('Failed to create adminlog index:', err));
