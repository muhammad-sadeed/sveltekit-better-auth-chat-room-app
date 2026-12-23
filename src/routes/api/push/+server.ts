import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { rateLimit } from '#lib/server/ratelimit.ts';
import { pushSubs, savePushSub, subId } from '#lib/server/push.ts';
import { isPushEndpoint } from '#lib/server/push-pure.ts';

// An endpoint, not remote functions: the service worker calls it too (pushsubscriptionchange).

const endpoint = z.string().max(2048).refine(isPushEndpoint);
/** PushSubscription.toJSON(): a 65-byte uncompressed P-256 point and a 16-byte secret, base64url. */
const subscription = z.object({
	endpoint,
	keys: z.object({
		p256dh: z.string().regex(/^B[\w-]{86}$/),
		auth: z.string().regex(/^[\w-]{22}$/)
	}),
	/** From the service worker: the subscription this one replaces. */
	old: z.string().max(2048).optional()
});

async function read<T>(schema: z.ZodType<T>, request: Request, locals: App.Locals) {
	const { user, session } = locals;
	if (!user || !session) error(401, 'Not signed in');
	await rateLimit(`push:${user.id}`, 60, 600);
	const body = schema.safeParse(await request.json().catch(() => null));
	if (!body.success) error(400, "This browser's push service isn't supported");
	return { userId: user.id, sid: session.id, data: body.data };
}

/** Who is signed in, for push.svelte.ts: null rather than an error, it's asked on /login too. */
export function GET({ locals }) {
	return json({ user: locals.user?.id ?? null }, { headers: { 'cache-control': 'no-store' } });
}

/** This browser wants notifications for the signed-in user (also moves it from another account). */
export async function POST({ request, locals }) {
	const { userId, sid, data } = await read(subscription, request, locals);
	if (data.old && !(await pushSubs.findOne({ _id: subId(data.old), userId })))
		error(403, 'Not your subscription');
	await savePushSub({ userId, sid, endpoint: data.endpoint, ...data.keys });
	return json({ user: userId });
}

export async function DELETE({ request, locals }) {
	const { userId, data } = await read(z.object({ endpoint }), request, locals);
	await pushSubs.deleteOne({ _id: subId(data.endpoint), userId });
	return new Response(null, { status: 204 });
}
