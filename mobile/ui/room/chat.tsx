import { useFocusEffect } from 'expo-router';
import { Copy, MessagesSquare, Share2 } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { dayLabel } from '#src/chat/day.ts';
import { REACTIONS, typingLabel } from '#src/chat/protocol.ts';
import { pickPhotos } from '~/lib/dm-photo.ts';
import { formatCode } from '~/lib/last-room.ts';
import type { ChatMessage, Room } from '~/lib/room.ts';
import { play } from '~/lib/sounds.ts';
import { Button } from '../button.tsx';
import { Empty } from '../card.tsx';
import { ChatBody, Composer, type ComposerHandle } from '../chat/composer.tsx';
import { MessageList, type MessageListHandle } from '../chat/message-list.tsx';
import { MessageMenu, type MessageMenuOptions } from '../chat/message-menu.tsx';
import { PhotoViewer } from '../chat/photo-viewer.tsx';
import { Text } from '../text.tsx';
import { toast } from '../toast.tsx';
import { copyCode, invite } from './header.tsx';
import { RoomMessage, type RoomHandlers } from './message-row.tsx';
import { useRoomValue } from './use-room-value.ts';

/** Messages from one sender within this share a header. */
const GROUP_MS = 2 * 60 * 1000;

type Item = {
	m: ChatMessage;
	quote?: ChatMessage;
	first: boolean;
	day: string | null;
	marked: boolean;
	unread: boolean;
};
const keyOf = (item: Item) => item.m.key;
const isMine = (item: Item) => item.m.mine;

/** The last message I had in front of me before leaving the screen or the app. */
function useSeenUpTo(room: Room) {
	const [seen, setSeen] = useState<string>();
	const mark = useCallback(() => setSeen(room.messages.at(-1)?.key), [room]);
	useEffect(() => {
		const sub = AppState.addEventListener('change', (s) => s === 'background' && mark());
		return () => sub.remove();
	}, [mark]);
	useFocusEffect(useCallback(() => mark, [mark]));
	return [seen, () => setSeen(undefined)] as const;
}

/** Its own component, so that someone typing renders only this line. */
function Typing({ room }: { room: Room }) {
	const label = useRoomValue(room, () => typingLabel(room.typingNames));
	// Always takes its line, so the messages don't move when someone starts typing.
	return (
		<Text
			size="small"
			tone="mutedText"
			numberOfLines={1}
			accessibilityLiveRegion="polite"
			style={{ paddingHorizontal: 16 }}
		>
			{label || ' '}
		</Text>
	);
}

function Invitation({ room }: { room: Room }) {
	const gone = useRoomValue(room, () => room.gone);
	return (
		<View style={{ gap: 8, paddingHorizontal: 24 }}>
			<Empty
				icon={MessagesSquare}
				title={gone ? 'No messages' : 'No messages yet'}
				description={
					gone
						? undefined
						: `Share ${formatCode(room.code)} so others can join. Messages go straight between devices and aren't stored.`
				}
			/>
			{!gone && (
				<View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
					<Button
						small
						icon={Share2}
						title="Invite"
						accessibilityLabel="Invite with a link"
						onPress={() => void invite(room.code)}
					/>
					<Button
						small
						variant="secondary"
						icon={Copy}
						title="Copy code"
						onPress={() => void copyCode(room.code)}
					/>
				</View>
			)}
		</View>
	);
}

export function RoomChat({ room, onPerson }: { room: Room; onPerson: (name: string) => void }) {
	const messages = useRoomValue(room, () => room.messages);
	const [seen, clearSeen] = useSeenUpTo(room);
	const [replyKey, setReplyKey] = useState<string>();
	const [menuKey, setMenuKey] = useState<string>();
	const [viewing, setViewing] = useState<string>();
	const list = useRef<MessageListHandle>(null);
	const composer = useRef<ComposerHandle>(null);

	useEffect(() => {
		room.onMessage = () => play('message');
		return () => void (room.onMessage = null);
	}, [room]);

	const items = useMemo(() => {
		const at = seen ? messages.findIndex((m) => m.key === seen) : -1;
		const unread = at < 0 ? -1 : messages.findIndex((m, i) => i > at && !m.mine);
		return messages.map((m, i): Item => {
			const prev = messages[i - 1];
			const day = dayLabel(m.ts, prev?.ts);
			return {
				m,
				quote: room.find(m.re),
				day,
				first:
					!!day ||
					i === unread ||
					!prev ||
					!!m.re || // a reply always says who wrote it
					prev.mine !== m.mine ||
					prev.name !== m.name ||
					prev.relayed !== m.relayed ||
					m.ts - prev.ts > GROUP_MS,
				marked: room.forMe(m),
				unread: i === unread
			};
		});
	}, [messages, seen, room]);

	// One object for good: a new one would render every row again.
	const person = useRef(onPerson);
	useEffect(() => void (person.current = onPerson), [onPerson]);
	const handlers = useMemo<RoomHandlers>(
		() => ({
			menu: (m) => setMenuKey(m.key),
			reply: (m) => {
				setReplyKey(m.key);
				composer.current?.focus();
			},
			react: (id, emoji) => room.react(id, emoji),
			jump: (key) => void list.current?.jumpTo(key),
			view: setViewing,
			person: (name) => person.current(name)
		}),
		[room]
	);
	const renderItem = useCallback(
		(item: Item, flashed: boolean) => (
			<RoomMessage {...item} flashed={flashed} room={room} handlers={handlers} />
		),
		[room, handlers]
	);

	// The target can be trimmed off the list while the bar is open.
	const target = replyKey ? messages.find((m) => m.key === replyKey) : undefined;
	const menuFor = menuKey ? messages.find((m) => m.key === menuKey) : undefined;
	const menu: MessageMenuOptions | null = menuFor
		? {
				preview: menuFor.image ? 'Picture' : menuFor.text,
				copy: menuFor.image ? undefined : menuFor.text,
				onReact: (emoji) => room.react(menuFor.id, emoji),
				reacted: REACTIONS.filter((e) => menuFor.reactions?.[e]?.includes('')),
				onReply: () => handlers.reply(menuFor)
			}
		: null;

	function sent() {
		setReplyKey(undefined);
		clearSeen();
		list.current?.toBottom();
	}

	function send(text: string) {
		room.send(text, target?.id);
		room.setTyping(false);
		sent();
	}

	async function photos() {
		try {
			const assets = await pickPhotos('library');
			if (!assets.length) return;
			// Taken once for the batch, so a reply picked during an upload is left alone.
			let re = target?.id;
			let first = true;
			for (const a of assets) {
				try {
					// Cleared once a picture is in the list: cancelled or unreadable keeps the reply.
					await room.sendImage(a.uri, a.width, a.height, a.mimeType, re, () => {
						if (first) sent();
						first = false;
						re = undefined;
					});
				} catch (e) {
					toast(e instanceof Error ? e.message : "Couldn't send that image", { tone: 'error' });
				}
			}
		} catch (e) {
			toast(e instanceof Error ? e.message : "Couldn't open your photos", { tone: 'error' });
		}
	}

	/** Verified people here, not me and nobody I blocked. */
	function suggest(query: string) {
		const names = Object.values(room.peers)
			.filter((p) => p.verified && p.name !== room.data.me.name && !room.isBlocked(p.name))
			.map((p) => p.name.slice(1));
		const found = [...new Set(names)].filter((n) => n.startsWith(query)).sort();
		// Already typed in full: close.
		return found.length === 1 && found[0] === query ? [] : found;
	}

	return (
		<ChatBody>
			<MessageList
				ref={list}
				items={items}
				keyOf={keyOf}
				isMine={isMine}
				renderItem={renderItem}
				empty={<Invitation room={room} />}
			/>
			<Typing room={room} />
			<Composer
				ref={composer}
				draftKey={`room:${room.code}`}
				placeholder="Message"
				onSend={send}
				onPhoto={() => void photos()}
				onType={(text) => room.setTyping(!!text.trim())}
				suggest={suggest}
				reply={
					target && {
						title: `Replying to ${target.mine ? 'yourself' : target.name}${target.relayed ? ' · earlier' : ''}`,
						text: target.image ? 'Photo' : target.text
					}
				}
				onCancelReply={() => setReplyKey(undefined)}
			/>
			<MessageMenu menu={menu} onClose={() => setMenuKey(undefined)} />
			<PhotoViewer
				source={viewing ? { uri: viewing } : null}
				onClose={() => setViewing(undefined)}
			/>
		</ChatBody>
	);
}
