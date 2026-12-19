import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { auth } from '#lib/server/auth.ts';
import { avatars } from '#lib/server/avatars.ts';
import { isAdmin, logAdmin, requireAdmin } from '#lib/server/admin.ts';
import { escapeRegex, userIdArg } from '#lib/server/admin-pure.ts';
import { db } from '#lib/server/mongo.ts';
import { reports } from '#lib/server/reports.ts';
import { rooms } from '#lib/server/rooms.ts';
import {
	HOLD_DAYS,
	deleteSocial,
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

export const adminUsers = query(
	z.object({ q: z.string().trim().max(100).default(''), page: z.number().int().min(0).default(0) }),
	async ({ q, page }) => {
		requireAdmin();
		let filter = {};
		if (q) {
			const rx = new RegExp(escapeRegex(q), 'i');
			const byName = await profiles
				.find(
					{ username: { $regex: `^${escapeRegex(q.toLowerCase())}` } },
					{ projection: { _id: 1 } }
				)
				.limit(50)
				.toArray();
			filter = {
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
			};
		}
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
	const [profile, providers, sessions, friends, roomCount, reportsAgainst, reportsBy] =
		await Promise.all([
			profiles.findOne({ _id: id }),
			providersOf(id),
			ctx.internalAdapter.listSessions(id),
			friendships.countDocuments({ users: id, status: 'accepted' }),
			rooms.countDocuments({ ownerId: id }),
			reports.countDocuments({ targetUserId: id }),
			reports.countDocuments({ reporterId: id })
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
		lastSeen: profile?.lastSeen ? profile.lastSeen.getTime() : null
	};
});

export const adminDeleteUser = command(userIdArg, async (id) => {
	const admin = requireAdmin();
	if (id === admin.id || isAdmin(id)) error(400, "Can't delete an admin");
	await loadUser(id);
	const ctx = await auth.$context;
	// Removes the user, their sessions and accounts.
	await ctx.internalAdapter.deleteUser(id);
	await Promise.all([rooms.deleteMany({ ownerId: id }), deleteSocial(id)]);
	await logAdmin(admin.id, 'deleteUser', id);
	await adminStats().refresh();
});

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
		const [names, usernameMap] = await Promise.all([
			users()
				.find(
					{ _id: { $in: ids.filter(ObjectId.isValid).map((i) => new ObjectId(i)) } },
					{ projection: { name: 1 } }
				)
				.toArray(),
			usernames(ids)
		]);
		const nameMap = new Map(names.map((n) => [n._id.toString(), String(n.name ?? '')]));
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
				message: d.message ? { text: d.message.text, ts: d.message.ts.getTime() } : undefined
			}))
		};
	}
);

export const adminSetReportStatus = command(
	z.object({ id: z.string(), status: z.enum(['open', 'resolved']) }),
	async ({ id, status }) => {
		const admin = requireAdmin();
		const res = await reports.updateOne(
			{ _id: oid(id) },
			status === 'resolved'
				? { $set: { status, resolvedAt: new Date() } }
				: { $set: { status }, $unset: { resolvedAt: '' } }
		);
		if (!res.matchedCount) error(404, 'Not found');
		await logAdmin(admin.id, `report:${status}`, null, id);
		await adminStats().refresh();
	}
);
