import { router } from 'expo-router';
import {
	Ban,
	Check,
	EllipsisVertical,
	Flag,
	MessageSquare,
	Search,
	UserMinus,
	UserPlus,
	Users,
	X
} from 'lucide-react-native';
import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { FlatList, Platform, Pressable, RefreshControl, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ENDED_DAYS, badge } from '#src/chat/dm.ts';
import { ApiError, call, errorText } from '~/lib/api.ts';
import { ago } from '~/lib/dm-view.ts';
import { poke } from '~/lib/inbox.ts';
import { reload, useQuery } from '~/lib/query.ts';
import { useMe } from '~/lib/session.tsx';
import type { Friend } from '~/lib/types.ts';
import { Avatar } from '~/ui/avatar.tsx';
import { Backdrop } from '~/ui/backdrop.tsx';
import { Button, IconButton } from '~/ui/button.tsx';
import { Badge, Empty, Row } from '~/ui/card.tsx';
import { later } from '~/ui/chat/later.ts';
import { ReportSheet, type ReportTarget } from '~/ui/chat/report-sheet.tsx';
import { Field } from '~/ui/field.tsx';
import { Header } from '~/ui/screen.tsx';
import { Sheet } from '~/ui/sheet.tsx';
import { Text } from '~/ui/text.tsx';
import { font, radius, useTheme } from '~/ui/theme.tsx';
import { toast } from '~/ui/toast.tsx';

/** Past this many friends there's a search box. */
const SEARCH_FROM = 8;

const changed = () => Promise.all([reload('friends'), reload('recentlyEnded')]);

/** Runs a change, showing why it failed. */
async function run(change: () => Promise<unknown>, done: () => void) {
	try {
		await change();
		done();
	} catch (e) {
		toast(errorText(e), { tone: 'error' });
	}
	void changed();
}

const open = (username: string) =>
	router.push({ pathname: '/dm/[username]', params: { username } });

type Item =
	| { key: string; heading: string }
	| { key: string; note: string }
	| { key: string; friend: Friend; kind: 'friend' | 'incoming' | 'outgoing' }
	| { key: string; ended: { id: string; username: string; name: string } };

export default function Friends() {
	const { c, dark } = useTheme();
	const { bottom } = useSafeAreaInsets();
	const me = useMe();
	const list = useQuery('friends', undefined, { every: 10_000 });
	const ended = useQuery('recentlyEnded', undefined, { every: 30_000 });
	const [search, setSearch] = useState('');
	const [refreshing, setRefreshing] = useState(false);
	const [menu, setMenu] = useState<Friend | null>(null);
	const [removing, setRemoving] = useState(false);
	const [report, setReport] = useState<ReportTarget | null>(null);

	const data = list.data;
	const searching = (data?.friends.length ?? 0) > SEARCH_FROM;
	const items = useMemo(() => {
		if (!data) return [];
		const q = searching ? search.trim().toLowerCase().replace(/^@/, '') : '';
		const out: Item[] = [];
		const people = (kind: 'friend' | 'incoming' | 'outgoing', from: Friend[]) =>
			from.forEach((friend) => out.push({ key: `${kind}:${friend.username}`, friend, kind }));
		if (data.incoming.length) {
			out.push({ key: 'h:in', heading: 'Requests' });
			people('incoming', data.incoming);
		}
		out.push({ key: 'h:friends', heading: 'Friends' });
		const shown = q
			? data.friends.filter((f) => f.username.includes(q) || f.name.toLowerCase().includes(q))
			: data.friends;
		people('friend', shown);
		if (!shown.length)
			out.push({
				key: 'none',
				note: q ? 'No one matches.' : 'No friends yet. Add someone by their username.'
			});
		if (data.outgoing.length) {
			out.push({ key: 'h:out', heading: 'Sent' });
			people('outgoing', data.outgoing);
		}
		if (ended.data?.length) {
			out.push({ key: 'h:ended', heading: 'Recently ended chats' });
			for (const { id, username, name } of ended.data)
				if (username) out.push({ key: `ended:${id}`, ended: { id, username, name } });
			out.push({
				key: 'n:ended',
				note: `Listed for ${ENDED_DAYS} days, so you can still report someone`
			});
		}
		return out;
	}, [data, ended.data, search, searching]);

	const accept = useCallback((p: Friend) => {
		let inbox: string | null | undefined;
		void run(
			async () => {
				const r = await call('respondFriend', { username: p.username, accept: true });
				inbox = (r as { inbox?: string | null } | null)?.inbox;
			},
			() => {
				poke(inbox, 'friend');
				toast(`You're now friends with ${p.name}`, {
					action: { label: 'Message', onPress: () => open(p.username) }
				});
			}
		);
	}, []);
	const decline = useCallback(
		(p: Friend) =>
			void run(
				() => call('respondFriend', { username: p.username, accept: false }),
				() =>
					toast('Request declined', {
						action: {
							label: 'Block',
							onPress: () => setReport({ kind: 'block', username: p.username })
						}
					})
			),
		[]
	);
	const cancel = useCallback(
		(p: Friend) =>
			void run(
				() => call('respondFriend', { username: p.username, accept: false }),
				() => toast('Request cancelled')
			),
		[]
	);

	const render = useCallback(
		({ item }: { item: Item }) => {
			if ('heading' in item)
				return (
					<Text
						size="small"
						tone="mutedText"
						accessibilityRole="header"
						style={{ paddingHorizontal: 16, paddingTop: 20, paddingBottom: 4 }}
					>
						{item.heading}
					</Text>
				);
			if ('note' in item)
				return (
					<Text size="small" tone="mutedText" style={{ paddingHorizontal: 16, paddingTop: 8 }}>
						{item.note}
					</Text>
				);
			if ('ended' in item) {
				const p = item.ended;
				return (
					<PersonLine name={p.name} second={`@${p.username}`}>
						<IconButton
							icon={Flag}
							label={`Report @${p.username}`}
							onPress={() => setReport({ kind: 'user', username: p.username, id: p.id })}
						/>
						<IconButton
							icon={Ban}
							label={`Block @${p.username}`}
							onPress={() => setReport({ kind: 'block', username: p.username, id: p.id })}
						/>
					</PersonLine>
				);
			}
			const p = item.friend;
			if (item.kind === 'friend')
				return <FriendRow friend={p} when={p.last ? ago(p.last.ts) : ''} onMenu={setMenu} />;
			return (
				<PersonLine name={p.name} second={`@${p.username}`} image={p.image}>
					{item.kind === 'incoming' ? (
						<>
							<Button
								small
								icon={Check}
								title="Accept"
								accessibilityLabel={`Accept @${p.username}`}
								onPress={() => accept(p)}
							/>
							<IconButton icon={X} label={`Decline @${p.username}`} onPress={() => decline(p)} />
						</>
					) : (
						<Button
							small
							variant="ghost"
							title="Cancel"
							accessibilityLabel={`Cancel request to @${p.username}`}
							onPress={() => cancel(p)}
						/>
					)}
				</PersonLine>
			);
		},
		[accept, decline, cancel]
	);

	const closeMenu = () => {
		setMenu(null);
		setRemoving(false);
	};
	const remove = (p: Friend) => {
		closeMenu();
		void run(
			() => call('removeFriend', p.username),
			() => toast(`Removed ${p.name} from friends`)
		);
	};
	const then = (fn: () => void) => () => {
		closeMenu();
		later(fn);
	};

	return (
		<View style={{ flex: 1, backgroundColor: c.background }}>
			<Backdrop />
			<Header title="Friends" back={false} />
			<FlatList
				data={items}
				keyExtractor={(i) => i.key}
				renderItem={render}
				keyboardShouldPersistTaps="handled"
				keyboardDismissMode="on-drag"
				contentContainerStyle={{ paddingBottom: (Platform.OS === 'ios' ? bottom : 0) + 24 }}
				refreshControl={
					<RefreshControl
						refreshing={refreshing}
						onRefresh={() => {
							setRefreshing(true);
							void changed().finally(() => setRefreshing(false));
						}}
						tintColor={c.mutedText}
						colors={[c.foreground]}
						progressBackgroundColor={c.card}
					/>
				}
				ListHeaderComponent={
					<View style={{ gap: 12, padding: 16, paddingBottom: 0 }}>
						<Text size="small" tone="mutedText">
							You're @{me.username}
						</Text>
						<AddFriend />
						{list.error && data && (
							<Text size="small" tone="mutedText" accessibilityLiveRegion="polite">
								{errorText(list.error)}
							</Text>
						)}
						{searching && (
							<View
								style={{
									flexDirection: 'row',
									alignItems: 'center',
									gap: 8,
									paddingHorizontal: 14,
									borderRadius: radius.full,
									backgroundColor: c.muted
								}}
							>
								<Search size={16} color={c.mutedText} />
								<TextInput
									accessibilityLabel="Search friends"
									placeholder="Search friends"
									placeholderTextColor={c.mutedText}
									keyboardAppearance={dark ? 'dark' : 'light'}
									value={search}
									onChangeText={setSearch}
									autoCapitalize="none"
									autoCorrect={false}
									maxFontSizeMultiplier={1.6}
									style={{
										flex: 1,
										minHeight: 44,
										color: c.foreground,
										fontFamily: font.regular,
										fontSize: 16
									}}
								/>
							</View>
						)}
					</View>
				}
				ListEmptyComponent={
					list.error ? (
						<Empty
							icon={Users}
							title="Couldn't load your friends"
							description={errorText(list.error)}
							action={{ label: 'Try again', onPress: list.refresh }}
						/>
					) : (
						<Empty loading />
					)
				}
			/>
			<Sheet
				open={!!menu}
				onClose={closeMenu}
				title={removing ? `Remove @${menu?.username}?` : menu?.name}
				description={
					removing
						? `Your chat disappears for both of you. We keep it hidden for up to ${ENDED_DAYS} days in case one of you reports it.`
						: menu
							? `@${menu.username}`
							: undefined
				}
			>
				{menu &&
					(removing ? (
						<>
							<Row
								icon={UserMinus}
								title="Remove friend"
								destructive
								onPress={() => remove(menu)}
							/>
							<Row icon={X} title="Keep" right={null} onPress={closeMenu} />
						</>
					) : (
						<>
							<Row
								icon={MessageSquare}
								title="Message"
								right={null}
								onPress={then(() => open(menu.username))}
							/>
							<Row
								icon={UserMinus}
								title="Remove friend"
								right={null}
								onPress={() => setRemoving(true)}
							/>
							<Row
								icon={Flag}
								title="Report"
								right={null}
								onPress={then(() => setReport({ kind: 'user', username: menu.username }))}
							/>
							<Row
								icon={Ban}
								title="Block"
								right={null}
								onPress={then(() => setReport({ kind: 'block', username: menu.username }))}
							/>
						</>
					))}
			</Sheet>
			<ReportSheet target={report} onClose={() => setReport(null)} />
		</View>
	);
}

/** Its own component: typing a name renders nothing else. */
function AddFriend() {
	const [name, setName] = useState('');
	const [problem, setProblem] = useState('');
	const [busy, setBusy] = useState(false);
	async function add() {
		const username = name.trim().toLowerCase().replace(/^@/, '');
		if (!username || busy) return;
		setBusy(true);
		setProblem('');
		try {
			const r = (await call('addFriend', { username })) as { ok?: string } | null;
			toast(
				r?.ok === 'Request sent'
					? `Friend request sent to @${username}`
					: `You're now friends with @${username}`
			);
			setName('');
			void changed();
		} catch (e) {
			// About the name: under the box. Anything else passes.
			if (e instanceof ApiError && e.field) setProblem(e.message);
			else toast(errorText(e), { tone: 'error' });
		} finally {
			setBusy(false);
		}
	}
	return (
		<View style={{ gap: 8 }}>
			<Field
				label="Add a friend"
				placeholder="username"
				value={name}
				onChangeText={(v) => {
					setName(v);
					setProblem('');
				}}
				error={problem}
				autoCapitalize="none"
				autoCorrect={false}
				autoComplete="off"
				maxLength={21}
				returnKeyType="send"
				onSubmitEditing={() => void add()}
			/>
			<Button
				icon={UserPlus}
				title="Add friend"
				variant="secondary"
				loading={busy}
				disabled={!name.trim()}
				onPress={() => void add()}
			/>
		</View>
	);
}

function PersonLine({
	name,
	second,
	image,
	children
}: {
	name: string;
	second: string;
	image?: string | null;
	children: ReactNode;
}) {
	return (
		<View
			style={{
				flexDirection: 'row',
				alignItems: 'center',
				gap: 12,
				minHeight: 60,
				paddingLeft: 16,
				paddingRight: 8
			}}
		>
			<Avatar name={name} image={image} />
			<View style={{ flex: 1 }}>
				<Text size="label" numberOfLines={1}>
					{name}
				</Text>
				<Text size="small" tone="mutedText" numberOfLines={1}>
					{second}
				</Text>
			</View>
			{children}
		</View>
	);
}

const FriendRow = memo(
	function FriendRow({
		friend: p,
		when,
		onMenu
	}: {
		friend: Friend;
		/** How long ago the last message was: a prop, so that the row keeps up with it. */
		when: string;
		onMenu: (f: Friend) => void;
	}) {
		const { c } = useTheme();
		const last = p.last ? `${p.last.mine ? 'You: ' : ''}${p.last.text}` : `@${p.username}`;
		return (
			<View style={{ flexDirection: 'row', alignItems: 'center', paddingRight: 8 }}>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={[
						`Chat with ${p.name}, @${p.username}`,
						p.online && 'online',
						p.unread && `${p.unread} unread`,
						p.last && last
					]
						.filter(Boolean)
						.join(', ')}
					accessibilityActions={[{ name: 'options', label: 'Options' }]}
					onAccessibilityAction={() => onMenu(p)}
					onPress={() => open(p.username)}
					onLongPress={() => onMenu(p)}
					android_ripple={{ color: c.press }}
					style={{
						flex: 1,
						flexDirection: 'row',
						alignItems: 'center',
						gap: 12,
						minHeight: 64,
						paddingLeft: 16,
						paddingVertical: 8
					}}
				>
					<Avatar name={p.name} image={p.image} online={p.online} />
					<View style={{ flex: 1 }}>
						<View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
							<Text size="label" numberOfLines={1} style={{ flexShrink: 1 }}>
								{p.name}
							</Text>
							{p.last && (
								<Text size="small" tone="mutedText">
									{when}
								</Text>
							)}
						</View>
						<View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
							<Text
								size="small"
								tone={p.unread ? 'foreground' : 'mutedText'}
								numberOfLines={1}
								style={{ flex: 1, ...(p.unread && { fontFamily: font.semibold }) }}
							>
								{last}
							</Text>
							{p.unread > 0 && <Badge>{badge(p.unread)}</Badge>}
						</View>
					</View>
				</Pressable>
				<IconButton
					icon={EllipsisVertical}
					label={`Options for @${p.username}`}
					onPress={() => onMenu(p)}
				/>
			</View>
		);
	},
	// A new object every poll: compare what's shown.
	(a, b) =>
		a.when === b.when &&
		a.onMenu === b.onMenu &&
		JSON.stringify(a.friend) === JSON.stringify(b.friend)
);
