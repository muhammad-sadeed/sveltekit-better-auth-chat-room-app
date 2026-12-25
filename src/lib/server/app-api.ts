import { createHash } from 'node:crypto';
import { getRequestEvent } from '$app/server';
import { isHttpError, isRedirect, isValidationError } from '@sveltejs/kit';
import { APIError } from 'better-auth/api';
import { z } from 'zod';
import * as account from '#lib/auth.remote.ts';
import * as calls from '#lib/calls.remote.ts';
import * as profile from '#lib/profile.remote.ts';
import * as reporting from '#lib/reports.remote.ts';
import * as room from '#lib/rooms.remote.ts';
import * as social from '#lib/social.remote.ts';
import { MAX_GIF } from '#lib/chat/dm.ts';
import { parseRoomCode } from '#lib/room-code.ts';
import {
	ApiError,
	base64File,
	errorResponse,
	issueError,
	readBody,
	record
} from './app-api-pure.ts';
import { auth } from './auth.ts';
import { MAX_AVATAR } from './avatars.ts';
import { DB_DOWN, isDbDown } from './mongo.ts';
import { openRoom } from './open-room.ts';
import { dropPhone, savePhone } from './push.ts';
import { TOO_MANY, cooldown, overLimit } from './ratelimit.ts';
import { handleOf } from './social.ts';
import { safeImage } from './social-pure.ts';

// The native apps' API: one POST per function, running the website's own remote functions, so the
// rules (validation, rate limits, permissions) are theirs. hooks.server.ts has already dropped the
// cookies (bearer token only) and handled maintenance.

type Entry = {
	/** public: anyone; session: signed in; user (default): verified and with a username. */
	access?: 'public' | 'session';
	run: (arg: unknown) => unknown;
};

/** A command or query: it validates its argument and rate limits itself. */
const fn = (f: unknown, access?: Entry['access']): Entry => ({
	access,
	run: f as Entry['run']
});

// shortcut: a form is run through `__.fn` (SvelteKit 3.1 internal: schema, then the function). The
// check below fails the build if an upgrade changes that.
type Internals = {
	__?: {
		fn?: (
			data: unknown,
			meta: object,
			formData: null
		) => Promise<{ result?: unknown; issues?: Parameters<typeof issueError>[0] }>;
	};
};
for (const form of [
	account.signIn,
	account.signUp,
	account.signOut,
	account.verifyEmail,
	account.changePassword,
	account.deleteAccount,
	social.setUsername,
	social.addFriend,
	room.createRoom,
	profile.uploadAvatar,
	profile.changeUsername,
	reporting.reportBug
])
	if (typeof (form as Internals).__?.fn !== 'function')
		throw new Error('SvelteKit changed how forms run: update app-api.ts');

/**
 * Runs a form: its result, or where it redirected to if that's what `to` expects (any other
 * redirect, e.g. to the signed-out page, is a failure).
 */
async function submit(form: unknown, data: unknown, to?: string) {
	try {
		const { result, issues } = await (form as Internals).__!.fn!(record(data), {}, null);
		if (issues?.length) throw issueError(issues, TOO_MANY);
		const refused = record(result).error;
		if (typeof refused === 'string') throw new ApiError(refused === TOO_MANY ? 429 : 400, refused);
		return result;
	} catch (e) {
		if (to && isRedirect(e) && e.location.startsWith(to)) return e.location;
		throw e;
	}
}

const sessionCookie = async () => (await auth.$context).authCookies.sessionToken.name;

/** Forgets what reading the session may have set, so that `token()` is only ever a new sign-in's. */
async function forgetCookies() {
	const { cookies } = getRequestEvent();
	cookies.delete(await sessionCookie(), { path: '/' });
}

/** The session better-auth just made (the signed cookie value, which works as a bearer token). */
async function token() {
	const value = getRequestEvent().cookies.get(await sessionCookie());
	if (!value) throw new Error('Signed in, but no session cookie was set');
	return { token: value };
}

/** An unverified account: the app sends `pending` back with the code (the website's `pv` cookie). */
const toVerify = () => ({ verify: true, pending: getRequestEvent().cookies.get('pv') });

function parse<T>(schema: z.ZodType<T>, arg: unknown) {
	const res = schema.safeParse(arg);
	if (!res.success) throw issueError(res.error.issues, TOO_MANY);
	return res.data;
}

const googleArg = z.object({ idToken: z.string().min(1).max(8192) });
const roomArg = z.object({ code: z.string().max(300), peerId: z.string().min(1).max(64) });
// push.ts checks what they hold and rate limits.
const phoneArg = z.object({ token: z.string(), key: z.string() });

const api: Record<string, Entry> = {
	signIn: {
		access: 'public',
		async run(arg) {
			await forgetCookies();
			const to = await submit(account.signIn, arg, '/');
			return String(to).startsWith('/verify') ? toVerify() : token();
		}
	},
	signUp: {
		access: 'public',
		async run(arg) {
			const data = record(arg);
			await submit(account.signUp, { ...data, confirm: data.password }, '/verify');
			return toVerify();
		}
	},
	verifyEmail: {
		access: 'public',
		async run(arg) {
			const { pending, ...data } = record(arg);
			await forgetCookies();
			if (typeof pending === 'string' && pending.length <= 100)
				getRequestEvent().cookies.set('pv', pending, { path: '/' });
			await submit(account.verifyEmail, data, '/welcome');
			return token();
		}
	},
	resendCode: fn(account.resendCode, 'public'),
	requestReset: fn(account.requestReset, 'public'),
	signInWithGoogle: {
		access: 'public',
		async run(arg) {
			const { idToken } = parse(googleArg, arg);
			const { request, locals, getClientAddress } = getRequestEvent();
			if (await overLimit(`signin:ip:${getClientAddress()}`, 20, 600))
				throw new ApiError(429, TOO_MANY);
			// Works once: Google's token is good for an hour, and whoever got hold of it could use it too.
			// Without the signature, whose last character can be written in several ways.
			const signed = idToken.slice(0, idToken.lastIndexOf('.'));
			const used = createHash('sha256').update(signed).digest('hex');
			if (!(await cooldown(`google:${used}`, 2 * 3600)))
				throw new ApiError(400, 'Google sign-in failed');
			await forgetCookies();
			try {
				// Checks signature, issuer, age and audience (our client id); links accounts as on the web.
				await auth.api.signInSocial({
					body: { provider: 'google', idToken: { token: idToken } },
					headers: request.headers
				});
			} catch (e) {
				if (!(e instanceof APIError)) throw e;
				throw new ApiError(400, 'Google sign-in failed');
			}
			// Signing in again replaces this phone's session (on the web: `hooks.after` in auth.ts).
			if (locals.session)
				await (await auth.$context).internalAdapter.deleteSession(locals.session.token);
			return token();
		}
	},

	signOut: {
		access: 'session',
		async run() {
			await submit(account.signOut, {}, '/login');
		}
	},
	me: {
		access: 'session',
		async run() {
			const user = getRequestEvent().locals.user!;
			const handle = await handleOf(user.id);
			return {
				id: user.id,
				email: user.email,
				name: user.name,
				image: safeImage(user.image, user.id),
				username: handle?.slice(1) ?? null,
				emailVerified: user.emailVerified
			};
		}
	},
	setUsername: {
		access: 'session',
		async run(arg) {
			await submit(social.setUsername, arg);
		}
	},

	createRoom: {
		async run() {
			const to = await submit(room.createRoom, {}, '/room/');
			return { code: String(to).slice('/room/'.length) };
		}
	},
	openRoom: {
		async run(arg) {
			const { code: typed, peerId } = parse(roomArg, arg);
			const code = parseRoomCode(typed);
			if (!code) throw new ApiError(400, "That's not a room code", { field: 'code' });
			const data = await openRoom(getRequestEvent().locals.user!.id, code);
			if (!data) throw new ApiError(403, 'Pick a username first', { code: 'username' });
			return { ...data, ticket: await room.roomTicket({ code, peerId }) };
		}
	},
	roomTicket: fn(room.roomTicket),
	roomCheckIn: fn(room.roomCheckIn),

	startCall: fn(calls.startCall),
	acceptCall: fn(calls.acceptCall),
	endCall: fn(calls.endCall),
	callTicket: fn(calls.callTicket),
	callState: fn(calls.callState),
	incomingCall: fn(calls.incomingCall),
	ringOutcome: fn(calls.ringOutcome),

	friends: fn(social.friends),
	addFriend: { run: (arg) => submit(social.addFriend, arg) },
	respondFriend: fn(social.respondFriend),
	removeFriend: fn(social.removeFriend),
	recentlyEnded: fn(social.recentlyEnded),
	blockedPeople: fn(social.blockedPeople),
	blockUser: fn(social.blockUser),
	unblockUser: fn(social.unblockUser),

	dmThread: fn(social.dmThread),
	dmOlder: fn(social.dmOlder),
	sendDm: {
		run(arg) {
			const data = record(arg);
			if (data.photo !== undefined) {
				const { data: base64, w, h } = record(data.photo);
				data.photo = { file: base64File(base64, MAX_GIF, 'photo'), w, h };
			}
			return (social.sendDm as Entry['run'])(data);
		}
	},
	reactDm: fn(social.reactDm),
	deleteDm: fn(social.deleteDm),
	heartbeat: fn(social.heartbeat),

	changeUsername: { run: (arg) => submit(profile.changeUsername, arg) },
	uploadAvatar: {
		run: (arg) =>
			submit(profile.uploadAvatar, {
				file: base64File(record(arg).data, MAX_AVATAR, 'file')
			})
	},
	removeAvatar: fn(profile.removeAvatar),

	accountSecurity: fn(account.accountSecurity),
	changePassword: {
		run(arg) {
			const { current, password } = record(arg);
			const data = { _current: current, _password: password, _confirm: password };
			return submit(account.changePassword, data);
		}
	},
	signOutDevice: fn(account.signOutDevice),
	signOutOthers: fn(account.signOutOthers),
	deleteAccount: {
		async run(arg) {
			const { username, password } = record(arg);
			await submit(account.deleteAccount, { username, _password: password }, '/login');
		}
	},

	reportBug: { run: (arg) => submit(reporting.reportBug, arg) },
	reportUser: fn(reporting.reportUser),
	reportMessage: fn(reporting.reportMessage),

	registerPhone: {
		async run(arg) {
			const phone = parse(phoneArg, arg);
			const { user, session } = getRequestEvent().locals;
			await savePhone({ userId: user!.id, sid: session!.id, ...phone });
		}
	},
	unregisterPhone: {
		async run(arg) {
			const { token } = parse(phoneArg.pick({ token: true }), arg);
			await dropPhone(getRequestEvent().locals.user!.id, token);
		}
	}
};

async function checkAccess(access: Entry['access']) {
	const { user } = getRequestEvent().locals;
	if (access === 'public') return;
	if (!user) throw new ApiError(401, 'Not signed in', { code: 'signin' });
	if (access === 'session') return;
	if (!user.emailVerified) throw new ApiError(403, 'Verify your email first', { code: 'verify' });
	if (!(await handleOf(user.id)))
		throw new ApiError(403, 'Pick a username first', { code: 'username' });
}

/** What a thrown value tells the app: never more than the website would show. */
function toApiError(e: unknown) {
	if (e instanceof ApiError) return e;
	if (isValidationError(e)) return issueError(e.issues, TOO_MANY);
	const signedOut = new ApiError(401, 'Not signed in', { code: 'signin' });
	if (isHttpError(e)) return e.status === 401 ? signedOut : new ApiError(e.status, e.body.message);
	if (isRedirect(e) && ['/login', '/api/signed-out'].some((p) => e.location.startsWith(p)))
		return signedOut;
	console.error('app API:', e);
	return isDbDown(e) ? new ApiError(503, DB_DOWN) : new ApiError(500, 'Something went wrong');
}

export async function appCall(name: string) {
	try {
		// Own names only: `constructor` and friends aren't functions of ours.
		if (!Object.hasOwn(api, name)) throw new ApiError(404, 'Not found');
		const { access, run } = api[name];
		const { request } = getRequestEvent();
		await checkAccess(access); // before reading what may be 3 MB
		const data = await run(await readBody(request, access === 'public' ? 16 * 1024 : undefined));
		return Response.json({ data: data ?? null });
	} catch (e) {
		return errorResponse(toApiError(e));
	}
}
