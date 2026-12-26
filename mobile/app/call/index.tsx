import { router, useIsFocused } from 'expo-router';
import { Mic, MicOff, PhoneOff, Volume2 } from 'lucide-react-native';
import { useEffect } from 'react';
import { View } from 'react-native';
import { useCall, useCallTime } from '~/lib/call.ts';
import { Avatar } from '~/ui/avatar.tsx';
import { Button } from '~/ui/button.tsx';
import { RoundButton, callStatus } from '~/ui/call/parts.tsx';
import { Header, Screen } from '~/ui/screen.tsx';
import { Text } from '~/ui/text.tsx';
import { useTheme } from '~/ui/theme.tsx';

export default function CallScreen() {
	const { c } = useTheme();
	const calls = useCall();
	const time = useCallTime();
	const focused = useIsFocused();
	const over = calls.status === 'idle';
	useEffect(() => {
		if (!over || !focused) return;
		if (router.canGoBack()) router.back();
		else router.replace('/');
	}, [over, focused]);
	const friend = calls.friend;
	return (
		<Screen header={<Header title="Call" />} centered>
			{friend && (
				<View style={{ alignItems: 'center', gap: 16 }}>
					<View
						style={{
							padding: 4,
							borderRadius: 72,
							borderWidth: 3,
							borderColor: calls.speaking ? c.online : 'transparent'
						}}
					>
						<Avatar name={friend.name} image={friend.image} size={128} />
					</View>
					<View style={{ alignItems: 'center', gap: 4 }}>
						<Text size="title" accessibilityRole="header" style={{ textAlign: 'center' }}>
							{friend.name}
						</Text>
						<Text tone="mutedText" style={{ textAlign: 'center', fontVariant: ['tabular-nums'] }}>
							{callStatus(calls, time)}
							{calls.speaking ? ' · speaking' : ''}
						</Text>
					</View>
					{calls.active ? (
						<View
							style={{
								flexDirection: 'row',
								flexWrap: 'wrap',
								justifyContent: 'center',
								gap: 32,
								marginTop: 32
							}}
						>
							<RoundButton
								icon={calls.muted ? MicOff : Mic}
								label="Mute microphone"
								caption={calls.muted ? 'Muted' : 'Mute'}
								selected={calls.muted}
								speaking={calls.meSpeaking}
								disabled={!calls.canMute}
								onPress={calls.toggleMute}
							/>
							<RoundButton
								icon={Volume2}
								label="Speaker"
								caption="Speaker"
								selected={calls.speaker}
								onPress={() => calls.setSpeaker(!calls.speaker)}
							/>
							<RoundButton
								icon={PhoneOff}
								tone="end"
								label="Hang up"
								caption="Hang up"
								onPress={calls.hangup}
							/>
						</View>
					) : (
						<View style={{ gap: 8, marginTop: 24, alignSelf: 'stretch' }}>
							{calls.settings && <Button title="Open settings" onPress={calls.openSettings} />}
							<Button variant="secondary" title="Close" onPress={calls.dismiss} />
						</View>
					)}
				</View>
			)}
		</Screen>
	);
}
