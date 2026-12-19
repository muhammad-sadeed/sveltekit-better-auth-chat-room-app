import { error } from '@sveltejs/kit';
import { avatars } from '#lib/server/avatars.ts';

export async function GET({ params }) {
	if (!/^[a-zA-Z0-9]{1,64}$/.test(params.id)) error(404, 'Not found');
	const doc = await avatars.findOne({ _id: params.id });
	if (!doc) error(404, 'Not found');
	// Only png/jpeg/webp are ever stored (sniffed on upload); the rest stops any sniffing or scripting.
	return new Response(new Uint8Array(doc.data.buffer.subarray(0, doc.data.length())), {
		headers: {
			'Content-Type': doc.type,
			// The URL carries ?v=<updatedAt>, so a new upload is a new URL.
			'Cache-Control': 'public, max-age=31536000, immutable',
			'X-Content-Type-Options': 'nosniff',
			'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
			'Cross-Origin-Resource-Policy': 'same-origin'
		}
	});
}
