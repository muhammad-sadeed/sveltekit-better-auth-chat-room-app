import { MAX_IMAGE_BYTES, sniffImage, type ImageType } from './protocol.ts';

/** Longest edge we send for still images; plenty for chat, keeps P2P transfers quick. */
const MAX_EDGE = 2048;

export type PreparedImage = { bytes: Uint8Array; type: ImageType; w: number; h: number };

/**
 * Turns a picked/pasted/dropped file into bytes we're willing to send.
 * Still images are re-encoded (smaller, and drops EXIF such as GPS location);
 * GIFs are sent as-is so they keep animating. Throws an Error with a user-facing message.
 */
export async function prepareImage(file: Blob): Promise<PreparedImage> {
	const original = new Uint8Array(await file.arrayBuffer());
	const type = sniffImage(original);
	if (!type) throw new Error('Only PNG, JPEG, GIF or WebP images can be sent');

	const bitmap = await createImageBitmap(new Blob([original as BlobPart], { type })).catch(() => {
		throw new Error("Couldn't read that image");
	});
	const { width: w, height: h } = bitmap;

	if (type === 'image/gif') {
		bitmap.close();
		if (original.byteLength > MAX_IMAGE_BYTES) throw new Error('GIFs can be up to 5 MB');
		return { bytes: original, type, w, h };
	}

	try {
		for (const [edge, quality] of [
			[MAX_EDGE, 0.85],
			[1280, 0.7]
		] as const) {
			const scale = Math.min(1, edge / Math.max(w, h));
			const canvas = document.createElement('canvas');
			canvas.width = Math.max(1, Math.round(w * scale));
			canvas.height = Math.max(1, Math.round(h * scale));
			canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
			const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', quality));
			if (!blob) continue;
			const bytes = new Uint8Array(await blob.arrayBuffer());
			const outType = sniffImage(bytes); // browsers without WebP encoding fall back to PNG
			if (outType && bytes.byteLength <= MAX_IMAGE_BYTES)
				return { bytes, type: outType, w: canvas.width, h: canvas.height };
		}
	} finally {
		bitmap.close();
	}
	throw new Error('That image is too large to send');
}
