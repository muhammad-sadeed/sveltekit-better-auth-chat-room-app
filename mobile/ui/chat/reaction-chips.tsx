import { Pressable, View } from 'react-native';
import { REACTIONS, type Reaction, type Reactions } from '#src/chat/protocol.ts';
import { Text } from '../text.tsx';
import { radius, useTheme } from '../theme.tsx';

/** The chips under a message. A tap adds or takes back mine. */
export function ReactionChips({
	reactions,
	name,
	onReact
}: {
	reactions: Reactions;
	/** Who an id stands for ('' is me). */
	name: (id: string) => string;
	onReact: (emoji: Reaction, on: boolean) => void;
}) {
	const { c } = useTheme();
	return (
		<View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, maxWidth: '100%' }}>
			{REACTIONS.map((emoji) => {
				const ids = reactions[emoji];
				if (!ids?.length) return null;
				const mine = ids.includes('');
				const who = ids.map((id) => (id ? name(id) : 'You')).join(', ');
				return (
					<Pressable
						key={emoji}
						accessibilityRole="button"
						accessibilityState={{ selected: mine }}
						accessibilityLabel={`${emoji} reaction, ${ids.length}: ${who}`}
						hitSlop={8}
						onPress={() => onReact(emoji, !mine)}
						style={{
							flexDirection: 'row',
							alignItems: 'center',
							gap: 4,
							minHeight: 28,
							paddingHorizontal: 10,
							borderRadius: radius.full,
							borderWidth: 1,
							borderColor: mine ? c.ring : c.border,
							backgroundColor: mine ? c.muted : c.card
						}}
					>
						<Text size="small">{emoji}</Text>
						<Text size="small" style={{ fontVariant: ['tabular-nums'] }}>
							{ids.length}
						</Text>
					</Pressable>
				);
			})}
		</View>
	);
}
