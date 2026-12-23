import { error } from '@sveltejs/kit';
import { dmPhotos, photoResponse } from '#lib/server/dm-photos.ts';
import { rateLimit } from '#lib/server/ratelimit.ts';
import { friendships } from '#lib/server/social.ts';

/** A photo from a direct message: only for the two people in it, while they're friends. */
export async function GET({ params, locals }) {
	if (!locals.user) error(401, 'Not signed in');
	if (!/^[a-f0-9]{32}$/.test(params.id)) error(404, 'Not found');
	await rateLimit(`dmimg:${locals.user.id}`, 300, 60);
	const doc = await dmPhotos.findOne({ _id: params.id });
	if (
		!doc?.conv.split(':').includes(locals.user.id) ||
		!(await friendships.findOne({ _id: doc.conv, status: 'accepted' }, { projection: { _id: 1 } }))
	)
		error(404, 'Not found');
	return photoResponse(doc);
}
