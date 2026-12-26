import {
	Figtree_400Regular,
	Figtree_500Medium,
	Figtree_600SemiBold,
	useFonts
} from '@expo-google-fonts/figtree';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { Download, WifiOff } from 'lucide-react-native';
import { useEffect } from 'react';
import { Linking } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { useKeptLink } from '~/lib/link.ts';
import { useHeartbeat, useNotices } from '~/lib/notify.ts';
import { useKeepPush } from '~/lib/push.ts';
import { SessionProvider, useSession } from '~/lib/session.tsx';
import { useUpdate } from '~/lib/update.ts';
import { CallLayer } from '~/ui/call/layer.tsx';
import { Empty } from '~/ui/card.tsx';
import { Screen } from '~/ui/screen.tsx';
import { ThemeProvider, useTheme } from '~/ui/theme.tsx';
import { Toaster } from '~/ui/toast.tsx';

void SplashScreen.preventAutoHideAsync();

function Pages() {
	const { c, dark } = useTheme();
	const { state, me, reloadMe } = useSession();
	const ready = state === 'in' && !!me?.username;
	const { needed, newer } = useUpdate();
	useKeepPush(ready ? me.id : null);
	useKeptLink(ready);
	useNotices(ready);
	useHeartbeat(ready);
	useEffect(() => {
		if (state !== 'loading') void SplashScreen.hideAsync();
	}, [state]);
	if (state === 'loading') return null;
	if (needed)
		return (
			<Screen centered>
				<Empty
					icon={Download}
					title="Update Burble"
					description="This version is too old to work any more."
					action={
						newer
							? {
									label: 'Download',
									onPress: () => void Linking.openURL(newer.url).catch(() => {})
								}
							: undefined
					}
				/>
			</Screen>
		);
	if (state === 'offline')
		return (
			<Screen centered>
				<Empty
					icon={WifiOff}
					title="Can't reach Burble"
					description="Check your connection."
					action={{ label: 'Try again', onPress: () => void reloadMe() }}
				/>
			</Screen>
		);
	return (
		<>
			<StatusBar style={dark ? 'light' : 'dark'} />
			<Stack
				screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.background } }}
			>
				<Stack.Protected guard={state === 'out'}>
					<Stack.Screen name="(auth)" />
				</Stack.Protected>
				<Stack.Protected guard={state === 'in' && !me?.username}>
					<Stack.Screen name="welcome" />
				</Stack.Protected>
				<Stack.Protected guard={ready}>
					<Stack.Screen name="(tabs)" />
					<Stack.Screen name="dm/[username]" />
					<Stack.Screen name="room/[code]" />
					<Stack.Screen name="settings" />
					<Stack.Screen name="call/index" options={{ animation: 'slide_from_bottom' }} />
				</Stack.Protected>
			</Stack>
		</>
	);
}

export default function Layout() {
	const [loaded, failed] = useFonts({ Figtree_400Regular, Figtree_500Medium, Figtree_600SemiBold });
	if (!loaded && !failed) return null;
	return (
		<GestureHandlerRootView style={{ flex: 1 }}>
			{/* Known at once: a ring can start the app without a window (iPhone). */}
			<SafeAreaProvider initialMetrics={initialWindowMetrics}>
				<KeyboardProvider>
					<ThemeProvider>
						<SessionProvider>
							<Pages />
							<CallLayer />
							<Toaster />
						</SessionProvider>
					</ThemeProvider>
				</KeyboardProvider>
			</SafeAreaProvider>
		</GestureHandlerRootView>
	);
}
