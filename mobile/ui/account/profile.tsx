import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { ImageUp, Trash2 } from 'lucide-react-native';
import { View } from 'react-native';
import { call } from '~/lib/api.ts';
import { useMe, useSession } from '~/lib/session.tsx';
import { Avatar } from '~/ui/avatar.tsx';
import { Button } from '~/ui/button.tsx';
import { Card } from '~/ui/card.tsx';
import { Text } from '~/ui/text.tsx';
import { toast } from '~/ui/toast.tsx';
import { FormError } from './parts.tsx';
import { useAction } from './use-action.ts';

const SIZE = 256;

/** A picture from the phone, square and 256 px, as base64 WebP. Null if nothing was picked. */
async function pickSquare() {
	const picked = await ImagePicker.launchImageLibraryAsync({
		mediaTypes: ['images'],
		allowsEditing: true,
		aspect: [1, 1],
		quality: 1
	});
	if (picked.canceled) return null;
	const { uri, width, height } = picked.assets[0];
	try {
		// The picker's crop can be skipped, so crop to the middle here too.
		const side = Math.min(width, height);
		const image = await ImageManipulator.manipulate(uri)
			.crop({
				originX: Math.floor((width - side) / 2),
				originY: Math.floor((height - side) / 2),
				width: side,
				height: side
			})
			.resize({ width: SIZE, height: SIZE })
			.renderAsync();
		const out = await image.saveAsync({ format: SaveFormat.WEBP, compress: 0.85, base64: true });
		return out.base64!;
	} catch {
		throw new Error('unreadable');
	}
}

export function Profile() {
	const me = useMe();
	const { reloadMe } = useSession();
	const { run, busy, formError } = useAction();

	const upload = () =>
		run(async () => {
			const data = await pickSquare().catch(() => {
				toast("Couldn't read that image", { tone: 'error' });
				return null;
			});
			if (!data) return;
			await call('uploadAvatar', { data });
			await reloadMe();
			toast('Profile picture updated');
		}, 'upload');

	const remove = () =>
		run(async () => {
			await call('removeAvatar');
			await reloadMe();
			toast('Profile picture removed');
		}, 'remove');

	return (
		<Card>
			<View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
				<Avatar name={me.name} image={me.image} size={72} />
				<View style={{ flex: 1, gap: 2 }}>
					<Text size="heading" numberOfLines={2}>
						{me.name}
					</Text>
					{me.username && (
						<Text size="small" numberOfLines={1}>
							@{me.username}
						</Text>
					)}
					<Text size="small" tone="mutedText" numberOfLines={2}>
						{me.email}
					</Text>
				</View>
			</View>
			<Text size="small" tone="mutedText">
				Friends see your picture next to your name
			</Text>
			<View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
				<Button
					small
					variant="secondary"
					icon={ImageUp}
					title="Upload picture"
					loading={busy === 'upload'}
					disabled={busy !== null}
					onPress={() => void upload()}
				/>
				{me.image && (
					<Button
						small
						variant="ghost"
						icon={Trash2}
						title="Remove"
						accessibilityLabel="Remove profile picture"
						loading={busy === 'remove'}
						disabled={busy !== null}
						onPress={() => void remove()}
					/>
				)}
			</View>
			<FormError message={formError} />
		</Card>
	);
}
