import { Image } from 'expo-image';
import { ImageOff } from 'lucide-react-native';
import { memo } from 'react';
import { ActivityIndicator, Pressable, View, useWindowDimensions } from 'react-native';
import { fitWidth } from '#src/chat/image.ts';
import type { Reaction } from '#src/chat/protocol.ts';
import type { ChatMessage, Room } from '~/lib/room.ts';
import { Bubble, MessageRow } from '../chat/bubble.tsx';
import { DaySeparator } from '../chat/day-separator.tsx';
import { MessageText, linksIn, openLink } from '../chat/message-text.tsx';
import { Quote } from '../chat/quote.tsx';
import { ReactionChips } from '../chat/reaction-chips.tsx';
import { Text } from '../text.tsx';
import { useTheme } from '../theme.tsx';

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export type RoomHandlers = {
	/** Press and hold. */
	menu: (m: ChatMessage) => void;
	reply: (m: ChatMessage) => void;
	react: (id: string, emoji: Reaction) => void;
	jump: (key: string) => void;
	view: (url: string) => void;
	person: (name: string) => void;
};

type Props = {
	m: ChatMessage;
	/** My own copy of what it replies to. */
	quote?: ChatMessage;
	first: boolean;
	day: string | null;
	/** Mentions me or answers me. */
	marked: boolean;
	/** The first one that came while I was away. */
	unread: boolean;
	flashed: boolean;
	room: Room;
	handlers: RoomHandlers;
};

export const RoomMessage = memo(function RoomMessage(props: Props) {
	const { m, quote, first, day, marked, unread, flashed, room, handlers } = props;
	const { c } = useTheme();
	const { width } = useWindowDimensions();
	const at = time.format(m.ts);
	const who = m.mine ? 'You' : m.name;
	const said = `${marked ? 'For you. ' : ''}${who}, ${at}${m.relayed ? ', earlier' : ''}`;
	const menu = () => handlers.menu(m);
	const actions = [
		{ label: 'Reply', run: () => handlers.reply(m) },
		...linksIn(m.text)
			.slice(0, 3)
			.map((url) => ({ label: `Open ${url.slice(0, 60)}`, run: () => openLink(url) }))
	];
	// Relayed names are hearsay: that person may never have been here.
	const tappable = !m.relayed && m.name.startsWith('@') && m.name !== room.data.me.name;
	return (
		<View>
			{day && <DaySeparator label={day} />}
			{unread && (
				<View
					accessible
					accessibilityRole="header"
					style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12 }}
				>
					<View style={{ flex: 1, height: 1, backgroundColor: c.input }} />
					<Text size="small" tone="mutedText">
						New messages
					</Text>
					<View style={{ flex: 1, height: 1, backgroundColor: c.input }} />
				</View>
			)}
			<MessageRow mine={m.mine} first={first} flashed={flashed}>
				{first && (
					<View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 4, maxWidth: '100%' }}>
						{!m.mine && (
							<Pressable
								accessibilityRole={tappable ? 'button' : 'text'}
								accessibilityLabel={tappable ? `${m.name}, options` : m.name}
								disabled={!tappable}
								hitSlop={12}
								onPress={() => handlers.person(m.name)}
								style={{ flexShrink: 1 }}
							>
								<Text size="small" numberOfLines={1}>
									{m.name}
								</Text>
							</Pressable>
						)}
						<Text size="small" tone="mutedText">
							{at}
							{m.relayed ? ' · earlier' : ''}
						</Text>
					</View>
				)}
				{m.re && (
					<Quote
						author={quote ? (quote.mine ? 'You' : quote.name) : undefined}
						text={quote?.text}
						photo={!!quote?.image}
						relayed={quote?.relayed}
						onPress={quote && (() => handlers.jump(quote.key))}
					/>
				)}
				{m.image ? (
					<Bubble
						mine={m.mine}
						mention={marked}
						bare
						label={`${said}: picture${m.pending ? ', sending' : ''}`}
						onPress={m.image.url ? () => handlers.view(m.image!.url) : undefined}
						onMenu={m.pending ? undefined : menu}
						actions={m.pending ? [] : actions}
					>
						<View
							style={{
								width: Math.min(fitWidth(m.image.w, m.image.h), width * 0.78),
								aspectRatio: m.image.w / m.image.h,
								alignItems: 'center',
								justifyContent: 'center'
							}}
						>
							{m.image.url ? (
								<Image
									source={{ uri: m.image.url }}
									recyclingKey={m.key}
									contentFit="cover"
									accessible={false}
									style={{ position: 'absolute', inset: 0, opacity: m.pending ? 0.6 : 1 }}
								/>
							) : (
								<ImageOff size={24} color={c.mutedText} />
							)}
							{m.pending && <ActivityIndicator color={c.foreground} />}
						</View>
					</Bubble>
				) : (
					<Bubble
						mine={m.mine}
						mention={marked}
						label={`${said}: ${m.text.slice(0, 1000)}`}
						onMenu={menu}
						actions={actions}
					>
						<MessageText text={m.text} mine={m.mine} mentions onLongPress={menu} />
					</Bubble>
				)}
				{m.reactions && (
					<ReactionChips
						reactions={m.reactions}
						name={(id) => room.peers[id]?.name ?? 'Someone'}
						onReact={(emoji) => handlers.react(m.id, emoji)}
					/>
				)}
			</MessageRow>
		</View>
	);
});
