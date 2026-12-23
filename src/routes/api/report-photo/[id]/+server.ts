import { error } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/admin.ts';
import { photoResponse, reportPhotos } from '#lib/server/dm-photos.ts';

/** The photo of a reported message, as it was when reported. */
export async function GET({ params }) {
	requireAdmin();
	const doc = await reportPhotos.findOne({ _id: params.id });
	if (!doc) error(404, 'Not found');
	return photoResponse(doc);
}
