import type { LucideIcon } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import type { CallView } from '~/lib/call.ts';
import { Text } from '../text.tsx';
import { useTheme } from '../theme.tsx';

/** What's going on, in the website's words. `time`: "1:05" while connected. */
export function callStatus(
	{ status, reason }: Pick<CallView, 'status' | 'reason'>,
	time?: string | 0 | null
) {
	return {
		idle: '',
		ringing: 'Ringing…',
		connecting: 'Connecting…',
		connected: time || 'Connected',
		reconnecting: 'Reconnecting…',
		declined: 'Declined',
		noanswer: 'No answer',
		ended: reason ?? 'Call ended',
		failed: reason ?? "Couldn't connect"
	}[status];
}

/** A large round call button. `caption` shows its word under it. */
export function RoundButton({
	icon: Icon,
	label,
	caption,
	tone = 'plain',
	size = 64,
	selected,
	disabled,
	speaking,
	onPress
}: {
	icon: LucideIcon;
	/** What screen readers say. */
	label: string;
	caption?: string;
	tone?: 'plain' | 'accept' | 'end';
	size?: number;
	selected?: boolean;
	disabled?: boolean;
	speaking?: boolean;
	onPress: () => void;
}) {
	const { c } = useTheme();
	const bg = { plain: selected ? c.primary : c.muted, accept: c.mention, end: c.destructive }[tone];
	const fg = tone === 'plain' && !selected ? c.foreground : c.onPrimary;
	return (
		// The caption too: people tap it.
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			accessibilityState={{ selected, disabled }}
			disabled={disabled}
			hitSlop={4}
			onPress={onPress}
			style={({ pressed }) => ({
				alignItems: 'center',
				gap: 8,
				opacity: disabled ? 0.4 : pressed ? 0.75 : 1
			})}
		>
			<View
				style={{
					width: size,
					height: size,
					borderRadius: size / 2,
					alignItems: 'center',
					justifyContent: 'center',
					backgroundColor: bg,
					borderWidth: 2,
					borderColor: speaking ? c.online : bg
				}}
			>
				<Icon size={size * 0.4} color={fg} strokeWidth={2} />
			</View>
			{caption && (
				<Text size="small" tone="mutedText" importantForAccessibility="no">
					{caption}
				</Text>
			)}
		</Pressable>
	);
}
