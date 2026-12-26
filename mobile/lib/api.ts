import { SERVER, USER_AGENT } from './config.ts';
import type { Api } from './types.ts';

export class ApiError extends Error {
	constructor(
		/** 0: no answer (offline, or the server is down). */
		readonly status: number,
		message: string,
		/** The form field it's about. */
		readonly field?: string,
		readonly code?: 'signin' | 'verify' | 'username' | 'maintenance'
	) {
		super(message);
	}
}

let token: string | null = null;
let onSignedOut = () => {};
let onGated = () => {};
/** Only session.tsx calls these. */
export const setToken = (t: string | null) => (token = t);
export const whenSignedOut = (fn: () => void) => (onSignedOut = fn);
/** The account has no username any more (an admin took it) or isn't verified. */
export const whenGated = (fn: () => void) => (onGated = fn);

/** For things that load by address, like photos in messages (`/api/dm-photo/<id>`). */
export const authHeaders = () => ({
	'user-agent': USER_AGENT,
	...(token && { authorization: `Bearer ${token}` })
});

/** Runs one of the website's functions (src/lib/server/app-api.ts). Throws ApiError. */
export async function call<K extends keyof Api>(
	name: K,
	...[arg, { timeout = 30_000 } = {}]: Api[K][0] extends void
		? []
		: [arg: Api[K][0], options?: { timeout?: number }]
): Promise<Api[K][1]> {
	const sent = token;
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), timeout);
	let res: Response;
	let body: { data?: Api[K][1]; error?: { message: string; field?: string; code?: never } };
	try {
		res = await fetch(`${SERVER}/api/app/${name}`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...authHeaders() },
			body: arg === undefined ? '' : JSON.stringify(arg),
			credentials: 'omit',
			signal: abort.signal
		});
		body = await res.json();
	} catch {
		throw new ApiError(0, "Can't reach Burble. Check your connection.");
	} finally {
		clearTimeout(timer);
	}
	if (res.ok) return body.data as Api[K][1];
	const { message = 'Something went wrong', field, code } = body.error ?? {};
	// Not if someone signed in again meanwhile.
	if (sent && sent === token) {
		if (code === 'signin') onSignedOut();
		if (code === 'username' || code === 'verify') onGated();
	}
	throw new ApiError(res.status, message, field, code);
}

export const errorText = (e: unknown) =>
	e instanceof ApiError ? e.message : 'Something went wrong';

/** Addresses in answers are relative to the website. */
export const absolute = (url: string | null | undefined) =>
	url ? new URL(url, SERVER).toString() : null;
