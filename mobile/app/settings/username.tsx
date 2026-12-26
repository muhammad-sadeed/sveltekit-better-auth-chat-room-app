import { router } from 'expo-router';
import { useState } from 'react';
import { call } from '~/lib/api.ts';
import { useMe, useSession } from '~/lib/session.tsx';
import { FormError } from '~/ui/account/parts.tsx';
import { useAction } from '~/ui/account/use-action.ts';
import { Button } from '~/ui/button.tsx';
import { Card } from '~/ui/card.tsx';
import { Field } from '~/ui/field.tsx';
import { Header, Screen } from '~/ui/screen.tsx';
import { toast } from '~/ui/toast.tsx';

export default function Username() {
	const me = useMe();
	const { reloadMe } = useSession();
	const [username, setUsername] = useState(me.username ?? '');
	const { run, busy, fieldError, formError } = useAction('username');

	const save = () =>
		run(async () => {
			if (!username.trim()) return;
			const result = (await call('changeUsername', { username })) as {
				username: string;
				unchanged?: boolean;
			};
			await reloadMe();
			if (!result.unchanged) toast(`Username changed to @${result.username}`);
			router.back();
		});

	return (
		<Screen header={<Header title="Username" />}>
			<Card description={`You're @${me.username}`}>
				<Field
					label="New username"
					value={username}
					onChangeText={setUsername}
					error={fieldError('username')}
					hint="3–20 letters, numbers or _. Your old name stays reserved for you for 30 days."
					maxLength={21}
					autoCapitalize="none"
					autoCorrect={false}
					autoComplete="off"
					returnKeyType="done"
					onSubmitEditing={() => void save()}
				/>
				<FormError message={formError} />
				<Button
					title="Save"
					onPress={() => void save()}
					loading={busy !== null}
					disabled={!username.trim()}
				/>
			</Card>
		</Screen>
	);
}
