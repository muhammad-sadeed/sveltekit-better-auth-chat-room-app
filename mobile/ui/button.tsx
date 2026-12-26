import type { LucideIcon } from 'lucide-react-native';
import { ActivityIndicator, Pressable, View, type PressableProps } from 'react-native';
import { Text } from './text.tsx';
import { radius, useTheme } from './theme.tsx';

type Variant = 'primary' | 'secondary' | 'ghost' | 'destructive';
type Props = Omit<PressableProps, 'children' | 'style'> & {
	icon?: LucideIcon;
	variant?: Variant;
	loading?: boolean;
};

function useColors(variant: Variant) {
	const { c } = useTheme();
	return {
		primary: { bg: c.primary, fg: c.onPrimary, line: c.primary },
		secondary: { bg: c.card, fg: c.foreground, line: c.border },
		ghost: { bg: 'transparent', fg: c.foreground, line: 'transparent' },
		destructive: { bg: 'transparent', fg: c.destructive, line: c.border }
	}[variant];
}

/** Full width unless its parent is a row. */
export function Button({
	title,
	icon: Icon,
	variant = 'primary',
	small,
	loading,
	disabled,
	...rest
}: Props & { title: string; small?: boolean }) {
	const { bg, fg, line } = useColors(variant);
	const off = disabled || loading;
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityState={{ disabled: !!off, busy: !!loading }}
			disabled={off}
			hitSlop={small ? 6 : 0}
			style={({ pressed }) => ({
				flexDirection: 'row',
				alignItems: 'center',
				justifyContent: 'center',
				gap: 8,
				minHeight: small ? 36 : 48,
				paddingHorizontal: small ? 14 : 20,
				borderRadius: radius.full,
				borderWidth: 1,
				borderColor: line,
				backgroundColor: bg,
				opacity: disabled ? 0.5 : pressed ? 0.75 : 1
			})}
			{...rest}
		>
			{/* The spinner takes the icon's place, so the button keeps its width. */}
			{loading ? (
				<ActivityIndicator size={small ? 16 : 18} color={fg} />
			) : (
				Icon && <Icon size={small ? 16 : 18} color={fg} strokeWidth={2} />
			)}
			<Text size="label" numberOfLines={1} style={{ color: fg }}>
				{title}
			</Text>
		</Pressable>
	);
}

/** Icon only, 44 px to touch. `label` is what screen readers say. */
export function IconButton({
	icon: Icon,
	label,
	variant = 'ghost',
	loading,
	disabled,
	size = 44,
	badge,
	...rest
}: Props & { icon: LucideIcon; label: string; size?: number; badge?: boolean }) {
	const { c } = useTheme();
	const { bg, fg, line } = useColors(variant);
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
			disabled={disabled || loading}
			hitSlop={(44 - size) / 2}
			style={({ pressed }) => ({
				width: size,
				height: size,
				alignItems: 'center',
				justifyContent: 'center',
				borderRadius: radius.full,
				borderWidth: variant === 'secondary' ? 1 : 0,
				borderColor: line,
				backgroundColor: pressed && variant === 'ghost' ? c.press : bg,
				opacity: disabled ? 0.4 : pressed && variant !== 'ghost' ? 0.75 : 1
			})}
			{...rest}
		>
			{loading ? (
				<ActivityIndicator size={18} color={fg} />
			) : (
				<Icon size={20} color={fg} strokeWidth={2} />
			)}
			{badge && (
				<View
					style={{
						position: 'absolute',
						top: 10,
						right: 10,
						width: 8,
						height: 8,
						borderRadius: 4,
						backgroundColor: c.destructive
					}}
				/>
			)}
		</Pressable>
	);
}
