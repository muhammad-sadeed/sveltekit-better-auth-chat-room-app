import * as WebBrowser from 'expo-web-browser';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { SERVER } from '~/lib/config.ts';
import { Card } from '~/ui/card.tsx';
import { Logo } from '~/ui/logo.tsx';
import { Screen } from '~/ui/screen.tsx';
import { Text } from '~/ui/text.tsx';
import { radius, useTheme } from '~/ui/theme.tsx';
import { toast } from '~/ui/toast.tsx';

/** A page of the website, in a browser tab over the app. */
export const openPage = (path: '/privacy' | '/terms') =>
	void WebBrowser.openBrowserAsync(SERVER + path).catch(() =>
		toast("Couldn't open the page", { tone: 'error' })
	);

export function FormError({ message }: { message: string | null }) {
	if (!message) return null;
	return (
		<Text
			size="small"
			tone="destructive"
			accessibilityRole="alert"
			accessibilityLiveRegion="polite"
			style={{ textAlign: 'center' }}
		>
			{message}
		</Text>
	);
}

export function TextLink({ title, onPress }: { title: string; onPress: () => void }) {
	return (
		<Pressable
			accessibilityRole="link"
			accessibilityLabel={title}
			onPress={onPress}
			hitSlop={8}
			style={({ pressed }) => ({ alignSelf: 'center', padding: 4, opacity: pressed ? 0.6 : 1 })}
		>
			<Text size="small" tone="mutedText" style={{ textDecorationLine: 'underline' }}>
				{title}
			</Text>
		</Pressable>
	);
}

/** One of a few, side by side. `name` completes what screen readers say: "Login tab". */
export function Segmented<T extends string>({
	options,
	value,
	onChange,
	name
}: {
	options: [T, string][];
	value: T;
	onChange: (v: T) => void;
	name: string;
}) {
	const { c } = useTheme();
	return (
		<View
			accessibilityRole="tablist"
			style={{ flexDirection: 'row', padding: 4, borderRadius: 24, backgroundColor: c.muted }}
		>
			{options.map(([key, title]) => (
				<Pressable
					key={key}
					accessibilityRole="tab"
					accessibilityLabel={`${title} ${name}`}
					accessibilityState={{ selected: key === value }}
					onPress={() => onChange(key)}
					style={{
						flex: 1,
						alignItems: 'center',
						justifyContent: 'center',
						minHeight: 40,
						paddingHorizontal: 4,
						borderRadius: radius.full,
						backgroundColor: key === value ? c.background : 'transparent'
					}}
				>
					<Text size="label" tone={key === value ? 'foreground' : 'mutedText'} numberOfLines={1}>
						{title}
					</Text>
				</Pressable>
			))}
		</View>
	);
}

/** The signed-out pages (and picking a username): the logo over one card, on the bubbles. */
export function AuthScreen({
	title,
	description,
	children,
	below
}: {
	title: string;
	description: string;
	children: ReactNode;
	below?: ReactNode;
}) {
	return (
		<Screen centered>
			<View style={{ width: '100%', maxWidth: 420, alignSelf: 'center', gap: 20 }}>
				<View style={{ alignSelf: 'center' }}>
					<Logo size={36} word />
				</View>
				<Card>
					<View style={{ gap: 4 }}>
						<Text size="title" accessibilityRole="header">
							{title}
						</Text>
						<Text tone="mutedText">{description}</Text>
					</View>
					{children}
				</Card>
				{below}
			</View>
		</Screen>
	);
}
