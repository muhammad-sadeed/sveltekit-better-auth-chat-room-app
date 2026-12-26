import type { ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './text.tsx';
import { radius, useTheme } from './theme.tsx';

/** Slides up from the bottom: menus (`Row`s), confirmations, short forms. */
export function Sheet({
	open,
	onClose,
	title,
	description,
	children
}: {
	open: boolean;
	onClose: () => void;
	title?: string;
	description?: string;
	children: ReactNode;
}) {
	const { c } = useTheme();
	const insets = useSafeAreaInsets();
	const { top } = insets;
	// On an iPhone's tab pages the inset includes the tab bar, which a sheet covers.
	const bottom =
		(Platform.OS === 'ios' ? initialWindowMetrics?.insets.bottom : null) ?? insets.bottom;
	return (
		<Modal
			visible={open}
			transparent
			animationType="fade"
			statusBarTranslucent
			navigationBarTranslucent
			onRequestClose={onClose}
		>
			<KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end' }}>
				<Pressable
					accessibilityLabel="Close"
					accessibilityRole="button"
					onPress={onClose}
					style={{ position: 'absolute', inset: 0, backgroundColor: c.scrim }}
				/>
				<View
					accessibilityViewIsModal
					style={{
						flexShrink: 1,
						marginTop: top + 40,
						borderTopLeftRadius: radius.xl,
						borderTopRightRadius: radius.xl,
						backgroundColor: c.card
					}}
				>
					<View
						style={{
							alignSelf: 'center',
							width: 36,
							height: 4,
							marginTop: 8,
							borderRadius: 2,
							backgroundColor: c.input
						}}
					/>
					<ScrollView
						keyboardShouldPersistTaps="handled"
						contentContainerStyle={{ paddingTop: 8, paddingBottom: bottom + 12 }}
					>
						{(title || description) && (
							<View style={{ gap: 4, paddingHorizontal: 16, paddingBottom: 8 }}>
								{title && (
									<Text size="heading" accessibilityRole="header">
										{title}
									</Text>
								)}
								{description && <Text tone="mutedText">{description}</Text>}
							</View>
						)}
						{children}
					</ScrollView>
				</View>
			</KeyboardAvoidingView>
		</Modal>
	);
}
