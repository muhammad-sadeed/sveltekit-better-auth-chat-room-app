import { MAX_IMAGE_BYTES, sniffImage, type ImageType } from './protocol.ts';

/** Longest edge we send for still images; plenty for chat, keeps P2P transfers quick. */
const MAX_EDGE = 2048;

/** Fits an image inside 320×320 (at least 64 wide) keeping its shape, so the layout doesn't jump. */
export const fitWidth = (w: number, h: number) =>
	Math.round(Math.max(64, Math.min(320, w, (320 * w) / h)));

export type PreparedImage = { bytes: Uint8Array; type: ImageType; w: number; h: number };

/**
 * Turns a picked/pasted/dropped file into bytes we're willing to send.
 * Still images are re-encoded (smaller, and drops EXIF such as GPS location);
 * GIFs are sent as-is so they keep animating. Throws an Error with a user-facing message.
 * `max`: byte limits, lower for photos the server stores (DMs).
 */
export async function prepareImage(
	file: Blob,
	max = { still: MAX_IMAGE_BYTES, gif: MAX_IMAGE_BYTES }
): Promise<PreparedImage> {
	const original = new Uint8Array(await file.arrayBuffer());
	const type = sniffImage(original);
	if (!type) throw new Error('Only PNG, JPEG, GIF or WebP images can be sent');

	const bitmap = await createImageBitmap(new Blob([original as BlobPart], { type })).catch(() => {
		throw new Error("Couldn't read that image");
	});
	const { width: w, height: h } = bitmap;

	if (type === 'image/gif') {
		bitmap.close();
		if (original.byteLength > max.gif)
			throw new Error(`GIFs can be up to ${max.gif / 1024 / 1024} MB`);
		return { bytes: original, type, w, h };
	}

	try {
		for (const [edge, quality] of [
			[MAX_EDGE, 0.85],
			[1280, 0.7],
			[1280, 0.5],
			[800, 0.5]
		] as const) {
			const scale = Math.min(1, edge / Math.max(w, h));
			const canvas = document.createElement('canvas');
			canvas.width = Math.max(1, Math.round(w * scale));
			canvas.height = Math.max(1, Math.round(h * scale));
			const ctx = canvas.getContext('2d');
			ctx?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
			const encode = (type: string) =>
				new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality));
			let blob = await encode('image/webp');
			if (blob && blob.type !== 'image/webp' && blob.size > max.still && ctx) {
				// Safari can't write WebP and gives a PNG, far too big for a photo: JPEG, on white.
				ctx.globalCompositeOperation = 'destination-over';
				ctx.fillStyle = '#fff';
				ctx.fillRect(0, 0, canvas.width, canvas.height);
				blob = await encode('image/jpeg');
			}
			if (!blob) continue;
			const bytes = new Uint8Array(await blob.arrayBuffer());
			const outType = sniffImage(bytes); // browsers without WebP encoding fall back to PNG
			if (outType && bytes.byteLength <= max.still)
				return { bytes, type: outType, w: canvas.width, h: canvas.height };
		}
	} finally {
		bitmap.close();
	}
	throw new Error('That image is too large to send');
}
