import { call, errorText } from '~/lib/api.ts';
import { reload, useQuery } from '~/lib/query.ts';
import { QueryState } from '~/ui/account/query-state.tsx';
import { useAction } from '~/ui/account/use-action.ts';
import { Button } from '~/ui/button.tsx';
import { Card, Row } from '~/ui/card.tsx';
import { Header, Screen } from '~/ui/screen.tsx';
import { Text } from '~/ui/text.tsx';
import { toast } from '~/ui/toast.tsx';

const DAY = 24 * 3600_000;
/** The server notes activity at most once a day, so nothing finer is known. */
function lastActive(ts: number) {
	const days = Math.floor((Date.now() - ts) / DAY);
	if (days < 1) return 'Active in the last day';
	return `Active about ${days} ${days === 1 ? 'day' : 'days'} ago`;
}
const date = (ts: number) =>
	new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export default function Devices() {
	const { data, error, refresh } = useQuery('accountSecurity', undefined, { every: 60_000 });
	const { run, busy } = useAction();

	const end = (key: string, job: () => Promise<unknown>, done: string) =>
		run(async () => {
			try {
				await job();
				toast(done);
			} catch (e) {
				toast(errorText(e), { tone: 'error' });
			}
			// Shows what's true now.
			await reload('accountSecurity');
		}, key);

	return (
		<Screen header={<Header title="Signed-in devices" />}>
			<Text tone="mutedText">If you don't recognize one, sign it out and change your password</Text>
			{!data ? (
				<QueryState error={error} retry={refresh} />
			) : (
				<>
					<Card flush>
						{data.devices.map((d) => (
							<Row
								key={d.id}
								title={<Text size="label">{d.name}</Text>}
								subtitle={`${d.current ? 'This device' : lastActive(d.active)} · signed in ${date(d.signedIn)}`}
								right={
									d.current ? null : (
										<Button
											small
											variant="secondary"
											title="Sign out"
											accessibilityLabel={`Sign out ${d.name}, signed in ${date(d.signedIn)}`}
											loading={busy === d.id}
											disabled={busy !== null}
											onPress={() =>
												void end(d.id, () => call('signOutDevice', d.id), `${d.name} is signed out`)
											}
										/>
									)
								}
							/>
						))}
					</Card>
					{data.devices.length > 1 && (
						<Button
							variant="secondary"
							title="Sign out all other devices"
							loading={busy === 'all'}
							disabled={busy !== null}
							onPress={() =>
								void end('all', () => call('signOutOthers'), 'Your other devices are signed out')
							}
						/>
					)}
				</>
			)}
		</Screen>
	);
}
