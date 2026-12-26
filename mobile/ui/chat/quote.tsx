import { Pressable, View } from 'react-native';
import { Text } from '../text.tsx';
import { radius, useTheme } from '../theme.tsx';

/**
 * What a reply answers, above its bubble. Always from my own copy of that message; without
 * `author` it isn't to be had.
 */
export function Quote({
	author,
	text,
	photo,
	relayed,
	onPress
}: {
	author?: string;
	text?: string;
	photo?: boolean;
	/** Rooms: from history another peer passed on. */
	relayed?: boolean;
	onPress?: () => void;
}) {
	const { c } = useTheme();
	const box = {
		maxWidth: '80%' as const,
		paddingHorizontal: 10,
		paddingVertical: 4,
		borderRadius: radius.sm,
		backgroundColor: c.muted
	};
	if (!author)
		return (
			<View style={box}>
				<Text size="small" tone="mutedText">
					Message not available
				</Text>
			</View>
		);
	const snippet = photo ? 'Photo' : (text ?? '').slice(0, 200);
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={`In reply to ${author}: ${snippet.slice(0, 60)}`}
			onPress={onPress}
			hitSlop={4}
			style={{ ...box, borderLeftWidth: 2, borderLeftColor: c.mutedText }}
		>
			<Text size="small" numberOfLines={1}>
				{author}
				{relayed && (
					<Text size="small" tone="mutedText">
						{' '}
						· earlier
					</Text>
				)}
			</Text>
			<Text size="small" tone="mutedText" numberOfLines={1}>
				{snippet}
			</Text>
		</Pressable>
	);
}
