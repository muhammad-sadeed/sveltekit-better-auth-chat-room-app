import { router } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { RefreshControl, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Backdrop } from './backdrop.tsx';
import { IconButton } from './button.tsx';
import { Text } from './text.tsx';
import { useTheme } from './theme.tsx';

/** Back button (or `left`), title, actions. Takes the status bar's space. */
export function Header({
	title,
	left,
	right,
	back = true
}: {
	title?: ReactNode;
	left?: ReactNode;
	right?: ReactNode;
	back?: boolean;
}) {
	const { c } = useTheme();
	const { top } = useSafeAreaInsets();
	return (
		<View
			style={{
				flexDirection: 'row',
				alignItems: 'center',
				gap: 4,
				minHeight: 56 + top,
				paddingTop: top,
				paddingLeft: back || left ? 4 : 20,
				paddingRight: 8,
				backgroundColor: c.background,
				borderBottomWidth: 1,
				borderBottomColor: c.border
			}}
		>
			{left ??
				(back && (
					<IconButton
						icon={ChevronLeft}
						label="Back"
						// Opened from a notification or link: there's nothing to go back to.
						onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
					/>
				))}
			<View style={{ flex: 1 }}>
				{typeof title === 'string' ? (
					<Text size="heading" numberOfLines={1} accessibilityRole="header">
						{title}
					</Text>
				) : (
					title
				)}
			</View>
			{right}
		</View>
	);
}

/** A page: backdrop, header, and content that scrolls and stays clear of the keyboard. */
export function Screen({
	header,
	children,
	scroll = true,
	centered,
	onRefresh,
	refreshing = false
}: {
	header?: ReactNode;
	children: ReactNode;
	scroll?: boolean;
	centered?: boolean;
	onRefresh?: () => void;
	refreshing?: boolean;
}) {
	const { c } = useTheme();
	const { top, bottom } = useSafeAreaInsets();
	return (
		<View style={{ flex: 1, backgroundColor: c.background }}>
			<Backdrop />
			{header}
			{scroll ? (
				<KeyboardAwareScrollView
					bottomOffset={24}
					keyboardShouldPersistTaps="handled"
					contentContainerStyle={{
						flexGrow: 1,
						gap: 16,
						padding: 20,
						paddingTop: header ? 20 : top + 20,
						paddingBottom: bottom + 24,
						...(centered && { justifyContent: 'center' })
					}}
					refreshControl={
						onRefresh && (
							<RefreshControl
								refreshing={refreshing}
								onRefresh={onRefresh}
								tintColor={c.mutedText}
								colors={[c.foreground]}
								progressBackgroundColor={c.card}
							/>
						)
					}
				>
					{children}
				</KeyboardAwareScrollView>
			) : (
				children
			)}
		</View>
	);
}
