import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../text.tsx';
import { radius, useTheme } from '../theme.tsx';

/** One message's line: side, sender and time above the first of a group, everything under the bubble. */
export function MessageRow({
	mine,
	first,
	author,
	time,
	flashed,
	children
}: {
	mine: boolean;
	/** Starts a group: shows `author` (theirs) and `time`, with space above. */
	first: boolean;
	author?: string;
	time?: string;
	/** Just jumped to. */
	flashed?: boolean;
	children: ReactNode;
}) {
	const { c } = useTheme();
	return (
		<View
			style={{
				alignItems: mine ? 'flex-end' : 'flex-start',
				gap: 4,
				paddingHorizontal: 12,
				paddingTop: first ? 12 : 2,
				paddingBottom: 2,
				backgroundColor: flashed ? c.press : 'transparent'
			}}
		>
			{first && (author || time) && (
				<View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 4, maxWidth: '100%' }}>
					{!mine && author && (
						<Text size="small" numberOfLines={1} style={{ flexShrink: 1 }}>
							{author}
						</Text>
					)}
					{time && (
						<Text size="small" tone="mutedText">
							{time}
						</Text>
					)}
				</View>
			)}
			{children}
		</View>
	);
}

export type BubbleAction = { label: string; run: () => void };

/**
 * The bubble itself. Press and hold calls `onMenu`; screen readers get it and `actions` as
 * actions. `dashed`: a note instead of a message ("Message deleted").
 */
export function Bubble({
	mine,
	mention,
	dashed,
	bare,
	label,
	onPress,
	onMenu,
	actions,
	children
}: {
	mine: boolean;
	/** Mentions me or answers me. */
	mention?: boolean;
	dashed?: boolean;
	/** No padding or fill: a photo. */
	bare?: boolean;
	/** What screen readers say: who, what and when. */
	label: string;
	onPress?: () => void;
	onMenu?: () => void;
	actions?: BubbleAction[];
	children: ReactNode;
}) {
	const { c } = useTheme();
	const all = [...(onMenu ? [{ label: 'Message options', run: onMenu }] : []), ...(actions ?? [])];
	return (
		<Pressable
			accessible
			accessibilityLabel={label}
			accessibilityRole={onPress ? 'button' : undefined}
			accessibilityActions={all.map((a) => ({ name: a.label, label: a.label }))}
			onAccessibilityAction={(e) => all.find((a) => a.label === e.nativeEvent.actionName)?.run()}
			onPress={onPress}
			onLongPress={onMenu}
			delayLongPress={350}
			style={({ pressed }) => ({
				maxWidth: '82%',
				overflow: 'hidden',
				paddingHorizontal: bare ? 0 : 14,
				paddingVertical: bare ? 0 : 8,
				borderRadius: radius.bubble,
				...(mine ? { borderBottomRightRadius: 6 } : { borderBottomLeftRadius: 6 }),
				borderWidth: mention ? 1.5 : dashed ? 1 : 0,
				borderStyle: dashed ? 'dashed' : 'solid',
				borderColor: mention ? c.mention : c.input,
				backgroundColor: dashed ? 'transparent' : mine && !bare ? c.primary : c.muted,
				opacity: pressed && (onPress || onMenu) ? 0.8 : 1
			})}
		>
			{children}
		</Pressable>
	);
}
