import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { Check, ChevronLeft, Copy, Mic, Share2 } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, Pressable, Share, View } from 'react-native';
import Animated, {
	useAnimatedStyle,
	useReducedMotion,
	useSharedValue,
	withRepeat,
	withTiming
} from 'react-native-reanimated';
import { SERVER } from '~/lib/config.ts';
import { formatCode } from '~/lib/last-room.ts';
import type { Room } from '~/lib/room.ts';
import { IconButton } from '../button.tsx';
import { Header } from '../screen.tsx';
import { Text } from '../text.tsx';
import { useTheme } from '../theme.tsx';
import { toast } from '../toast.tsx';
import { useRoomValue } from './use-room-value.ts';

export async function copyCode(code: string) {
	try {
		await Clipboard.setStringAsync(code);
		toast('Copied');
	} catch {
		toast(`Couldn't copy. Code is ${code}`, { tone: 'error' });
	}
}

export async function invite(code: string) {
	const url = `${SERVER}/room/${code}`;
	try {
		await Share.share(Platform.OS === 'ios' ? { url } : { message: url });
	} catch {
		toast(`Couldn't share. Link is ${url}`, { tone: 'error' });
	}
}

function Dot({ tone }: { tone: 'live' | 'pending' | 'idle' | 'error' }) {
	const { c } = useTheme();
	const still = useReducedMotion();
	const opacity = useSharedValue(1);
	useEffect(() => {
		opacity.value =
			tone === 'pending' && !still ? withRepeat(withTiming(0.3, { duration: 700 }), -1, true) : 1;
	}, [tone, still, opacity]);
	const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
	const color = { live: c.online, pending: c.mutedText, idle: c.ring, error: c.destructive }[tone];
	return (
		<Animated.View
			style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }, style]}
		/>
	);
}

export function RoomHeader({
	code,
	room,
	failed,
	onPeople,
	onJoinVoice,
	joining
}: {
	code: string;
	room: Room | null;
	failed: boolean;
	onPeople: () => void;
	onJoinVoice: () => void;
	joining: boolean;
}) {
	const { c } = useTheme();
	useRoomValue(room, () => room?.version);
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), 1500);
		return () => clearTimeout(timer);
	}, [copied]);
	const status = room
		? room.statusLabel
		: failed
			? { tone: 'error' as const, label: "Couldn't join this room" }
			: { tone: 'pending' as const, label: 'Connecting' };
	const gone = !!room?.gone;
	const people = !!room && room.people.length > 0;
	const CopyIcon = copied ? Check : Copy;
	return (
		<Header
			left={
				<IconButton
					icon={ChevronLeft}
					label="Leave room"
					onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
				/>
			}
			title={
				<View style={{ paddingVertical: 6, gap: 4 }}>
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={`Copy room code ${code.split('').join(' ')}`}
						disabled={gone}
						hitSlop={{ top: 10, bottom: 2 }}
						onPress={() => {
							void copyCode(code);
							setCopied(true);
						}}
						style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
					>
						<Text
							size="label"
							numberOfLines={1}
							adjustsFontSizeToFit
							style={{ flexShrink: 1, letterSpacing: 1, fontVariant: ['tabular-nums'] }}
						>
							{formatCode(code)}
						</Text>
						{!gone && <CopyIcon size={14} color={c.mutedText} />}
					</Pressable>
					<Pressable
						accessibilityRole={people ? 'button' : 'text'}
						accessibilityLabel={people ? `${status.label}. See who's here` : status.label}
						accessibilityLiveRegion="polite"
						disabled={!people}
						hitSlop={{ top: 2, bottom: 12, right: 24 }}
						onPress={onPeople}
						style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
					>
						<Dot tone={status.tone} />
						<Text
							size="small"
							tone="mutedText"
							numberOfLines={1}
							style={{ flexShrink: 1, ...(people && { textDecorationLine: 'underline' }) }}
						>
							{status.label}
						</Text>
					</Pressable>
				</View>
			}
			right={
				<>
					{!room?.inVoice && (
						<IconButton
							icon={Mic}
							label="Join voice"
							disabled={!room}
							loading={joining}
							onPress={onJoinVoice}
						/>
					)}
					{!gone && <IconButton icon={Share2} label="Invite" onPress={() => void invite(code)} />}
				</>
			}
		/>
	);
}
