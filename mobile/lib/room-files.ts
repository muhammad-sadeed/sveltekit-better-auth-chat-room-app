import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { MAX_IMAGE_BYTES, newId, sniffImage, type ImageType } from '#src/chat/protocol.ts';

// Room pictures live as files, so a room full of them costs no memory: only what's on screen is decoded.
const dir = new Directory(Paths.cache, 'room');
/** Bytes per picture shown, by address. */
const sizes = new Map<string, number>();

const quietly = (fn: () => void) => {
	try {
		fn();
	} catch {
		// Already gone: the system may empty the cache at any time.
	}
};

// Left over from a run that was killed: this file is loaded before any room opens.
quietly(() => dir.exists && dir.delete());

export const pictureSize = (url: string) => sizes.get(url) ?? 0;

/** Writes a picture (already checked) and returns its address. */
export async function savePicture(bytes: Uint8Array, type: ImageType) {
	dir.create({ intermediates: true, idempotent: true });
	const file = new File(dir, `${newId()}.${type.slice('image/'.length)}`);
	await file.write(bytes);
	sizes.set(file.uri, bytes.byteLength);
	return file.uri;
}

export function deletePicture(url: string) {
	if (sizes.delete(url)) quietly(() => new File(url).delete());
}

/** Longest edge and quality, as on the website: the first that fits is sent. */
const TRIES = [
	[2048, 0.85],
	[1280, 0.7],
	[1280, 0.5],
	[800, 0.5]
] as const;

/**
 * Turns a picked file into bytes to send. Stills are encoded again: smaller, and without their EXIF
 * (GPS position). GIFs go as they are, so they keep moving. Throws an Error for the user.
 */
export async function preparePicture(uri: string, w: number, h: number, mime?: string) {
	if (mime ? mime === 'image/gif' : /\.gif$/i.test(uri)) {
		const file = new File(uri);
		if (file.size > MAX_IMAGE_BYTES) throw new Error('GIFs can be up to 5 MB');
		const bytes = await file.bytes();
		if (sniffImage(bytes) === 'image/gif') return { bytes, type: 'image/gif' as const, w, h };
	}
	for (const [edge, compress] of TRIES) {
		const source = ImageManipulator.manipulate(uri, { maxWidth: edge, maxHeight: edge });
		const image = await source
			.renderAsync()
			.catch(() => {
				throw new Error("Couldn't read that image");
			})
			.finally(() => source.release());
		let saved: File | undefined;
		try {
			const out = await image.saveAsync({ format: SaveFormat.WEBP, compress });
			saved = new File(out.uri);
			if (saved.size > MAX_IMAGE_BYTES) continue;
			const bytes = await saved.bytes();
			const type = sniffImage(bytes);
			if (type) return { bytes, type, w: out.width, h: out.height };
		} finally {
			image.release();
			quietly(() => saved?.delete());
		}
	}
	throw new Error('That image is too large to send');
}
