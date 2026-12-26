import { Image } from 'expo-image';
import { ImageOff } from 'lucide-react-native';
import { memo, useState } from 'react';
import { ActivityIndicator, View, useWindowDimensions } from 'react-native';
import type { DmMessage } from '#src/chat/dm.ts';
import type { Reaction } from '#src/chat/protocol.ts';
import { absolute, authHeaders } from '~/lib/api.ts';
import { photoSize, sameRow, type DmRow } from '~/lib/dm-view.ts';
import { previews } from '~/lib/dm-send.ts';
import { Text } from '../text.tsx';
import { useTheme } from '../theme.tsx';
import { Bubble, MessageRow } from './bubble.tsx';
import { DaySeparator } from './day-separator.tsx';
import { MessageText, linksIn, openLink } from './message-text.tsx';
import { Quote } from './quote.tsx';
import { ReactionChips } from './reaction-chips.tsx';

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export function photoSource(photo: NonNullable<DmMessage['photo']>) {
	const local = photo.url ?? (photo.id ? previews.get(photo.id) : undefined);
	if (local) return { uri: local };
	if (!photo.id) return null;
	const uri = absolute(`/api/dm-photo/${encodeURIComponent(photo.id)}`)!;
	return { uri, headers: authHeaders(), cacheKey: `dm-${photo.id}` };
}

export type DmHandlers = {
	/** Press and hold. */
	menu: (row: DmRow) => void;
	reply: (row: DmRow) => void;
	react: (m: DmMessage, emoji: Reaction, on: boolean) => void;
	retry: (row: DmRow) => void;
	jump: (id: string) => void;
	view: (m: DmMessage) => void;
};

type Props = { row: DmRow; friend: string; flashed: boolean; handlers: DmHandlers };

export const DmMessageRow = memo(
	function DmMessageRow({ row, friend, flashed, handlers }: Props) {
		const { c } = useTheme();
		const { message: m, quote, pending } = row;
		const who = m.mine ? 'You' : friend;
		const at = time.format(m.ts);
		const menu = () => handlers.menu(row);
		const failed = pending?.failed;
		return (
			<View>
				{row.day && <DaySeparator label={row.day} />}
				<MessageRow mine={m.mine} first={row.first} author={friend} time={at} flashed={flashed}>
					{m.re && (
						<Quote
							author={quote ? (quote.mine ? 'You' : friend) : undefined}
							text={quote?.text}
							photo={!!quote?.photo}
							onPress={() => handlers.jump(m.re!)}
						/>
					)}
					{m.deleted ? (
						<Bubble mine={m.mine} dashed label={`${who}, ${at}: message deleted`}>
							<Text size="small" tone="mutedText">
								Message deleted
							</Text>
						</Bubble>
					) : m.photo ? (
						<Photo row={row} who={who} at={at} handlers={handlers} />
					) : (
						<Bubble
							mine={m.mine}
							label={`${who}, ${at}: ${m.text}${failed ? ', not sent' : ''}`}
							onPress={failed ? () => handlers.retry(row) : undefined}
							onMenu={menu}
							actions={[
								...(pending ? [] : [{ label: 'Reply', run: () => handlers.reply(row) }]),
								...linksIn(m.text)
									.slice(0, 3)
									.map((url, i) => ({ label: `Open link ${i + 1}`, run: () => openLink(url) }))
							]}
						>
							<MessageText text={m.text} mine={m.mine} onLongPress={menu} />
						</Bubble>
					)}
					{m.reactions && !m.deleted && (
						<ReactionChips
							reactions={m.reactions}
							name={() => friend}
							onReact={(emoji, on) => handlers.react(m, emoji, on)}
						/>
					)}
					{failed ? (
						<Text size="small" tone="destructive" onPress={() => handlers.retry(row)}>
							Not sent. Tap the message to retry
						</Text>
					) : (
						row.receipt && (
							<Text size="small" style={{ color: c.mutedText, paddingHorizontal: 4 }}>
								{row.receipt}
							</Text>
						)
					)}
				</MessageRow>
			</View>
		);
	},
	(a, b) =>
		a.flashed === b.flashed &&
		a.friend === b.friend &&
		a.handlers === b.handlers &&
		sameRow(a.row, b.row)
);

function Photo({
	row,
	who,
	at,
	handlers
}: {
	row: DmRow;
	who: string;
	at: string;
	handlers: DmHandlers;
}) {
	const { c } = useTheme();
	const { width } = useWindowDimensions();
	const [broken, setBroken] = useState(false);
	const { message: m, pending } = row;
	const photo = m.photo!;
	const source = photoSource(photo);
	const menu = () => handlers.menu(row);
	const actions = pending ? [] : [{ label: 'Reply', run: () => handlers.reply(row) }];

	if (!source || broken)
		return (
			<Bubble
				mine={m.mine}
				dashed
				label={`${who}, ${at}: ${source ? "couldn't load this photo, try again" : 'photo no longer available'}`}
				onPress={source ? () => setBroken(false) : undefined}
				onMenu={menu}
				actions={actions}
			>
				<View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
					<ImageOff size={16} color={c.mutedText} />
					<Text size="small" tone="mutedText" style={{ flexShrink: 1 }}>
						{source ? "Couldn't load this photo. Try again" : 'Photo no longer available'}
					</Text>
				</View>
			</Bubble>
		);
	const size = photoSize(photo.w, photo.h, Math.round(width * 0.72));
	return (
		<Bubble
			mine={m.mine}
			bare
			label={`${who}, ${at}: photo${pending?.failed ? ', not sent' : ''}`}
			onPress={pending?.failed ? () => handlers.retry(row) : () => handlers.view(m)}
			onMenu={menu}
			actions={actions}
		>
			<Image
				source={source}
				recyclingKey={row.key}
				cachePolicy="memory-disk"
				contentFit="cover"
				onError={() => setBroken(true)}
				style={{ ...size, opacity: pending ? 0.6 : 1 }}
			/>
			{pending && !pending.failed && (
				<ActivityIndicator
					color={c.foreground}
					accessibilityLabel="Sending"
					style={{ position: 'absolute', right: 8, bottom: 8 }}
				/>
			)}
		</Bubble>
	);
}
