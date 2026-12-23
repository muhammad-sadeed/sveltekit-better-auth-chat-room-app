import { error } from '@sveltejs/kit';
import { Binary, type ObjectId } from 'mongodb';
import { ALL_PHOTO_BYTES, MAX_GIF, MAX_STILL } from '#lib/chat/dm.ts';
import { sniffImage, type ImageType } from '#lib/chat/protocol.ts';
import { db, ensureIndexes } from './mongo.ts';

type Stored = { data: Binary; type: ImageType };

/**
 * Photos in direct messages, apart from the messages (`dms.photo.id`), so threads stay small.
 * Stored in one transaction with their message (storeDm): neither exists without the other.
 */
export const dmPhotos = db.collection<
	Stored & {
		_id: string; // random: part of the URL
		conv: string; // pairKey
		msg: ObjectId;
		from: string;
		size: number; // bytes
		createdAt: Date;
	}
>('dmPhotos');
// Both cover prunePhotos: it never reads the images.
ensureIndexes(dmPhotos, [
	{ key: { conv: 1, createdAt: -1, _id: -1, msg: 1, size: 1 } },
	{ key: { from: 1, createdAt: -1, _id: -1, msg: 1, size: 1 } }
]);

/** Copies of reported photos (same id, so one each), for admins only; they outlive the message. */
export const reportPhotos = db.collection<Stored & { _id: string; expiresAt: Date }>(
	'reportPhotos'
);
export const REPORT_PHOTO_DAYS = 90;
ensureIndexes(reportPhotos, [{ key: { expiresAt: 1 }, expireAfterSeconds: 0 }]);

/** Checks an upload by its bytes, never by the declared type; no SVG. */
export async function readPhoto(file: File) {
	const bytes = new Uint8Array(await file.arrayBuffer());
	const type = sniffImage(bytes);
	if (!type) error(400, 'Only PNG, JPEG, GIF or WebP images can be sent');
	if (bytes.length > (type === 'image/gif' ? MAX_GIF : MAX_STILL))
		error(413, 'That image is too large to send');
	return { data: new Binary(bytes), type, size: bytes.length };
}

let stored = { bytes: 0, at: 0 };
/**
 * Claims room for `size` more bytes under ALL_PHOTO_BYTES; false if there is none, or if that can't
 * be told. Measured every 30s per instance, plus what this instance added since.
 */
export async function roomFor(size: number) {
	try {
		if (Date.now() - stored.at > 30_000) {
			const [a, b] = await Promise.all(
				[dmPhotos, reportPhotos].map((c) => db.command({ collStats: c.collectionName }))
			);
			stored = { bytes: a.size + b.size, at: Date.now() };
		}
	} catch (e) {
		console.error('photo storage not measured:', (e as Error)?.name);
		return false;
	}
	if (!(stored.bytes + size <= ALL_PHOTO_BYTES)) return false; // also when a size is missing (NaN)
	stored.bytes += size;
	return true;
}

/** Only sniffed raster types are ever stored; the headers stop any sniffing or scripting. */
export function photoResponse(doc: Stored) {
	return new Response(new Uint8Array(doc.data.buffer.subarray(0, doc.data.length())), {
		headers: {
			'Content-Type': doc.type,
			// Vary: another account in this browser must not be served it from the cache.
			'Cache-Control': 'private, max-age=3600',
			Vary: 'Cookie',
			'X-Content-Type-Options': 'nosniff',
			'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
			'Cross-Origin-Resource-Policy': 'same-origin'
		}
	});
}
