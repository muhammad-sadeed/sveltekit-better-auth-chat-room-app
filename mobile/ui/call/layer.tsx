import { router, usePathname } from 'expo-router';
import { Mic, MicOff, Phone, PhoneOff, X } from 'lucide-react-native';
import { useEffect } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCall, useCallTime, useCalls } from '~/lib/call.ts';
import { useSession } from '~/lib/session.tsx';
import { Avatar } from '../avatar.tsx';
import { Button, IconButton } from '../button.tsx';
import { Text } from '../text.tsx';
import { radius, useTheme } from '../theme.tsx';
import { RoundButton, callStatus } from './parts.tsx';

/**
 * Once, in the root layout, after the screens: the pill while a call is on and the ring while a
 * friend is calling. It also turns calls on while someone is signed in.
 */
export function CallLayer() {
	const { state, me } = useSession();
	useCalls(state === 'in' && !!me?.username);
	const calls = useCall();
	const path = usePathname();
	const { top } = useSafeAreaInsets();
	const ring = calls.incoming;

	const caller = ring?.name;
	useEffect(() => {
		if (caller) AccessibilityInfo.announceForAccessibility(`${caller} is calling`);
	}, [caller, ring?.startedAt]);
	const said =
		calls.status === 'idle' || !calls.friend
			? ''
			: `Call with ${calls.friend.name}: ${callStatus(calls)}`;
	useEffect(() => {
		if (said) AccessibilityInfo.announceForAccessibility(said);
	}, [said]);

	const pill = path !== '/call' && calls.status !== 'idle' && calls.friend;
	if (!ring && !pill) return null;
	return (
		<View
			pointerEvents="box-none"
			style={[StyleSheet.absoluteFill, { paddingHorizontal: 12, gap: 8 }]}
		>
			{ring ? (
				<Ring top={top + 8} />
			) : (
				// Under the header, so its buttons stay reachable.
				<View pointerEvents="none" style={{ height: top + 60 }} />
			)}
			{pill && <Pill />}
		</View>
	);
}

function useShadow() {
	const { c } = useTheme();
	return {
		borderWidth: 1,
		borderColor: c.border,
		backgroundColor: c.card,
		elevation: 6,
		shadowOpacity: 0.12,
		shadowRadius: 12,
		shadowOffset: { width: 0, height: 4 }
	};
}

function Ring({ top }: { top: number }) {
	const calls = useCall();
	const card = useShadow();
	const ring = calls.incoming!;
	return (
		// No entrance animation: while the app is starting it can get stuck, and the ring stayed invisible.
		<View
			accessibilityViewIsModal={false}
			style={{ ...card, marginTop: top, borderRadius: radius.xl, padding: 16, gap: 16 }}
		>
			<View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
				<Avatar name={ring.name} image={ring.image} size={48} />
				<View style={{ flex: 1 }}>
					<Text size="heading" numberOfLines={1}>
						{ring.name}
					</Text>
					<Text size="small" tone="mutedText">
						is calling
					</Text>
				</View>
			</View>
			<View style={{ flexDirection: 'row', justifyContent: 'space-evenly' }}>
				<RoundButton
					icon={PhoneOff}
					tone="end"
					caption="Decline"
					label={`Decline call from ${ring.name}`}
					onPress={() => calls.decline(ring.username)}
				/>
				<RoundButton
					icon={Phone}
					tone="accept"
					caption="Accept"
					label={`Accept call from ${ring.name}`}
					onPress={() => {
						calls.accept(ring.username);
						router.navigate('/call');
					}}
				/>
			</View>
		</View>
	);
}

function Pill() {
	const { c } = useTheme();
	const calls = useCall();
	const time = useCallTime();
	const card = useShadow();
	const friend = calls.friend!;
	return (
		<View
			style={{
				...card,
				alignSelf: 'center',
				flexDirection: 'row',
				alignItems: 'center',
				gap: 4,
				maxWidth: '100%',
				padding: 4,
				borderRadius: radius.full
			}}
		>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel={`Open call with ${friend.name}, ${callStatus(calls)}`}
				onPress={() => router.navigate('/call')}
				style={{
					flexShrink: 1,
					flexDirection: 'row',
					alignItems: 'center',
					gap: 8,
					minHeight: 44,
					paddingRight: 8,
					borderRadius: radius.full
				}}
			>
				<View
					style={{
						borderRadius: radius.full,
						borderWidth: 2,
						borderColor: calls.speaking ? c.online : 'transparent'
					}}
				>
					<Avatar name={friend.name} image={friend.image} size={32} />
				</View>
				<View style={{ flexShrink: 1 }}>
					<Text size="small" numberOfLines={1}>
						{friend.name}
					</Text>
					<Text
						size="small"
						tone="mutedText"
						numberOfLines={2}
						style={{ fontVariant: ['tabular-nums'] }}
					>
						{callStatus(calls, time)}
					</Text>
				</View>
			</Pressable>
			{calls.active ? (
				<>
					<IconButton
						icon={calls.muted ? MicOff : Mic}
						label={calls.muted ? 'Unmute microphone' : 'Mute microphone'}
						variant={calls.muted ? 'secondary' : 'ghost'}
						disabled={!calls.canMute}
						onPress={calls.toggleMute}
					/>
					<RoundButton
						icon={PhoneOff}
						tone="end"
						size={44}
						label="Hang up"
						onPress={calls.hangup}
					/>
				</>
			) : (
				<>
					{calls.settings && (
						<Button small variant="secondary" title="Settings" onPress={calls.openSettings} />
					)}
					<IconButton icon={X} label="Dismiss" onPress={calls.dismiss} />
				</>
			)}
		</View>
	);
}
