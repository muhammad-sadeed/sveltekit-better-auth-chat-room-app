import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { DoorClosed, WifiOff } from 'lucide-react-native';
import { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react';
import { View } from 'react-native';
import { parseRoomCode } from '#src/room-code.ts';
import { call as calls } from '~/lib/call.ts';
import { forgetRoom, rememberRoom } from '~/lib/last-room.ts';
import { useWhileOpen } from '~/lib/query.ts';
import { useRoom } from '~/lib/room-hook.ts';
import type { Room } from '~/lib/room.ts';
import { useMe } from '~/lib/session.tsx';
import { Backdrop } from '~/ui/backdrop.tsx';
import { Empty } from '~/ui/card.tsx';
import { ReportSheet, type ReportTarget } from '~/ui/chat/report-sheet.tsx';
import { RoomChat } from '~/ui/room/chat.tsx';
import { RoomHeader } from '~/ui/room/header.tsx';
import { PeopleSheet, type PeopleView, type Target } from '~/ui/room/people-sheet.tsx';
import { useRoomValue } from '~/ui/room/use-room-value.ts';
import { VoiceStrip } from '~/ui/room/voice-strip.tsx';
import { Header, Screen } from '~/ui/screen.tsx';
import { Text } from '~/ui/text.tsx';
import { useTheme } from '~/ui/theme.tsx';
import { toast } from '~/ui/toast.tsx';

// One room at a time: a link to another room, opened from inside one, leaves the one underneath
// (going back joins it again).
let front: { screen: string; code: string } | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
function setFront(next: typeof front) {
	front = next;
	listeners.forEach((fn) => fn());
}

export default function RoomScreen() {
	const params = useLocalSearchParams<{ code: string }>();
	// From a link: anyone can make one.
	const code = parseRoomCode(String(params.code));
	const screen = useId();
	const current = useSyncExternalStore(subscribe, () => front?.code);
	useFocusEffect(
		useCallback(() => {
			if (code) setFront({ screen, code });
		}, [screen, code])
	);
	useEffect(() => () => void (front?.screen === screen && setFront(null)), [screen]);
	if (!code) return <NotFound />;
	if (current && current !== code) return <Screen>{null}</Screen>;
	return <Joined key={code} code={code} />;
}

function NotFound() {
	return (
		<Screen header={<Header title="Room" />} centered>
			<Empty
				icon={DoorClosed}
				title="Room not found"
				description="This room has closed or the code is wrong. Rooms close about 30 minutes after everyone leaves."
				action={{ label: 'Back home', onPress: () => router.dismissTo('/') }}
			/>
		</Screen>
	);
}

/** Home offers "Rejoin" from this: that I was here, up to the moment I go. */
function useRemember(room: Room | null, code: string, userId: string) {
	const gone = useRoomValue(room, () => !!room?.gone);
	const remember = useCallback(() => rememberRoom(userId, code), [userId, code]);
	useWhileOpen(remember, 30_000, !!room && !gone);
	useEffect(() => {
		if (!room) return;
		return () => {
			if (!room.gone) rememberRoom(userId, code);
		};
	}, [room, userId, code]);
	useEffect(() => {
		if (gone) forgetRoom(userId, code);
	}, [gone, userId, code]);
	return gone;
}

function Joined({ code }: { code: string }) {
	const { c } = useTheme();
	const me = useMe();
	const { room, error, retry } = useRoom(code);
	const gone = useRemember(room, code, me.id);
	const [people, setPeople] = useState<PeopleView | null>(null);
	const [report, setReport] = useState<ReportTarget | null>(null);
	const [joining, setJoining] = useState(false);
	const missing = error?.status === 404;
	useEffect(() => {
		if (missing) forgetRoom(me.id, code);
	}, [missing, me.id, code]);
	const person = useCallback((name: string) => setPeople({ name }), []);

	async function joinVoice() {
		if (!room || joining) return;
		setJoining(true);
		try {
			await room.joinVoice();
		} catch (e) {
			const settings = (e as { settings?: boolean }).settings;
			toast(e instanceof Error ? e.message : "Couldn't start the microphone.", {
				tone: 'error',
				...(settings && { action: { label: 'Settings', onPress: calls.openSettings } })
			});
		}
		setJoining(false);
	}

	if (missing) return <NotFound />;
	return (
		<View style={{ flex: 1, backgroundColor: c.background }}>
			<Backdrop />
			<RoomHeader
				code={code}
				room={room}
				failed={!!error}
				joining={joining}
				onJoinVoice={() => void joinVoice()}
				onPeople={() => setPeople({})}
			/>
			{gone && (
				<Text
					size="small"
					tone="mutedText"
					accessibilityRole="alert"
					style={{
						paddingHorizontal: 16,
						paddingVertical: 8,
						backgroundColor: c.muted
					}}
				>
					This room has closed. You can keep chatting, but nobody new can join, and you can't come
					back if you leave.
				</Text>
			)}
			{room ? (
				<>
					<VoiceStrip room={room} onPerson={person} />
					<RoomChat room={room} onPerson={person} />
					<PeopleSheet
						room={room}
						view={people}
						onView={setPeople}
						onReport={(who: Target) => setReport({ kind: 'user', ...who })}
						onBlock={(who: Target) => setReport({ kind: 'block', ...who })}
					/>
				</>
			) : (
				<View style={{ flex: 1, justifyContent: 'center' }}>
					{error ? (
						<Empty
							icon={WifiOff}
							title="Couldn't join this room"
							description={error.message}
							action={{ label: 'Try again', onPress: retry }}
						/>
					) : (
						<Empty loading description="Joining the room" />
					)}
				</View>
			)}
			<ReportSheet target={report} onClose={() => setReport(null)} />
		</View>
	);
}
