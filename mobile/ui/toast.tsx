import { useEffect, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Pressable } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { View } from 'react-native';
import { Text } from './text.tsx';
import { radius, useTheme } from './theme.tsx';

type Toast = {
	id: number;
	message: string;
	description?: string;
	action?: { label: string; onPress: () => void };
	tone?: 'default' | 'error';
};
let current: Toast | null = null;
let count = 0;
const listeners = new Set<() => void>();
function show(t: Toast | null) {
	current = t;
	listeners.forEach((fn) => fn());
}

/** One at a time, a newer one takes its place. Can be called from anywhere. */
export function toast(message: string, options: Omit<Toast, 'id' | 'message'> = {}) {
	show({ id: ++count, message, ...options });
	AccessibilityInfo.announceForAccessibility(
		[message, options.description].filter(Boolean).join('. ')
	);
}

/** Once, in the root layout. At the top: the composer and tab bar are at the bottom. */
export function Toaster() {
	const { c } = useTheme();
	const { top } = useSafeAreaInsets();
	const t = useSyncExternalStore(
		(fn) => (listeners.add(fn), () => void listeners.delete(fn)),
		() => current
	);
	useEffect(() => {
		if (!t) return;
		const timer = setTimeout(() => show(null), t.action ? 6000 : 4000);
		return () => clearTimeout(timer);
	}, [t]);
	if (!t) return null;
	return (
		<View
			pointerEvents="box-none"
			style={{ position: 'absolute', top: top + 8, left: 16, right: 16, alignItems: 'center' }}
		>
			<Animated.View key={t.id} entering={FadeInUp.duration(180)} exiting={FadeOutUp.duration(140)}>
				{/* Not one element to a screen reader, or it couldn't reach the button inside. */}
				<Pressable
					accessible={false}
					onPress={() => show(null)}
					style={{
						flexDirection: 'row',
						alignItems: 'center',
						gap: 12,
						maxWidth: 480,
						paddingHorizontal: 16,
						paddingVertical: 12,
						borderRadius: radius.lg,
						borderWidth: 1,
						borderColor: c.border,
						backgroundColor: c.card,
						elevation: 6,
						shadowOpacity: 0.12,
						shadowRadius: 12,
						shadowOffset: { width: 0, height: 4 }
					}}
				>
					<View style={{ flexShrink: 1 }}>
						<Text size="label" tone={t.tone === 'error' ? 'destructive' : 'foreground'}>
							{t.message}
						</Text>
						{t.description && (
							<Text size="small" tone="mutedText" numberOfLines={2}>
								{t.description}
							</Text>
						)}
					</View>
					{t.action && (
						<Pressable
							accessibilityRole="button"
							hitSlop={12}
							onPress={() => {
								show(null);
								t.action?.onPress();
							}}
						>
							<Text size="label" style={{ textDecorationLine: 'underline' }}>
								{t.action.label}
							</Text>
						</Pressable>
					)}
				</Pressable>
			</Animated.View>
		</View>
	);
}
