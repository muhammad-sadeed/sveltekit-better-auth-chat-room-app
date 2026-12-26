import * as Clipboard from 'expo-clipboard';
import { BellRing, Copy, Download, Send } from 'lucide-react-native';
import { Linking } from 'react-native';
import { call, errorText } from '~/lib/api.ts';
import { reload, useQuery } from '~/lib/query.ts';
import { QueryState } from '~/ui/account/query-state.tsx';
import { useAction } from '~/ui/account/use-action.ts';
import { Button } from '~/ui/button.tsx';
import { Card, Row } from '~/ui/card.tsx';
import { Header, Screen } from '~/ui/screen.tsx';
import { Text } from '~/ui/text.tsx';
import { toast } from '~/ui/toast.tsx';

const APP_STORE = 'https://apps.apple.com/app/id1625396347';

/** For the sideloaded iPhone app, which Apple sends nothing to: the ntfy app shows the news instead. */
export default function Ntfy() {
	const { data: topic, error, refresh } = useQuery('ntfy', {});
	const { run, busy } = useAction();

	const act = (action: 'on' | 'off' | 'test') =>
		run(async () => {
			try {
				await call('ntfy', { action });
				if (action === 'test') toast('Sent. It should arrive in a few seconds');
				else await reload('ntfy', {});
			} catch (e) {
				toast(errorText(e), { tone: 'error' });
			}
		}, action);

	const button = (action: 'on' | 'off' | 'test') => ({
		loading: busy === action,
		disabled: busy !== null,
		onPress: () => void act(action)
	});

	return (
		<Screen header={<Header title="Notifications" />}>
			{topic === undefined ? (
				<QueryState error={error} retry={refresh} />
			) : topic === null ? (
				<>
					<Text tone="mutedText">
						Apple doesn't let this version of the app get notifications. The free ntfy app can show
						them instead, and tapping one opens Burble.
					</Text>
					<Text tone="mutedText">
						ntfy only learns that you got a message, a call or a friend request, and when. Never who
						it's from or what it says.
					</Text>
					<Button icon={BellRing} title="Turn on" {...button('on')} />
				</>
			) : (
				<>
					<Card title="1. Get the ntfy app" flush>
						<Row
							icon={Download}
							title="Open in the App Store"
							onPress={() =>
								void Linking.openURL(APP_STORE).catch(() =>
									toast("Couldn't open the App Store", { tone: 'error' })
								)
							}
						/>
					</Card>
					<Card title="2. Add your address there">
						<Text tone="mutedText">
							Open ntfy, allow notifications, tap + and paste this as the topic. Keep it to
							yourself: anyone who has it can see when you get something.
						</Text>
						<Text selectable>{topic}</Text>
						<Button
							variant="secondary"
							icon={Copy}
							title="Copy address"
							onPress={() =>
								void Clipboard.setStringAsync(topic).then(
									() => toast('Address copied'),
									() => toast("Couldn't copy it", { tone: 'error' })
								)
							}
						/>
					</Card>
					<Card title="3. Try it">
						<Button icon={Send} title="Send a test" {...button('test')} />
					</Card>
					<Button variant="secondary" title="Turn off" {...button('off')} />
				</>
			)}
		</Screen>
	);
}
