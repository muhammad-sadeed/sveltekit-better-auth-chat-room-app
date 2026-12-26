import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { MAX_GIF, MAX_STILL } from '#src/chat/dm.ts';
import { sniffImage } from '#src/chat/protocol.ts';
import type { OutPhoto } from './dm-outbox.ts';

/** From the library (several) or the camera. Empty: cancelled. Errors are for the person to read. */
export async function pickPhotos(from: 'library' | 'camera') {
	if (from === 'camera') {
		const { granted } = await ImagePicker.requestCameraPermissionsAsync();
		if (!granted) throw new Error('Allow the camera in your phone’s settings to take photos');
	}
	const res =
		from === 'camera'
			? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'] })
			: // No quality or editing: the picker would re-encode, and a GIF would stop moving.
				await ImagePicker.launchImageLibraryAsync({
					mediaTypes: ['images'],
					allowsMultipleSelection: true,
					selectionLimit: 10
				});
	return res.canceled ? [] : res.assets;
}

/**
 * A picked file as we're willing to send it, like the website's prepareImage: stills re-encoded
 * (smaller, and drops EXIF such as the location), GIFs as they are so they keep moving.
 */
export async function preparePhoto(asset: {
	uri: string;
	width: number;
	height: number;
}): Promise<OutPhoto> {
	const original = new File(asset.uri);
	// Not `slice`: it builds a Blob, which React Native can't from bytes.
	const head = sniffImage(await original.bytes());
	if (head === 'image/gif') {
		if (original.size > MAX_GIF) throw new Error(`GIFs can be up to ${MAX_GIF / 1024 / 1024} MB`);
		const { uri, width: w, height: h } = asset;
		return { uri, data: await original.base64(), w, h };
	}
	for (const [edge, compress] of [
		[2048, 0.85],
		[1280, 0.7],
		[1280, 0.5],
		[800, 0.5]
	]) {
		const context = ImageManipulator.manipulate(asset.uri);
		if (Math.max(asset.width, asset.height) > edge)
			context.resize(asset.width > asset.height ? { width: edge } : { height: edge });
		const image = await context.renderAsync();
		const saved = await image.saveAsync({ format: SaveFormat.WEBP, compress });
		const file = new File(saved.uri);
		if (file.size <= MAX_STILL)
			return { uri: saved.uri, data: await file.base64(), w: saved.width, h: saved.height };
		file.delete();
	}
	throw new Error('That image is too large to send');
}
