import {
	AppleAuthenticationButton,
	AppleAuthenticationButtonStyle,
	AppleAuthenticationButtonType
} from 'expo-apple-authentication';
import { Platform, View } from 'react-native';
import { call } from '~/lib/api.ts';
import { askApple } from '~/lib/apple.ts';
import { GOOGLE_CLIENT_ID, GOOGLE_IOS_CLIENT_ID, SIDELOAD } from '~/lib/config.ts';
import { googleIdTokenIos } from '~/lib/google-ios.ts';
import { useSession } from '~/lib/session.tsx';
import { googleIdToken } from '~/modules/burble-native/index.ts';
import { Button } from '~/ui/button.tsx';
import { Text } from '~/ui/text.tsx';
import { useTheme } from '~/ui/theme.tsx';
import type { useAction } from './use-action.ts';

const ios = Platform.OS === 'ios';
const apple = ios && !SIDELOAD;
const google = !!(ios ? GOOGLE_IOS_CLIENT_ID : GOOGLE_CLIENT_ID);

async function askGoogle() {
	try {
		return ios ? await googleIdTokenIos() : await googleIdToken(GOOGLE_CLIENT_ID);
	} catch {
		// What the system throws isn't worded for people.
		throw new Error("Google sign-in didn't work");
	}
}

/** "Continue with Google" and, on iPhone, Sign in with Apple. Both also create an account. */
export function Providers({ action }: { action: ReturnType<typeof useAction> }) {
	const { c, dark } = useTheme();
	const { enter } = useSession();
	const { run, busy } = action;
	if (!google && !apple) return null;

	// A fresh token on every try: the server takes each one once.
	const withGoogle = () =>
		run(async () => {
			const idToken = await askGoogle();
			if (!idToken) return;
			await enter((await call('signInWithGoogle', { idToken })).token);
		}, 'google');

	const withApple = () =>
		run(async () => {
			const answer = await askApple();
			if (answer) await enter((await call('signInWithApple', answer)).token);
		}, 'apple');

	return (
		<View style={{ gap: 12 }}>
			<View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
				<View style={{ flex: 1, height: 1, backgroundColor: c.border }} />
				<Text size="small" tone="mutedText">
					or
				</Text>
				<View style={{ flex: 1, height: 1, backgroundColor: c.border }} />
			</View>
			{apple && (
				<AppleAuthenticationButton
					buttonType={AppleAuthenticationButtonType.CONTINUE}
					buttonStyle={
						dark ? AppleAuthenticationButtonStyle.WHITE : AppleAuthenticationButtonStyle.BLACK
					}
					cornerRadius={24}
					onPress={() => void withApple()}
					style={{ height: 48, opacity: busy !== null ? 0.5 : 1 }}
				/>
			)}
			{google && (
				<Button
					variant="secondary"
					title="Continue with Google"
					loading={busy === 'google'}
					disabled={busy !== null}
					onPress={() => void withGoogle()}
				/>
			)}
		</View>
	);
}
