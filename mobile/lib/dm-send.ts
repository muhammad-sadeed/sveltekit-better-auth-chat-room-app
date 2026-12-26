import { Image } from 'expo-image';
import { toast } from '~/ui/toast.tsx';
import { call, errorText } from './api.ts';
import { createOutbox } from './dm-outbox.ts';
import { poke } from './inbox.ts';
import { refresh, reload } from './query.ts';
import { onLeave } from './session.tsx';

/** Photo id → my own copy, so a photo I just sent isn't downloaded again. */
export const previews = new Map<string, string>();

export const outbox = createOutbox(
	async (username, m) => {
		const sent = await call(
			'sendDm',
			{
				username,
				re: m.re,
				cid: m.cid,
				...(m.photo
					? { photo: { data: m.photo.data, w: m.photo.w, h: m.photo.h } }
					: { text: m.text })
			},
			// A photo takes long on a slow connection.
			{ timeout: m.photo ? 120_000 : undefined }
		);
		if (sent.photo && m.photo) previews.set(sent.photo, m.photo.uri);
		poke(sent.inbox, 'dm');
		await reload('dmThread', username);
		void refresh('friends');
	},
	errorText,
	(username, why) => toast(`Not sent to @${username}`, { description: why, tone: 'error' })
);

// Nothing of one account's chats stays for the next: unsent messages and downloaded photos.
onLeave(() => {
	outbox.clear();
	previews.clear();
	return Promise.all([Image.clearMemoryCache(), Image.clearDiskCache()]);
});
