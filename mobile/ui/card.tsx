import type { LucideIcon } from 'lucide-react-native';
import { ChevronRight } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, View, type ViewStyle } from 'react-native';
import { Button } from './button.tsx';
import { Text } from './text.tsx';
import { radius, useTheme } from './theme.tsx';

/** `flush`: rows go edge to edge. */
export function Card({
	title,
	description,
	flush,
	children,
	style
}: {
	title?: string;
	description?: string;
	flush?: boolean;
	children?: ReactNode;
	style?: ViewStyle;
}) {
	const { c } = useTheme();
	return (
		<View
			style={[
				{
					overflow: 'hidden',
					borderRadius: radius.xl,
					borderWidth: 1,
					borderColor: c.border,
					backgroundColor: c.card
				},
				style
			]}
		>
			{(title || description) && (
				<View style={{ gap: 2, padding: 16, paddingBottom: flush ? 8 : 0 }}>
					{title && (
						<Text size="heading" accessibilityRole="header">
							{title}
						</Text>
					)}
					{description && (
						<Text size="small" tone="mutedText">
							{description}
						</Text>
					)}
				</View>
			)}
			{children && <View style={flush ? undefined : { gap: 12, padding: 16 }}>{children}</View>}
		</View>
	);
}

/** One line of a list. With `onPress` it's a button; `right` replaces the arrow. */
export function Row({
	title,
	subtitle,
	icon: Icon,
	left,
	right,
	onPress,
	onLongPress,
	destructive,
	label
}: {
	title: ReactNode;
	subtitle?: ReactNode;
	icon?: LucideIcon;
	left?: ReactNode;
	right?: ReactNode;
	onPress?: () => void;
	onLongPress?: () => void;
	destructive?: boolean;
	label?: string;
}) {
	const { c } = useTheme();
	const tone = destructive ? 'destructive' : 'foreground';
	const text = (v: ReactNode, main: boolean) =>
		typeof v === 'string' ? (
			<Text size={main ? 'label' : 'small'} tone={main ? tone : 'mutedText'} numberOfLines={1}>
				{v}
			</Text>
		) : (
			v
		);
	return (
		<Pressable
			disabled={!onPress && !onLongPress}
			accessible={!!onPress}
			accessibilityRole={onPress ? 'button' : undefined}
			accessibilityLabel={label}
			onPress={onPress}
			onLongPress={onLongPress}
			android_ripple={{ color: c.press }}
			style={{
				flexDirection: 'row',
				alignItems: 'center',
				gap: 12,
				minHeight: 56,
				paddingHorizontal: 16,
				paddingVertical: 8
			}}
		>
			{left ?? (Icon && <Icon size={20} color={c[tone]} strokeWidth={2} />)}
			<View style={{ flex: 1, gap: 1 }}>
				{text(title, true)}
				{subtitle ? text(subtitle, false) : null}
			</View>
			{right !== undefined
				? right
				: onPress && !destructive && <ChevronRight size={18} color={c.mutedText} />}
		</Pressable>
	);
}

export function Badge({ children, muted }: { children: ReactNode; muted?: boolean }) {
	const { c } = useTheme();
	return (
		<View
			style={{
				minWidth: 22,
				height: 22,
				paddingHorizontal: 7,
				alignItems: 'center',
				justifyContent: 'center',
				borderRadius: 11,
				backgroundColor: muted ? c.muted : c.primary
			}}
		>
			<Text
				allowFontScaling={false}
				size="small"
				tone={muted ? 'mutedText' : 'onPrimary'}
				style={{ fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] }}
			>
				{children}
			</Text>
		</View>
	);
}

/** Nothing here (yet), loading, or an error with a way to try again. */
export function Empty({
	icon: Icon,
	title,
	description,
	action,
	loading
}: {
	icon?: LucideIcon;
	title?: string;
	description?: string;
	action?: { label: string; onPress: () => void };
	loading?: boolean;
}) {
	const { c } = useTheme();
	return (
		<View style={{ alignItems: 'center', gap: 8, padding: 24 }}>
			{loading ? (
				<ActivityIndicator color={c.mutedText} accessibilityLabel="Loading" />
			) : (
				Icon && <Icon size={24} color={c.mutedText} strokeWidth={1.75} />
			)}
			{title && <Text size="label">{title}</Text>}
			{description && (
				<Text size="small" tone="mutedText" style={{ textAlign: 'center' }}>
					{description}
				</Text>
			)}
			{action && (
				<View style={{ marginTop: 8 }}>
					<Button small variant="secondary" title={action.label} onPress={action.onPress} />
				</View>
			)}
		</View>
	);
}
