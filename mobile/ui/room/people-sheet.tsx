import { Ban, Check, Flag, Mic, MicOff, UserPlus, Users } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { voiceByName } from '#src/chat/people.ts';
import { call, errorText } from '~/lib/api.ts';
import { poke } from '~/lib/inbox.ts';
import { reload, useQuery } from '~/lib/query.ts';
import type { Room } from '~/lib/room.ts';
import { Button } from '../button.tsx';
import { Row } from '../card.tsx';
import { later } from '../chat/later.ts';
import { Sheet } from '../sheet.tsx';
import { Text } from '../text.tsx';
import { useTheme } from '../theme.tsx';
import { toast } from '../toast.tsx';
import { useRoomValue } from './use-room-value.ts';

/** `name`: that person ("@sara", from a verified ticket); without it, everyone here. */
export type PeopleView = { name?: string };
export type Target = { username: string; id?: string };

export function PeopleSheet({
	room,
	view,
	onView,
	onReport,
	onBlock
}: {
	room: Room;
	view: PeopleView | null;
	onView: (view: PeopleView | null) => void;
	onReport: (who: Target) => void;
	onBlock: (who: Target) => void;
}) {
	return (
		<Sheet open={!!view} onClose={() => onView(null)} title={view?.name ?? 'People here'}>
			{view &&
				(view.name ? (
					<Person
						room={room}
						name={view.name}
						onClose={() => onView(null)}
						onList={() => onView({})}
						onReport={onReport}
						onBlock={onBlock}
					/>
				) : (
					<Everyone room={room} onPerson={(name) => onView({ name })} />
				))}
		</Sheet>
	);
}

/** Where we stand, from the friends list. */
function standing(username: string, data: ReturnType<typeof useFriends>['data']) {
	const has = (list?: { username: string }[]) => !!list?.some((p) => p.username === username);
	if (has(data?.friends)) return 'friends';
	if (has(data?.outgoing)) return 'sent';
	if (has(data?.incoming)) return 'asked';
	return 'none';
}
const useFriends = () => useQuery('friends', undefined);

function Everyone({ room, onPerson }: { room: Room; onPerson: (name: string) => void }) {
	const { c } = useTheme();
	useRoomValue(room, () => room.version);
	const { data } = useFriends();
	const voices = new Map(voiceByName(room.voiceList).map((v) => [v.name, v.muted]));
	const mic = (muted: boolean | undefined) =>
		muted === undefined ? (
			<View style={{ width: 20 }} />
		) : muted ? (
			<MicOff size={20} color={c.mutedText} />
		) : (
			<Mic size={20} color={c.online} />
		);
	const voice = (muted: boolean | undefined) =>
		muted === undefined ? '' : muted ? ', in voice, muted' : ', in voice';
	const mine = room.inVoice ? room.muted : undefined;
	return (
		<>
			<Row left={mic(mine)} title="You" />
			{room.people.map((p) => {
				const muted = voices.get(p.name);
				if (!p.verified)
					return (
						<Row key={p.key} left={mic(undefined)} title={<Text tone="mutedText">{p.name}</Text>} />
					);
				const state = room.isBlocked(p.name)
					? 'Blocked'
					: { friends: 'Friends', sent: 'Request sent', asked: 'Wants to be friends', none: '' }[
							standing(p.name.slice(1), data)
						];
				return (
					<Row
						key={p.key}
						left={mic(muted)}
						title={p.name}
						subtitle={state}
						label={`${p.name}${state && `, ${state}`}${voice(muted)}. Options`}
						onPress={() => onPerson(p.name)}
					/>
				);
			})}
		</>
	);
}

function Person({
	room,
	name,
	onClose,
	onList,
	onReport,
	onBlock
}: {
	room: Room;
	name: string;
	onClose: () => void;
	onList: () => void;
	onReport: (who: Target) => void;
	onBlock: (who: Target) => void;
}) {
	useRoomValue(room, () => room.version);
	const { data } = useFriends();
	const [busy, setBusy] = useState(false);
	// In the sheet, not a toast: those are behind it.
	const [problem, setProblem] = useState('');
	const username = name.slice(1);
	const id = room.idOf(name);
	const blocked = room.isBlocked(name);
	const state = standing(username, data);

	async function run(fn: () => Promise<string>) {
		setBusy(true);
		setProblem('');
		try {
			const done = await fn();
			onClose();
			toast(done);
		} catch (e) {
			setProblem(errorText(e));
		}
		setBusy(false);
	}
	const add = () =>
		run(async () => {
			let now = `You're now friends with ${name}`;
			if (state === 'asked') {
				const r = await call('respondFriend', { username, accept: true });
				void poke((r as { inbox?: string | null } | null)?.inbox, 'friend');
			} else {
				const r = (await call('addFriend', { username })) as { ok?: string } | null;
				if (r?.ok === 'Request sent') now = `Friend request sent to ${name}`;
			}
			void reload('friends');
			return now;
		});
	const unblock = () =>
		run(async () => {
			await call('unblockUser', id!);
			await reload('blockedPeople');
			return `Unblocked ${name}`;
		});
	const after = (fn: (who: Target) => void) => {
		onClose();
		later(() => fn({ username, id }));
	};

	return (
		<>
			<View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
				{blocked ? (
					<>
						<Text tone="mutedText">Blocked. They can still see what you write here.</Text>
						{!!id && (
							<Button
								variant="secondary"
								title="Unblock"
								accessibilityLabel={`Unblock ${name}`}
								loading={busy}
								onPress={() => void unblock()}
							/>
						)}
					</>
				) : state === 'friends' || state === 'sent' ? (
					<Button
						variant="secondary"
						icon={Check}
						title={state === 'friends' ? "You're friends" : 'Request sent'}
						disabled
					/>
				) : (
					<Button
						icon={UserPlus}
						title={state === 'asked' ? 'Accept friend request' : 'Add friend'}
						accessibilityLabel={
							state === 'asked' ? `Accept friend request from ${name}` : `Add friend ${name}`
						}
						loading={busy}
						onPress={() => void add()}
					/>
				)}
				{!!problem && (
					<Text size="small" tone="destructive" accessibilityRole="alert">
						{problem}
					</Text>
				)}
			</View>
			<Row
				icon={Flag}
				title="Report"
				label={`Report ${name}`}
				right={null}
				onPress={() => after(onReport)}
			/>
			{!blocked && (
				<Row
					icon={Ban}
					title="Block"
					label={`Block ${name}`}
					destructive
					onPress={() => after(onBlock)}
				/>
			)}
			{room.people.length > 0 && (
				<Row icon={Users} title="People here" right={null} onPress={onList} />
			)}
		</>
	);
}
