// The plain parts of the app API (app-api.ts): no SvelteKit or database imports, so they're unit tested.

export const MAX_BODY = 3 * 1024 * 1024;

type Code = 'signin' | 'verify' | 'username' | 'maintenance';

export class ApiError extends Error {
	constructor(
		readonly status: number,
		message: string,
		readonly extra: { field?: string; code?: Code } = {}
	) {
		super(message);
	}
}

export const errorResponse = ({ status, message, extra }: ApiError) =>
	Response.json(
		{ error: { message, ...extra } },
		{ status, headers: { 'cache-control': 'no-store' } } // hooks.server.ts returns some itself
	);

/** The JSON body (undefined if empty), counted as it arrives: Content-Length is only a claim. */
export async function readBody(request: Request, max = MAX_BODY): Promise<unknown> {
	const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
	if (type !== 'application/json') throw new ApiError(415, 'Send JSON');
	const tooBig = () => new ApiError(413, 'That is too large');
	if (Number(request.headers.get('content-length')) > max) throw tooBig();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of request.body ?? []) {
		size += chunk.length;
		if (size > max) throw tooBig();
		chunks.push(chunk);
	}
	if (!size) return undefined;
	let body: unknown;
	try {
		body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
	} catch {
		throw new ApiError(400, 'Invalid JSON');
	}
	if (hostile(body)) throw new ApiError(400, 'Bad request');
	return body;
}

/** What no argument of ours looks like, and SvelteKit throws on: `__proto__` keys, deep nesting. */
const hostile = (v: unknown, depth = 5): boolean =>
	!!v &&
	typeof v === 'object' &&
	(!depth || Object.hasOwn(v, '__proto__') || Object.values(v).some((x) => hostile(x, depth - 1)));

/** Strict base64 to a File (what the schemas take), refused before anything is allocated. */
export function base64File(data: unknown, max: number, field: string) {
	const bad = (message: string) => new ApiError(400, message, { field });
	if (typeof data !== 'string' || !data) throw bad('No file');
	if (data.length > Math.ceil(max / 3) * 4) throw bad('That file is too large');
	if (data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw bad('Not a valid file');
	const bytes = Buffer.from(data, 'base64');
	if (bytes.length > max) throw bad('That file is too large');
	return new File([bytes], 'upload');
}

type Issue = { message: string; path?: readonly (PropertyKey | { key: PropertyKey })[] };

/** A refused form or argument. `field` is the form's field name, without the leading _. */
export function issueError(issues: readonly Issue[], tooMany: string) {
	const { message, path } = issues[0] ?? { message: 'Bad request' };
	const first = path?.[0];
	const key = typeof first === 'object' ? first.key : first;
	return new ApiError(message === tooMany ? 429 : 400, message, {
		...(typeof key === 'string' && { field: key.replace(/^_/, '') })
	});
}

/** A JSON object argument, or an empty one (the schema then says what's missing). */
export const record = (v: unknown): Record<string, unknown> =>
	v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/**
 * The app signs in with `Authorization: Bearer` only. Drops the request's cookies and gives it an empty
 * jar that lives for this request: what's read from it was set by us, and nothing is sent back.
 */
export function bearerOnly(event: { request: Request; cookies: import('@sveltejs/kit').Cookies }) {
	event.request.headers.delete('cookie');
	const jar = new Map<string, string>();
	const { parse, serialize } = event.cookies;
	event.cookies = {
		get: (name) => jar.get(name),
		getAll: () => [...jar].map(([name, value]) => ({ name, value })),
		set: (name, value, opts) => void (opts?.maxAge === 0 ? jar.delete(name) : jar.set(name, value)),
		delete: (name) => void jar.delete(name),
		parse,
		serialize
	};
}
