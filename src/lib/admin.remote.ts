import { command, getRequestEvent, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { auth } from '#lib/server/auth.ts';
import { avatars } from '#lib/server/avatars.ts';
import { REPORT_PHOTO_DAYS, reportPhotos } from '#lib/server/dm-photos.ts';
import { adminlog, isAdmin, logAdmin, requireAdmin } from '#lib/server/admin.ts';
import {
	docJson,
	escapeRegex,
	redactedField,
	userFilterClauses,
	userIdArg,
	usersFilter,
	valueCandidates
} from '#lib/server/admin-pure.ts';
import { deleteUserFully } from '#lib/server/delete-user.ts';
import { PROTECTED, collectionOf, idFilter } from '#lib/server/admin-db.ts';
import { getSiteConfig, setSiteConfig } from '#lib/server/site.ts';
import { db } from '#lib/server/mongo.ts';
import { pushSubs } from '#lib/server/push.ts';
import { reports, type Report } from '#lib/server/reports.ts';
import { ROOM_CODE, rooms } from '#lib/server/rooms.ts';
import {
	HOLD_DAYS,
	blocks,
	eraseMessage,
	friendships,
	profiles,
	usernameHolds
} from '#lib/server/social.ts';
import { safeImage } from '#lib/server/social-pure.ts';

const PAGE = 25;
const users = () => db.collection('user');

function oid(id: string) {
	if (!ObjectId.isValid(id)) error(404, 'Not found');
	return new ObjectId(id);
}

async function loadUser(id: string) {
	const doc = await users().findOne({ _id: oid(id) });
	if (!doc) error(404, 'Not found');
	return doc;
}

async function providersOf(id: string) {
	const ctx = await auth.$context;
	const accounts = await ctx.internalAdapter.findAccounts(id);
	return accounts.map((a) => a.providerId);
}

async function usernames(ids: string[]) {
	const docs = await profiles.find({ _id: { $in: ids } }).toArray();
	return new Map(docs.map((d) => [d._id, d.username]));
}

export const adminStats = query(async () => {
	requireAdmin();
	const names = (await db.listCollections({}, { nameOnly: true }).toArray())
		.map((c) => c.name)
		.sort();
	const collections = await Promise.all(
		names.map(async (name) => {
			const c = db.collection(name);
			const [count, sizeBytes] = await Promise.all([
				c.estimatedDocumentCount(),
				db
					.command({ collStats: name })
					.then((s) => (typeof s.size === 'number' ? (s.size as number) : null))
					.catch(() => null)
			]);
			return { name, count, sizeBytes };
		})
	);
	const count = (n: string) => collections.find((c) => c.name === n)?.count ?? 0;
	return {
		users: count('user'),
		profiles: count('profiles'),
		friendships: count('friendships'),
		dms: count('dms'),
		rooms: count('rooms'),
		reportsOpen: await reports.countDocuments({ status: 'open' }),
		avatars: count('avatars'),
		sessions: count('session'),
		collections
	};
});

const page0 = z.number().int().min(0).default(0);

export const adminUsers = query(
	z.object({
		q: z.string().trim().max(100).default(''),
		page: page0,
		filter: usersFilter
	}),
	async ({ q, page, filter: f }) => {
		requireAdmin();
		const clauses: Record<string, unknown>[] = [];
		if (q) {
			const rx = new RegExp(escapeRegex(q), 'i');
			const byName = await profiles
				.find(
					{ username: { $regex: `^${escapeRegex(q.toLowerCase())}` } },
					{ projection: { _id: 1 } }
				)
				.limit(50)
				.toArray();
			clauses.push({
				$or: [
					{ name: rx },
					{ email: rx },
					{
						_id: {
							$in: byName
								.map((p) => p._id)
								.filter(ObjectId.isValid)
								.map((i) => new ObjectId(i))
						}
					}
				]
			});
		}
		const [profileIds, providerUserIds] = await Promise.all([
			f.username !== 'any' ? profiles.distinct('_id') : undefined,
			f.provider !== 'any'
				? db
						.collection('account')
						.distinct('userId', { providerId: f.provider })
						.then((ids) => ids.map(String))
				: undefined
		]);
		clauses.push(...userFilterClauses(f, { profileIds, providerUserIds }));
		const filter = clauses.length ? { $and: clauses } : {};
		const [total, docs] = await Promise.all([
			users().countDocuments(filter),
			users()
				.find(filter)
				.sort({ createdAt: -1, _id: -1 })
				.skip(page * PAGE)
				.limit(PAGE)
				.toArray()
		]);
		const ids = docs.map((d) => d._id.toString());
		const ctx = await auth.$context;
		const [names, extra] = await Promise.all([
			usernames(ids),
			Promise.all(
				ids.map(async (id) => {
					const [accounts, sessions] = await Promise.all([
						ctx.internalAdapter.findAccounts(id),
						ctx.internalAdapter.listSessions(id)
					]);
					return { providers: accounts.map((a) => a.providerId), sessions: sessions.length };
				})
			)
		]);
		return {
			total,
			users: docs.map((d, i) => ({
				id: ids[i],
				name: String(d.name ?? ''),
				email: String(d.email ?? ''),
				username: names.get(ids[i]) ?? null,
				image: safeImage(d.image, ids[i]),
				emailVerified: !!d.emailVerified,
				createdAt: new Date(d.createdAt).getTime(),
				providers: extra[i].providers,
				sessions: extra[i].sessions
			}))
		};
	}
);

export const adminUser = query(userIdArg, async (id) => {
	requireAdmin();
	const doc = await loadUser(id);
	const ctx = await auth.$context;
	const [profile, providers, sessions, friends, roomCount, reportsAgainst, reportsBy, blockedBy] =
		await Promise.all([
			profiles.findOne({ _id: id }),
			providersOf(id),
			ctx.internalAdapter.listSessions(id),
			friendships.countDocuments({ users: id, status: 'accepted' }),
			rooms.countDocuments({ ownerId: id }),
			reports.countDocuments({ targetUserId: id }),
			reports.countDocuments({ reporterId: id }),
			blocks.countDocuments({ to: id })
		]);
	return {
		id,
		name: String(doc.name ?? ''),
		email: String(doc.email ?? ''),
		emailVerified: !!doc.emailVerified,
		username: profile?.username ?? null,
		image: safeImage(doc.image, id),
		createdAt: new Date(doc.createdAt).getTime(),
		providers,
		sessions: sessions.map((s) => ({
			id: String(s.id),
			createdAt: new Date(s.createdAt).getTime(),
			expiresAt: new Date(s.expiresAt).getTime(),
			userAgent: s.userAgent ?? null,
			ipAddress: s.ipAddress ?? null
		})),
		friends,
		rooms: roomCount,
		reportsAgainst,
		reportsBy,
		blockedBy,
		lastSeen: profile?.lastSeen ? profile.lastSeen.getTime() : null
	};
});

export const adminDeleteUser = command(userIdArg, async (id) => {
	const admin = requireAdmin();
	if (id === admin.id || isAdmin(id)) error(400, "Can't delete an admin");
	await loadUser(id);
	await deleteUserFully(id);
	await logAdmin(admin.id, 'deleteUser', id);
	await adminStats().refresh();
});

export const adminBulkUsers = command(
	z.object({
		ids: z.array(userIdArg).min(1).max(100),
		action: z.enum(['delete', 'signout'])
	}),
	async ({ ids, action }) => {
		const admin = requireAdmin();
		const ctx = await auth.$context;
		const skipped: { id: string; reason: string }[] = [];
		let done = 0;
		for (const id of [...new Set(ids)]) {
			if (id === admin.id) {
				skipped.push({ id, reason: 'yourself' });
				continue;
			}
			if (action === 'delete' && isAdmin(id)) {
				skipped.push({ id, reason: 'admin' });
				continue;
			}
			try {
				if (!(await users().findOne({ _id: oid(id) }, { projection: { _id: 1 } }))) {
					skipped.push({ id, reason: 'not found' });
					continue;
				}
				if (action === 'delete') await deleteUserFully(id);
				else await ctx.internalAdapter.deleteUserSessions(id);
				await logAdmin(admin.id, action === 'delete' ? 'deleteUser' : 'revokeSessions', id, 'bulk');
				done++;
			} catch (e) {
				console.error('bulk user action failed:', e);
				skipped.push({ id, reason: 'failed' });
			}
		}
		await adminStats().refresh();
		return { done, skipped };
	}
);

export const adminRevokeSessions = command(userIdArg, async (id) => {
	const admin = requireAdmin();
	await loadUser(id);
	const ctx = await auth.$context;
	await ctx.internalAdapter.deleteUserSessions(id);
	await logAdmin(admin.id, 'revokeSessions', id);
	await Promise.all([adminUser(id).refresh(), adminStats().refresh()]);
});

export const adminResetUsername = command(userIdArg, async (id) => {
	const admin = requireAdmin();
	await loadUser(id);
	const old = await profiles.findOneAndDelete({ _id: id });
	// Block the reset name for everyone (the user included) for the usual hold period.
	if (old)
		await usernameHolds.updateOne(
			{ _id: old.username },
			{
				$set: {
					userId: 'admin-reset',
					until: new Date(Date.now() + HOLD_DAYS * 24 * 3600 * 1000)
				}
			},
			{ upsert: true }
		);
	await logAdmin(admin.id, 'resetUsername', id, old?.username);
	await adminUser(id).refresh();
});

export const adminRemoveAvatar = command(userIdArg, async (id) => {
	const admin = requireAdmin();
	await loadUser(id);
	const ctx = await auth.$context;
	await avatars.deleteOne({ _id: id });
	await ctx.internalAdapter.updateUser(id, { image: null });
	await logAdmin(admin.id, 'removeAvatar', id);
	await adminUser(id).refresh();
});

export const adminReports = query(
	z.object({
		status: z.enum(['open', 'resolved']).default('open'),
		page: z.number().int().min(0).default(0)
	}),
	async ({ status, page }) => {
		requireAdmin();
		const [total, docs] = await Promise.all([
			reports.countDocuments({ status }),
			reports
				.find({ status })
				.sort({ createdAt: -1, _id: -1 })
				.skip(page * PAGE)
				.limit(PAGE)
				.toArray()
		]);
		const ids = [
			...new Set(
				docs.flatMap((d) => [d.reporterId, d.targetUserId].filter((x): x is string => !!x))
			)
		];
		const [names, usernameMap, photos] = await Promise.all([
			users()
				.find(
					{ _id: { $in: ids.filter(ObjectId.isValid).map((i) => new ObjectId(i)) } },
					{ projection: { name: 1 } }
				)
				.toArray(),
			usernames(ids),
			reportPhotos.distinct('_id', {
				_id: {
					$in: docs.flatMap((d) =>
						[d.message, ...(d.messages ?? [])].flatMap((m) => m?.photo ?? [])
					)
				}
			})
		]);
		const nameMap = new Map(names.map((n) => [n._id.toString(), String(n.name ?? '')]));
		/** Null: the message had a photo, but its copy was never made or is deleted by now. */
		const photoOf = (id?: string | null) => (id && !photos.includes(id) ? null : id);
		const who = (id?: string) =>
			id
				? { id, name: nameMap.get(id) ?? 'Deleted user', username: usernameMap.get(id) ?? null }
				: null;
		return {
			total,
			reports: docs.map((d) => ({
				id: d._id!.toString(),
				kind: d.kind,
				reason: d.reason,
				details: d.details,
				page: d.page,
				userAgent: d.userAgent,
				status: d.status,
				createdAt: d.createdAt.getTime(),
				reporter: who(d.reporterId),
				target: who(d.targetUserId),
				message: d.message
					? { text: d.message.text, ts: d.message.ts.getTime(), photo: photoOf(d.message.photo) }
					: undefined,
				messageDeleted: d.messageDeleted ?? false,
				/** Theirs, newest first, attached by the reporter. */
				messages: d.messages?.map((m) => ({
					text: m.text,
					ts: m.ts.getTime(),
					photo: photoOf(m.photo)
				}))
			}))
		};
	}
);

/**
 * Copied photos go a day after no open report shows them any more (time to reopen it), so resolving
 * reports makes room for new ones. Reopened: back to the usual time.
 */
async function dateCopies({ status, message, messages, createdAt }: Report) {
	const ids = [message, ...(messages ?? [])].flatMap((m) => m?.photo ?? []);
	if (!ids.length) return;
	const DAY = 24 * 3600 * 1000;
	if (status === 'open') {
		const expiresAt = new Date(createdAt.getTime() + REPORT_PHOTO_DAYS * DAY);
		return void (await reportPhotos.updateMany({ _id: { $in: ids } }, { $max: { expiresAt } }));
	}
	const shown = { $in: ids };
	const open = await reports
		.find({ status: 'open', $or: [{ 'message.photo': shown }, { 'messages.photo': shown }] })
		.toArray();
	const needed = open.flatMap((r) =>
		[r.message, ...(r.messages ?? [])].flatMap((m) => m?.photo ?? [])
	);
	await reportPhotos.updateMany(
		{ _id: { $in: ids.filter((id) => !needed.includes(id)) } },
		{ $min: { expiresAt: new Date(Date.now() + DAY) } }
	);
}

export const adminSetReportStatus = command(
	z.object({ id: z.string(), status: z.enum(['open', 'resolved']) }),
	async ({ id, status }) => {
		const admin = requireAdmin();
		const report = await reports.findOneAndUpdate(
			{ _id: oid(id) },
			status === 'resolved'
				? { $set: { status, resolvedAt: new Date() } }
				: { $set: { status }, $unset: { resolvedAt: '' } },
			{ returnDocument: 'after' }
		);
		if (!report) error(404, 'Not found');
		await dateCopies(report);
		await logAdmin(admin.id, `report:${status}`, null, id);
		await adminStats().refresh();
	}
);

// ---- Sessions ----

const sessions = () => db.collection('session');
const idVariants = (id: string) => [id, new ObjectId(id)];

export const adminSessions = query(
	z.object({ page: page0, userId: userIdArg.optional() }),
	async ({ page, userId }) => {
		requireAdmin();
		const filter = userId ? { userId: { $in: idVariants(userId) } } : {};
		const [total, docs] = await Promise.all([
			sessions().countDocuments(filter),
			sessions()
				.find(filter, { projection: { token: 0 } })
				.sort({ createdAt: -1, _id: -1 })
				.skip(page * PAGE)
				.limit(PAGE)
				.toArray()
		]);
		const ids = [...new Set(docs.map((d) => String(d.userId)))];
		const owners = await users()
			.find(
				{ _id: { $in: ids.filter(ObjectId.isValid).map((i) => new ObjectId(i)) } },
				{ projection: { name: 1, email: 1 } }
			)
			.toArray();
		const byId = new Map(owners.map((o) => [o._id.toString(), o]));
		return {
			total,
			sessions: docs.map((d) => {
				const u = byId.get(String(d.userId));
				return {
					id: d._id.toString(),
					userId: String(d.userId),
					userName: u ? String(u.name ?? '') : 'Deleted user',
					userEmail: u ? String(u.email ?? '') : '',
					createdAt: new Date(d.createdAt).getTime(),
					expiresAt: new Date(d.expiresAt).getTime(),
					ipAddress: d.ipAddress ?? null,
					userAgent: d.userAgent ?? null
				};
			})
		};
	}
);

export const adminRevokeSession = command(z.string().max(100), async (id) => {
	const admin = requireAdmin();
	const { locals } = getRequestEvent();
	if (locals.session && id.toLowerCase() === String(locals.session.id))
		error(400, "Can't revoke your own session");
	const doc = await sessions().findOne({ _id: { $in: valueCandidates(id) } } as never, {
		projection: { userId: 1 }
	});
	if (!doc) error(404, 'Not found');
	await sessions().deleteOne({ _id: doc._id });
	await pushSubs.deleteMany({ sid: String(doc._id) });
	await logAdmin(admin.id, 'revokeSession', String(doc.userId), id);
	await adminStats().refresh();
});

// ---- Rooms ----

export const adminRooms = query(
	z.object({ page: page0, q: z.string().trim().max(20).default('') }),
	async ({ page, q }) => {
		requireAdmin();
		const filter = q ? { _id: { $regex: `^${escapeRegex(q.toUpperCase())}` } } : {};
		const [total, docs] = await Promise.all([
			rooms.countDocuments(filter),
			rooms
				.find(filter)
				.sort({ createdAt: -1, _id: -1 })
				.skip(page * PAGE)
				.limit(PAGE)
				.toArray()
		]);
		const ids = [...new Set(docs.map((d) => d.ownerId))];
		const owners = await users()
			.find(
				{ _id: { $in: ids.filter(ObjectId.isValid).map((i) => new ObjectId(i)) } },
				{ projection: { name: 1 } }
			)
			.toArray();
		const names = new Map(owners.map((o) => [o._id.toString(), String(o.name ?? '')]));
		return {
			total,
			rooms: docs.map((d) => ({
				code: d._id,
				ownerId: d.ownerId,
				ownerName: names.get(d.ownerId) ?? 'Deleted user',
				createdAt: d.createdAt.getTime(),
				lastUsedAt: d.lastUsedAt ? d.lastUsedAt.getTime() : null
			}))
		};
	}
);

export const adminDeleteRooms = command(
	z.object({ codes: z.array(z.string().regex(ROOM_CODE)).min(1).max(100) }),
	async ({ codes }) => {
		const admin = requireAdmin();
		const res = await rooms.deleteMany({ _id: { $in: [...new Set(codes)] } });
		await logAdmin(admin.id, 'deleteRooms', null, codes.join(',').slice(0, 500));
		await adminStats().refresh();
		return { done: res.deletedCount };
	}
);

// ---- Moderation ----

export const adminDeleteReportedMessage = command(z.string().max(100), async (id) => {
	const admin = requireAdmin();
	const report = await reports.findOne({ _id: oid(id) });
	if (!report) error(404, 'Not found');
	if (report.kind !== 'message' || !report.message) error(400, 'Not a message report');
	const deleted =
		ObjectId.isValid(report.message.id) &&
		(await eraseMessage({ _id: new ObjectId(report.message.id) }));
	await reports.updateOne(
		{ _id: report._id },
		{ $set: { messageDeleted: true, status: 'resolved', resolvedAt: new Date() } }
	);
	await dateCopies({ ...report, status: 'resolved' });
	await logAdmin(admin.id, 'deleteMessage', report.message.from, id);
	await adminStats().refresh();
	return { deleted };
});

// ---- Audit log ----

const LOG_PAGE = 50;

export const adminLog = query(
	z.object({
		page: page0,
		action: z.string().max(40).optional(),
		targetUserId: userIdArg.optional()
	}),
	async ({ page, action, targetUserId }) => {
		requireAdmin();
		const filter = {
			...(action && { action }),
			...(targetUserId && { targetUserId })
		};
		const [total, docs] = await Promise.all([
			adminlog.countDocuments(filter),
			adminlog
				.find(filter)
				.sort({ at: -1, _id: -1 })
				.skip(page * LOG_PAGE)
				.limit(LOG_PAGE)
				.toArray()
		]);
		const ids = [
			...new Set(docs.flatMap((d) => [d.adminId, d.targetUserId].filter((x): x is string => !!x)))
		];
		const [owners, usernameMap] = await Promise.all([
			users()
				.find(
					{ _id: { $in: ids.filter(ObjectId.isValid).map((i) => new ObjectId(i)) } },
					{ projection: { name: 1 } }
				)
				.toArray(),
			usernames(ids)
		]);
		const names = new Map(owners.map((o) => [o._id.toString(), String(o.name ?? '')]));
		const nm = (id: string) => names.get(id) ?? 'Deleted user';
		return {
			total,
			entries: docs.map((d) => ({
				id: d._id.toString(),
				at: d.at.getTime(),
				action: d.action,
				admin: d.adminId ? { id: d.adminId, name: nm(d.adminId) } : null,
				target: d.targetUserId
					? {
							id: d.targetUserId,
							name: nm(d.targetUserId),
							username: usernameMap.get(d.targetUserId) ?? null
						}
					: null,
				detail: d.detail ?? null
			}))
		};
	}
);

export const adminActions = query(async () => {
	requireAdmin();
	return ((await adminlog.distinct('action')) as string[]).sort();
});

// ---- Database browser ----

const collectionName = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/);
const DOC_PAGE = 20;

export const adminCollections = query(async () => {
	requireAdmin();
	const names = (await db.listCollections({}, { nameOnly: true }).toArray())
		.map((c) => c.name)
		.sort();
	return Promise.all(
		names.map(async (name) => ({ name, count: await db.collection(name).estimatedDocumentCount() }))
	);
});

export const adminDocs = query(
	z.object({
		collection: collectionName,
		page: page0,
		id: z.string().max(100).optional(),
		field: z
			.string()
			.regex(/^[A-Za-z0-9_.]{1,64}$/)
			.optional(),
		value: z.string().max(200).optional()
	}),
	async ({ collection, page, id, field, value }) => {
		requireAdmin();
		const c = await collectionOf(collection);
		// Searching a secret field would work as an oracle for its value.
		if (field && redactedField(field)) error(400, 'Field is not searchable');
		const filter: Record<string, unknown> = {};
		if (id) Object.assign(filter, idFilter(id));
		if (field && value !== undefined) filter[field] = { $in: valueCandidates(value) };
		const [total, docs] = await Promise.all([
			c.countDocuments(filter),
			c
				.find(filter, { projection: { data: 0 } }) // stored images: megabytes per page
				.sort({ _id: -1 })
				.skip(page * DOC_PAGE)
				.limit(DOC_PAGE)
				.toArray()
		]);
		return {
			total,
			docs: docs.map((d) => ({ id: String(d._id), json: docJson(d) }))
		};
	}
);

export const adminDeleteDoc = command(
	z.object({ collection: collectionName, id: z.string().max(100) }),
	async ({ collection, id }) => {
		const admin = requireAdmin();
		if (PROTECTED.has(collection)) error(400, 'Use the user tools for this collection');
		const c = await collectionOf(collection);
		const filter = idFilter(id);
		const { locals } = getRequestEvent();
		if (
			collection === 'session' &&
			locals.session &&
			id.toLowerCase() === String(locals.session.id)
		)
			error(400, "Can't delete your own session");
		const res = await c.deleteOne(filter);
		if (!res.deletedCount) error(404, 'Not found');
		await logAdmin(admin.id, 'deleteDoc', null, `${collection}/${id}`);
		await adminStats().refresh();
	}
);

// ---- Announcements / maintenance ----

const text300 = z.string().trim().max(300);
const siteConfig = z.object({
	banner: z.object({ text: text300.min(1), tone: z.enum(['info', 'warning']) }).nullable(),
	maintenance: z.object({ on: z.boolean(), message: text300 })
});

export const adminSiteConfig = query(async () => {
	requireAdmin();
	return getSiteConfig();
});

export const adminSetSiteConfig = command(siteConfig, async (cfg) => {
	const admin = requireAdmin();
	await setSiteConfig(cfg);
	await logAdmin(
		admin.id,
		'setSiteConfig',
		null,
		`banner:${cfg.banner ? cfg.banner.tone : 'off'} maintenance:${cfg.maintenance.on ? 'on' : 'off'}`
	);
	await adminSiteConfig().refresh();
	return cfg;
});
