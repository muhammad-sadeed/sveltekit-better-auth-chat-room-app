import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { LogIn, Plus, RotateCcw, X } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { View, type TextInput } from 'react-native';
import { parseRoomCode } from '#src/room-code.ts';
import { call } from '~/lib/api.ts';
import { forgetRoom, formatCode, useLastRoom } from '~/lib/last-room.ts';
import { useQuery } from '~/lib/query.ts';
import { useMe } from '~/lib/session.tsx';
import { FormError } from '~/ui/account/parts.tsx';
import { PushOffer } from '~/ui/account/push-offer.tsx';
import { RecentChats } from '~/ui/account/recent-chats.tsx';
import { useAction } from '~/ui/account/use-action.ts';
import { Button, IconButton } from '~/ui/button.tsx';
import { Card } from '~/ui/card.tsx';
import { Field } from '~/ui/field.tsx';
import { Logo } from '~/ui/logo.tsx';
import { Header, Screen } from '~/ui/screen.tsx';
import { Text } from '~/ui/text.tsx';
import { font, radius, useTheme } from '~/ui/theme.tsx';

const openRoom = (code: string) => router.push(`/room/${code}`);

export default function Home() {
	const { c } = useTheme();
	const me = useMe();
	const focused = useIsFocused();
	const last = useLastRoom(me.id, focused);
	const friends = useQuery('friends', undefined, { every: 10_000 });
	const [typed, setTyped] = useState('');
	const [bad, setBad] = useState(false);
	const input = useRef<ComponentRef<typeof TextInput>>(null);
	const { run, busy, formError } = useAction();

	const create = () =>
		run(async () => {
			const { code } = await call('createRoom');
			openRoom(code);
		}, 'create');

	function join() {
		const code = parseRoomCode(typed);
		if (!code) return setBad(true);
		setTyped('');
		openRoom(code);
	}

	// The home screen widget: burble://?action=create | join. Handled once.
	const { action } = useLocalSearchParams<{ action?: string }>();
	useEffect(() => {
		if (!action) return;
		router.setParams({ action: undefined });
		if (action === 'create') void create();
		// Once the screen has settled, or the keyboard doesn't open.
		if (action === 'join') setTimeout(() => input.current?.focus(), 400);
	}, [action]);

	return (
		<Screen header={<Header back={false} title={<Logo word />} />}>
			<View style={{ gap: 4 }}>
				<Text size="title" accessibilityRole="header">
					Start a conversation
				</Text>
				<Text tone="mutedText">
					Create a room and share its code, or join one you've been given.
				</Text>
			</View>

			{!!friends.data?.friends.length && <PushOffer userId={me.id} />}

			{last && (
				<View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
					<View style={{ flex: 1 }}>
						<Button
							variant="secondary"
							icon={RotateCcw}
							title={`Rejoin ${formatCode(last)}`}
							onPress={() => openRoom(last)}
						/>
					</View>
					<IconButton icon={X} label="Dismiss rejoin" onPress={() => forgetRoom(me.id)} />
				</View>
			)}

			<Card
				title="Create a room"
				description="Get a code to share. Rooms delete themselves after 30 minutes empty"
			>
				<View style={{ gap: 6 }} accessible={false} importantForAccessibility="no-hide-descendants">
					<Text size="small" tone="mutedText">
						Your code will look like
					</Text>
					<Text
						tone="mutedText"
						style={{
							textAlign: 'center',
							overflow: 'hidden',
							paddingVertical: 8,
							borderRadius: radius.full,
							backgroundColor: c.muted,
							fontFamily: font.medium,
							fontSize: 18,
							letterSpacing: 2
						}}
					>
						PFA94 79MJ6
					</Text>
				</View>
				<FormError message={formError} />
				<Button
					title="Create room"
					icon={Plus}
					onPress={() => void create()}
					loading={busy === 'create'}
				/>
			</Card>

			<Card title="Join a room" description="Enter the code or paste the invite link">
				<Field
					ref={input}
					label="Room code"
					value={typed}
					onChangeText={(v) => {
						setTyped(v);
						setBad(false);
					}}
					error={bad ? "That's not a room code" : null}
					placeholder="PFA94 79MJ6"
					maxLength={300}
					autoCapitalize="characters"
					autoCorrect={false}
					autoComplete="off"
					returnKeyType="join"
					onSubmitEditing={join}
					style={{ textAlign: 'center', fontSize: 18, letterSpacing: 1, fontFamily: font.medium }}
				/>
				<Button
					variant="secondary"
					title="Join room"
					icon={LogIn}
					onPress={join}
					disabled={!typed.trim()}
				/>
			</Card>

			<RecentChats />

			<Text size="small" tone="mutedText" style={{ textAlign: 'center' }}>
				Room messages travel directly between devices. Direct messages are kept on the server (the
				last 1,000 messages and 30 photos per friend).
			</Text>
		</Screen>
	);
}
