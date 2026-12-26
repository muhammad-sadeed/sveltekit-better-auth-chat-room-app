import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import {
	Ban,
	Camera,
	EllipsisVertical,
	Flag,
	Image as ImageIcon,
	MessagesSquare,
	Phone,
	UserX
} from 'lucide-react-native';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
	type ReactNode
} from 'react';
import { AppState, View } from 'react-native';
import {
	DM_KEEP,
	PHOTO_KEEP,
	addOlder,
	joinThread,
	type DmHistory,
	type DmMessage
} from '#src/chat/dm.ts';
import { friendArrival } from '#src/notify-pure.ts';
import { REACTIONS, setReaction, type Reaction } from '#src/chat/protocol.ts';
import { ApiError, call, errorText } from '~/lib/api.ts';
import { useCall } from '~/lib/call.ts';
import { pickPhotos, preparePhoto } from '~/lib/dm-photo.ts';
import { outbox } from '~/lib/dm-send.ts';
import { dmRows, findMessage, presence, validUsername, type DmRow } from '~/lib/dm-view.ts';
import { poke, pollEvery, useInboxConnected } from '~/lib/inbox.ts';
import { patch, refresh, reload, useQuery } from '~/lib/query.ts';
import type { Thread } from '~/lib/types.ts';
import { play } from '~/lib/sounds.ts';
import { setOpenChat } from '~/modules/burble-native/index.ts';
import { Avatar } from '~/ui/avatar.tsx';
import { Backdrop } from '~/ui/backdrop.tsx';
import { IconButton } from '~/ui/button.tsx';
import { Empty, Row } from '~/ui/card.tsx';
import { ChatBody, Composer, type ComposerHandle } from '~/ui/chat/composer.tsx';
import { DmMessageRow, photoSource, type DmHandlers } from '~/ui/chat/dm-message.tsx';
import { later } from '~/ui/chat/later.ts';
import { MessageList, type MessageListHandle } from '~/ui/chat/message-list.tsx';
import { MessageMenu, type MessageMenuOptions } from '~/ui/chat/message-menu.tsx';
import { PhotoViewer } from '~/ui/chat/photo-viewer.tsx';
import { ReportSheet, type ReportTarget } from '~/ui/chat/report-sheet.tsx';
import { Header } from '~/ui/screen.tsx';
import { Sheet } from '~/ui/sheet.tsx';
import { Text } from '~/ui/text.tsx';
import { useTheme } from '~/ui/theme.tsx';
import { toast } from '~/ui/toast.tsx';

const toFriends = () => router.dismissTo('/friends');

export default function DmScreen() {
	const params = useLocalSearchParams<{ username: string }>();
	// From a link or a notification: anyone can make one.
	const username = validUsername(params.username);
	if (!username)
		return (
			<Page>
				<Empty
					icon={UserX}
					title="No such chat"
					action={{ label: 'Back to friends', onPress: toFriends }}
				/>
			</Page>
		);
	return <Chat key={username} username={username} />;
}

function Page({ header, children }: { header?: ReactNode; children: ReactNode }) {
	const { c } = useTheme();
	return (
		<View style={{ flex: 1, backgroundColor: c.background }}>
			<Backdrop />
			{header ?? <Header title="Chat" />}
			{children}
		</View>
	);
}

/** The thread, joined with the older pages scrolled to. */
function useThread(username: string) {
	const connected = useInboxConnected();
	const [gone, setGone] = useState(false);
	const [slow, setSlow] = useState(false);
	const thread = useQuery('dmThread', username, {
		every: slow ? 15_000 : pollEvery(connected, 3000, 10_000),
		// Not friends won't fix itself.
		on: !gone
	});
	const status = thread.error?.status;
	if ((status === 404) !== gone) setGone(status === 404);
	if ((status === 429) !== slow) setSlow(status === 429);

	const [history, setHistory] = useState<DmHistory | null>(null);
	const [joined, setJoined] = useState<Thread>();
	if (thread.data && thread.data !== joined) {
		setJoined(thread.data);
		setHistory(joinThread(history, username, thread.data));
	}

	const [older, setOlder] = useState<'idle' | 'loading' | 'failed'>('idle');
	const loading = useRef(false);
	const loadOlder = useCallback(async () => {
		const first = history?.list[0];
		if (!history?.more || !first || loading.current) return;
		loading.current = true;
		setOlder('loading');
		try {
			const page = await call('dmOlder', { username, before: { ts: first.ts, id: first.id } });
			setHistory((h) => h && addOlder(h, username, first.id, page));
			setOlder('idle');
		} catch {
			setOlder('failed');
		}
		loading.current = false;
	}, [history, username]);

	/** Shows a change of mine at once, on old messages too. */
	const change = useCallback(
		(id: string, fn: (m: DmMessage) => DmMessage) => {
			const each = (list: DmMessage[]) => list.map((m) => (m.id === id ? fn(m) : m));
			setHistory((h) => h && { ...h, list: each(h.list) });
			patch('dmThread', username, (t) => ({ ...t, messages: each(t.messages) }));
		},
		[username]
	);

	return { thread, history, older, loadOlder, change };
}

/** Its notifications are cleared and held back while the chat is in front. */
function useOpenChat(username: string) {
	useFocusEffect(
		useCallback(() => {
			const tag = (state: unknown) => setOpenChat(state === 'active' ? `dm:${username}` : null);
			tag(AppState.currentState);
			const sub = AppState.addEventListener('change', tag);
			return () => {
				sub.remove();
				setOpenChat(null);
			};
		}, [username])
	);
}

function Chat({ username }: { username: string }) {
	const { thread, history, older, loadOlder, change } = useThread(username);
	const pending = useSyncExternalStore(outbox.subscribe, () => outbox.get(username));
	const calls = useCall();
	const [replyTo, setReplyTo] = useState<string>();
	const [menuFor, setMenuFor] = useState<string>();
	const [viewing, setViewing] = useState<DmMessage>();
	const [report, setReport] = useState<ReportTarget | null>(null);
	const [options, setOptions] = useState(false);
	const [attach, setAttach] = useState(false);
	const [wanted, setWanted] = useState<string>();
	const list = useRef<MessageListHandle>(null);
	const composer = useRef<ComposerHandle>(null);
	useOpenChat(username);
	// A remembered "not friends" would stop the polling for good: always ask on opening.
	useEffect(() => void refresh('dmThread', username), [username]);

	// This fetch marked their messages read: poke them so "Seen" shows now. Once per marker.
	const readPoke = thread.data?.readPoke;
	const poked = useRef(0);
	useEffect(() => {
		if (!readPoke || readPoke.at <= poked.current) return;
		poked.current = readPoke.at;
		poke(readPoke.inbox, 'dm');
		void refresh('friends');
	}, [readPoke]);

	// A pop when their message lands in the open chat (the toast skips this one).
	const heard = useRef<Parameters<typeof friendArrival>[0]>(null);
	const messages = thread.data?.messages;
	useEffect(() => {
		if (!messages) return;
		const next = friendArrival(
			heard.current,
			username,
			messages.filter((m) => !m.deleted)
		);
		heard.current = next.seen;
		if (next.fresh) play('message');
	}, [messages, username]);

	const gone = thread.error?.status === 404;
	useEffect(() => {
		if (gone) void refresh('friends');
	}, [gone]);

	const seenUpTo = thread.data?.seenUpTo ?? 0;
	const rows = useMemo(
		() => (history ? dmRows(history, pending, seenUpTo) : []),
		[history, pending, seenUpTo]
	);

	// Jumping to a quoted message loads pages until it's there.
	useEffect(() => {
		if (!wanted || !history) return;
		if (history.list.some((m) => m.id === wanted)) {
			list.current?.jumpTo(wanted);
			setWanted(undefined);
		} else if (history.more && older !== 'failed') void loadOlder();
		else setWanted(undefined);
	}, [wanted, history, older, loadOlder, rows]);

	const react = useCallback(
		async (m: DmMessage, emoji: Reaction, on: boolean) => {
			change(m.id, (x) => ({ ...x, reactions: setReaction(x.reactions, '', emoji, on) }));
			try {
				const { inbox } = await call('reactDm', { username, id: m.id, emoji, on });
				poke(inbox, 'dm');
			} catch (e) {
				change(m.id, (x) => ({ ...x, reactions: setReaction(x.reactions, '', emoji, !on) }));
				toast("Couldn't react to that message", { description: errorText(e), tone: 'error' });
			}
			void reload('dmThread', username);
		},
		[change, username]
	);

	async function remove(m: DmMessage) {
		try {
			const { inbox } = await call('deleteDm', { username, id: m.id });
			change(m.id, ({ id, mine, ts }) => ({ id, mine, ts, text: '', deleted: true }));
			poke(inbox, 'dm');
		} catch (e) {
			toast("Couldn't delete that message", { description: errorText(e), tone: 'error' });
		}
		void reload('dmThread', username);
	}

	// One object for good: a new one would render every row again.
	const handlers = useMemo<DmHandlers>(
		() => ({
			menu: (row) => setMenuFor(row.key),
			reply: (row) => {
				setReplyTo(row.key);
				composer.current?.focus();
			},
			react: (m, emoji, on) => void react(m, emoji, on),
			retry: (row) => void outbox.retry(username, row.key),
			jump: setWanted,
			view: setViewing
		}),
		[react, username]
	);

	const friend = thread.data?.friend;
	const name = friend?.name ?? `@${username}`;
	const renderRow = useCallback(
		(row: DmRow, flashed: boolean) => (
			<DmMessageRow row={row} friend={name} flashed={flashed} handlers={handlers} />
		),
		[name, handlers]
	);

	function send(text: string) {
		void outbox.add(username, { text, re: target?.id });
		setReplyTo(undefined);
		list.current?.toBottom();
	}

	async function photos(from: 'library' | 'camera') {
		setAttach(false);
		// Taken once for the batch, so a reply picked meanwhile is left alone.
		let re = target?.id;
		const picked = replyTo;
		try {
			for (const asset of await pickPhotos(from)) {
				try {
					void outbox.add(username, { photo: await preparePhoto(asset), re });
					// Only now: cancelling the picker keeps the reply.
					if (re) setReplyTo((now) => (now === picked ? undefined : now));
					re = undefined;
					list.current?.toBottom();
				} catch (e) {
					toast(e instanceof Error ? e.message : "Couldn't read that image", { tone: 'error' });
				}
			}
		} catch (e) {
			toast(e instanceof Error ? e.message : "Couldn't open your photos", { tone: 'error' });
		}
	}

	const target = history ? findMessage(history, replyTo) : undefined;
	const menuRow = rows.find((r) => r.key === menuFor);
	const menu = useMemo<MessageMenuOptions | null>(() => {
		if (!menuRow) return null;
		const { message: m, pending } = menuRow;
		if (m.deleted) return null;
		const copy = m.photo ? undefined : m.text;
		const preview = m.photo ? 'Photo' : m.text;
		if (pending)
			return pending.failed
				? {
						preview,
						copy,
						onDelete: () => outbox.remove(username, pending.key),
						deleteLabel: 'Discard'
					}
				: copy
					? { preview, copy }
					: null;
		return {
			preview,
			copy,
			onReact: (emoji, on) => void react(m, emoji, on),
			reacted: REACTIONS.filter((e) => m.reactions?.[e]?.includes('')),
			onReply: () => handlers.reply(menuRow),
			...(m.mine
				? { onDelete: () => void remove(m), deleteLabel: 'Delete for both' }
				: { onReport: () => setReport({ kind: 'message', messageId: m.id, username }) })
		};
	}, [menuRow, react, handlers, username]);

	const header = (
		<Header
			title={
				<View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
					<Avatar name={name} image={friend?.image} online={friend?.online} size={36} />
					<View style={{ flex: 1 }}>
						<Text size="heading" numberOfLines={1} accessibilityRole="header">
							{name}
						</Text>
						{friend && (
							<Text size="small" tone="mutedText" numberOfLines={1}>
								@{username} · {presence(friend)}
							</Text>
						)}
					</View>
				</View>
			}
			right={
				friend &&
				!gone && (
					<>
						<IconButton icon={Phone} label={`Call ${name}`} onPress={() => calls.start(username)} />
						<IconButton
							icon={EllipsisVertical}
							label={`Options for @${username}`}
							onPress={() => setOptions(true)}
						/>
					</>
				)
			}
		/>
	);

	// One for every state: a block turns the chat into "not friends" while the sheet is open.
	const reporting = (
		<ReportSheet target={report} onClose={() => setReport(null)} onBlocked={toFriends} />
	);
	const withSheet = (page: ReactNode) => (
		<>
			{page}
			{reporting}
		</>
	);

	// What was typed and not sent stays copyable when the chat is gone.
	if (gone)
		return withSheet(
			<Page header={header}>
				<View style={{ flex: 1, justifyContent: 'center' }}>
					<Empty
						icon={UserX}
						title={`You're not friends with @${username}`}
						description="Add them from your friends list to send messages."
						action={{ label: 'Back to friends', onPress: toFriends }}
					/>
					{pending.map((p) => (
						<Text key={p.key} selectable size="small" style={{ paddingHorizontal: 24 }}>
							{p.photo ? 'Photo not sent' : `Not sent: ${p.text}`}
						</Text>
					))}
				</View>
			</Page>
		);

	if (!history)
		return withSheet(
			<Page header={header}>
				<View style={{ flex: 1, justifyContent: 'center' }}>
					{thread.error ? (
						<Empty
							title="Couldn't load messages"
							description={errorText(thread.error)}
							action={{ label: 'Try again', onPress: thread.refresh }}
						/>
					) : (
						<Empty loading />
					)}
				</View>
			</Page>
		);

	const offline = thread.error instanceof ApiError;
	const viewed = viewing?.photo ? photoSource(viewing.photo) : null;
	return withSheet(
		<Page header={header}>
			<ChatBody>
				{offline && (
					<Text
						size="small"
						tone="mutedText"
						accessibilityLiveRegion="polite"
						style={{ textAlign: 'center', padding: 4 }}
					>
						{errorText(thread.error)}
					</Text>
				)}
				<MessageList
					ref={list}
					items={rows}
					keyOf={rowKey}
					isMine={isMine}
					renderItem={renderRow}
					onOlder={() => void loadOlder()}
					older={
						older === 'loading'
							? 'loading'
							: older === 'failed'
								? 'failed'
								: history.more
									? 'more'
									: 'none'
					}
					startText={
						history.list.length >= DM_KEEP
							? `Only the last ${DM_KEEP.toLocaleString()} messages are kept`
							: `The start of your chat with ${name}`
					}
					empty={
						<Empty
							icon={MessagesSquare}
							title="No messages yet"
							description={`The last ${DM_KEEP.toLocaleString()} messages and ${PHOTO_KEEP} photos are kept.`}
						/>
					}
				/>
				<Composer
					ref={composer}
					draftKey={`dm:${username}`}
					placeholder={`Message @${username}`}
					onSend={send}
					onPhoto={() => setAttach(true)}
					reply={
						target
							? {
									title: `Replying to ${target.mine ? 'yourself' : name}`,
									text: target.photo ? 'Photo' : target.text
								}
							: null
					}
					onCancelReply={() => setReplyTo(undefined)}
				/>
			</ChatBody>
			<MessageMenu menu={menu} onClose={() => setMenuFor(undefined)} />
			<PhotoViewer source={viewed} onClose={() => setViewing(undefined)} />
			<Sheet open={attach} onClose={() => setAttach(false)}>
				<Row
					icon={ImageIcon}
					title="Choose photos"
					right={null}
					onPress={() => {
						setAttach(false);
						later(() => void photos('library'));
					}}
				/>
				<Row
					icon={Camera}
					title="Take a photo"
					right={null}
					onPress={() => {
						setAttach(false);
						later(() => void photos('camera'));
					}}
				/>
			</Sheet>
			<Sheet open={options} onClose={() => setOptions(false)} title={`@${username}`}>
				<Row
					icon={Flag}
					title="Report"
					right={null}
					onPress={() => {
						setOptions(false);
						later(() => setReport({ kind: 'user', username }));
					}}
				/>
				<Row
					icon={Ban}
					title="Block"
					right={null}
					onPress={() => {
						setOptions(false);
						later(() => setReport({ kind: 'block', username }));
					}}
				/>
			</Sheet>
		</Page>
	);
}

const rowKey = (r: DmRow) => r.key;
const isMine = (r: DmRow) => r.message.mine;
