import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { badge } from '#src/chat/dm.ts';
import { useQuery } from '~/lib/query.ts';
import { Avatar } from '~/ui/avatar.tsx';
import { Badge, Card, Row } from '~/ui/card.tsx';
import { Text } from '~/ui/text.tsx';
import { useTheme } from '~/ui/theme.tsx';
import { QueryState } from './query-state.tsx';

function ago(ts: number) {
	const min = Math.floor((Date.now() - ts) / 60_000);
	if (min < 1) return 'now';
	if (min < 60) return `${min}m`;
	if (min < 24 * 60) return `${Math.floor(min / 60)}h`;
	return `${Math.floor(min / (24 * 60))}d`;
}

/** The 5 newest conversations; friends with no messages yet aren't listed. */
export function RecentChats() {
	const { c } = useTheme();
	const { data, error, refresh } = useQuery('friends', undefined, { every: 10_000 });
	const recent = data?.friends
		.filter((f) => f.last)
		.sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0))
		.slice(0, 5);
	const friends = () => router.push('/friends');
	return (
		<Card flush>
			<View
				style={{
					flexDirection: 'row',
					flexWrap: 'wrap',
					alignItems: 'center',
					justifyContent: 'space-between',
					gap: 8,
					paddingHorizontal: 16,
					paddingVertical: 12,
					borderBottomWidth: 1,
					borderBottomColor: c.border
				}}
			>
				<Text size="label" accessibilityRole="header">
					Recent chats
				</Text>
				<Pressable
					accessibilityRole="link"
					accessibilityLabel="All friends"
					hitSlop={12}
					onPress={friends}
				>
					<Text size="small" tone="mutedText">
						All friends
					</Text>
				</Pressable>
			</View>
			{!recent ? (
				<QueryState error={error} retry={refresh} />
			) : !recent.length ? (
				<View style={{ alignItems: 'center', gap: 4, paddingHorizontal: 16, paddingVertical: 24 }}>
					<Text size="label">No chats yet</Text>
					<Text size="small" tone="mutedText" style={{ textAlign: 'center' }}>
						Messages with your friends show up here.
					</Text>
					<Pressable accessibilityRole="link" hitSlop={12} onPress={friends}>
						<Text size="small" style={{ textDecorationLine: 'underline' }}>
							Find friends
						</Text>
					</Pressable>
				</View>
			) : (
				recent.map((f) => {
					const preview = `${f.last?.mine ? 'You: ' : ''}${f.last?.text}`;
					const when = ago(f.last?.ts ?? 0);
					return (
						<Row
							key={f.username}
							label={[
								`Chat with ${f.name}`,
								f.online && 'online',
								f.unread && `${f.unread} unread`,
								preview,
								when
							]
								.filter(Boolean)
								.join(', ')}
							onPress={() => router.push(`/dm/${f.username}`)}
							left={<Avatar name={f.name} image={f.image} online={f.online} />}
							title={
								<View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
									<Text size="label" numberOfLines={1} style={{ flex: 1 }}>
										{f.name}
									</Text>
									<Text size="small" tone="mutedText">
										{when}
									</Text>
								</View>
							}
							subtitle={
								<Text size="small" tone={f.unread ? 'foreground' : 'mutedText'} numberOfLines={1}>
									{preview}
								</Text>
							}
							right={f.unread ? <Badge>{badge(f.unread)}</Badge> : null}
						/>
					);
				})
			)}
		</Card>
	);
}
