import { useState } from 'react';
import { call } from '~/lib/api.ts';
import { useSession } from '~/lib/session.tsx';
import { AuthScreen, FormError, TextLink } from '~/ui/account/parts.tsx';
import { useAction } from '~/ui/account/use-action.ts';
import { Button } from '~/ui/button.tsx';
import { Field } from '~/ui/field.tsx';

export default function Welcome() {
	const { reloadMe, leave } = useSession();
	const [username, setUsername] = useState('');
	const { run, busy, fieldError, formError } = useAction('username');

	const save = () =>
		run(async () => {
			if (!username.trim()) return;
			await call('setUsername', { username });
			await reloadMe();
		}, 'save');

	return (
		<AuthScreen
			title="Pick a username"
			description="Friends find and add you by it. Use 3–20 letters, numbers or _. You can change it later under You."
		>
			<Field
				label="Username"
				value={username}
				onChangeText={setUsername}
				error={fieldError('username')}
				maxLength={21}
				autoCapitalize="none"
				autoCorrect={false}
				autoComplete="username-new"
				textContentType="username"
				returnKeyType="done"
				onSubmitEditing={() => void save()}
				autoFocus
			/>
			<FormError message={formError} />
			<Button
				title="Continue"
				onPress={() => void save()}
				loading={busy === 'save'}
				disabled={!username.trim()}
			/>
			<TextLink title="Wrong account? Sign out" onPress={() => void run(leave, 'out')} />
		</AuthScreen>
	);
}
