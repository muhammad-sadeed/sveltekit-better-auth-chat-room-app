import { Ban } from 'lucide-react-native';
import { call, errorText } from '~/lib/api.ts';
import { reload, useQuery } from '~/lib/query.ts';
import type { Person } from '~/lib/types.ts';
import { QueryState } from '~/ui/account/query-state.tsx';
import { useAction } from '~/ui/account/use-action.ts';
import { Avatar } from '~/ui/avatar.tsx';
import { Button } from '~/ui/button.tsx';
import { Card, Empty, Row } from '~/ui/card.tsx';
import { Header, Screen } from '~/ui/screen.tsx';
import { Text } from '~/ui/text.tsx';
import { toast } from '~/ui/toast.tsx';

export default function Blocked() {
	const { data, error, refresh } = useQuery('blockedPeople', undefined);
	const { run, busy } = useAction();

	const unblock = (p: Person) =>
		run(async () => {
			try {
				await call('unblockUser', p.id);
				toast(`Unblocked @${p.username}`);
			} catch (e) {
				toast(errorText(e), { tone: 'error' });
			}
			await reload('blockedPeople');
		}, p.id);

	return (
		<Screen header={<Header title="Blocked people" />}>
			{!data ? (
				<QueryState error={error} retry={refresh} />
			) : !data.length ? (
				<Empty
					icon={Ban}
					description="You haven't blocked anyone. You can from your friends list, a chat or a room"
				/>
			) : (
				<>
					<Text tone="mutedText">Unblocking doesn't make you friends again</Text>
					<Card flush>
						{data.map((p) => (
							<Row
								key={p.id}
								left={<Avatar name={p.name} />}
								title={p.name}
								subtitle={`@${p.username}`}
								right={
									<Button
										small
										variant="secondary"
										title="Unblock"
										accessibilityLabel={`Unblock @${p.username}`}
										loading={busy === p.id}
										disabled={busy !== null}
										onPress={() => void unblock(p)}
									/>
								}
							/>
						))}
					</Card>
				</>
			)}
		</Screen>
	);
}
