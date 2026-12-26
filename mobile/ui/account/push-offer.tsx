import { X } from 'lucide-react-native';
import { View } from 'react-native';
import { errorText } from '~/lib/api.ts';
import { turnOffPush, turnOnPush, usePush } from '~/lib/push.ts';
import { Button, IconButton } from '~/ui/button.tsx';
import { Card } from '~/ui/card.tsx';
import { Text } from '~/ui/text.tsx';
import { toast } from '~/ui/toast.tsx';
import { useAction } from './use-action.ts';

/** Offered to each account until it's answered or dismissed once; You keeps the switch. */
export function PushOffer({ userId }: { userId: string }) {
	const { offer } = usePush();
	const { run, busy } = useAction();
	if (!offer) return null;

	const turnOn = () =>
		run(async () => {
			try {
				await turnOnPush();
			} catch (e) {
				toast(errorText(e), { tone: 'error' });
			}
		}, userId);

	return (
		<Card>
			<View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
				<Text size="small" style={{ flex: 1 }}>
					Get notified when friends message you
				</Text>
				<Button
					small
					title="Turn on"
					accessibilityLabel="Turn on notifications"
					onPress={() => void turnOn()}
					loading={busy !== null}
				/>
				<IconButton
					icon={X}
					label="Dismiss notification offer"
					onPress={() => void turnOffPush().catch(() => {})}
				/>
			</View>
		</Card>
	);
}
