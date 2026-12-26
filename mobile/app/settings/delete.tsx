import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { call } from '~/lib/api.ts';
import { useQuery } from '~/lib/query.ts';
import { useMe, useSession } from '~/lib/session.tsx';
import { FormError, TextLink } from '~/ui/account/parts.tsx';
import { QueryState } from '~/ui/account/query-state.tsx';
import { useAction } from '~/ui/account/use-action.ts';
import { Button } from '~/ui/button.tsx';
import { Card } from '~/ui/card.tsx';
import { Field } from '~/ui/field.tsx';
import { Header, Screen } from '~/ui/screen.tsx';
import { Text } from '~/ui/text.tsx';
import { toast } from '~/ui/toast.tsx';

function List({ title, items }: { title: string; items: string[] }) {
	return (
		<View style={{ gap: 4 }}>
			<Text size="label" accessibilityRole="header">
				{title}
			</Text>
			{items.map((item) => (
				<View key={item} style={{ flexDirection: 'row', gap: 8 }}>
					<Text tone="mutedText" accessible={false}>
						•
					</Text>
					<Text tone="mutedText" style={{ flex: 1 }}>
						{item}
					</Text>
				</View>
			))}
		</View>
	);
}

export default function Delete() {
	const me = useMe();
	const { leave } = useSession();
	const account = useQuery('accountSecurity', undefined, { every: 60_000 });
	const [username, setUsername] = useState('');
	const [password, setPassword] = useState('');
	const { run, busy, fieldError, formError } = useAction('username', 'password');
	const data = account.data;
	const ready = !!username.trim() && (!data?.hasPassword || !!password);

	const remove = () =>
		run(async () => {
			if (!ready) return;
			await call('deleteAccount', { username, password: password || undefined });
			toast('Your account is deleted');
			await leave();
		});

	return (
		<Screen header={<Header title="Delete account" />}>
			{!data ? (
				<QueryState error={account.error} retry={account.refresh} />
			) : data.isAdmin ? (
				<Card description="Admin accounts can't be deleted here. Take yours off the admin list first" />
			) : (
				<>
					<Text tone="mutedText">This can't be undone</Text>
					<Card>
						<List
							title="Deleted right away"
							items={[
								'Your name, email, picture, password and sign-ins on every device',
								'Your direct messages and photos: the whole conversations, so your friends lose them too',
								'Your friends, friend requests and block list',
								'Rooms you created that are still open'
							]}
						/>
						<List
							title="Kept"
							items={[
								'Reports you sent, and reports about you with the messages they are about',
								`@${me.username}, for 30 days, so nobody can pose as you. You can't use it either`,
								'What you wrote in rooms, on the screens of people who are still there'
							]}
						/>
					</Card>
					{data.canDelete ? (
						<Card>
							<Field
								label={`Type @${me.username} to confirm`}
								value={username}
								onChangeText={setUsername}
								error={fieldError('username')}
								autoCapitalize="none"
								autoCorrect={false}
								autoComplete="off"
							/>
							{data.hasPassword && (
								<>
									<Field
										label="Password"
										password
										value={password}
										onChangeText={setPassword}
										error={fieldError('password')}
										maxLength={128}
										autoComplete="current-password"
										textContentType="password"
										returnKeyType="done"
									/>
									<TextLink title="Forgot it?" onPress={() => router.push('/settings/password')} />
								</>
							)}
							<FormError message={formError} />
							<Button
								variant="destructive"
								title="Delete account"
								onPress={() => void remove()}
								loading={busy !== null}
								disabled={!ready}
							/>
						</Card>
					) : (
						<Card description="You signed in more than a day ago. To make sure it's you, sign in again, then come back here.">
							<Button
								variant="secondary"
								title="Sign in again"
								onPress={() => void run(leave)}
								loading={busy !== null}
							/>
						</Card>
					)}
				</>
			)}
		</Screen>
	);
}
