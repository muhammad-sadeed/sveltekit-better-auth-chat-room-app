import { router } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { View, type TextInput } from 'react-native';
import { call } from '~/lib/api.ts';
import { useSession } from '~/lib/session.tsx';
import { AuthScreen, FormError, openPage, Segmented, TextLink } from '~/ui/account/parts.tsx';
import { Providers } from '~/ui/account/providers.tsx';
import { useAction } from '~/ui/account/use-action.ts';
import { Button } from '~/ui/button.tsx';
import { Field } from '~/ui/field.tsx';
import { Text } from '~/ui/text.tsx';

type Mode = 'in' | 'up';

export default function SignIn() {
	const { enter } = useSession();
	const [mode, setMode] = useState<Mode>('in');
	const [name, setName] = useState('');
	const [email, setEmail] = useState('');
	const [password, setPassword] = useState('');
	const [confirm, setConfirm] = useState('');
	const action = useAction('name', 'email', 'password', 'confirm');
	const { run, busy, fieldError, formError, clear } = action;
	const emailInput = useRef<ComponentRef<typeof TextInput>>(null);
	const passwordInput = useRef<ComponentRef<typeof TextInput>>(null);
	const confirmInput = useRef<ComponentRef<typeof TextInput>>(null);

	const up = mode === 'up';
	const mismatch = up && confirm !== '' && confirm !== password;
	const ready =
		!!email.trim() && !!password && (!up || (!!name.trim() && !!confirm && confirm === password));

	const submit = () =>
		run(async () => {
			if (!ready) return;
			const address = email.trim();
			const answer = up
				? await call('signUp', { name, email: address, password })
				: await call('signIn', { email: address, password });
			if ('token' in answer) return enter(answer.token);
			router.push({ pathname: '/verify', params: { email: address, pending: answer.pending } });
		}, 'submit');

	return (
		<AuthScreen
			title={up ? 'Create an account' : 'Sign in'}
			description={
				up
					? 'Private rooms and messages with your friends'
					: 'Start a room or pick up a conversation'
			}
			below={
				<View style={{ alignItems: 'center', gap: 4 }}>
					<Text size="small" tone="mutedText" style={{ textAlign: 'center' }}>
						By creating an account you agree to the
					</Text>
					<View style={{ flexDirection: 'row', gap: 16 }}>
						<TextLink title="Terms" onPress={() => openPage('/terms')} />
						<TextLink title="Privacy Policy" onPress={() => openPage('/privacy')} />
					</View>
				</View>
			}
		>
			<Segmented<Mode>
				name="tab"
				options={[
					['in', 'Login'],
					['up', 'Sign up']
				]}
				value={mode}
				onChange={(m) => {
					setMode(m);
					setConfirm('');
					clear();
				}}
			/>
			{up && (
				<Field
					label="Name"
					value={name}
					onChangeText={setName}
					error={fieldError('name')}
					placeholder="Your name"
					maxLength={40}
					autoComplete="name"
					textContentType="name"
					returnKeyType="next"
					submitBehavior="submit"
					onSubmitEditing={() => emailInput.current?.focus()}
				/>
			)}
			<Field
				ref={emailInput}
				label="Email"
				value={email}
				onChangeText={setEmail}
				error={fieldError('email')}
				placeholder="m@example.com"
				keyboardType="email-address"
				autoCapitalize="none"
				autoCorrect={false}
				autoComplete="email"
				// `username` is what iPhone's password manager pairs with the password.
				textContentType={up ? 'emailAddress' : 'username'}
				returnKeyType="next"
				submitBehavior="submit"
				onSubmitEditing={() => passwordInput.current?.focus()}
			/>
			<View style={{ gap: 4 }}>
				<Field
					// Autofill reads these once: a new field per mode.
					key={mode}
					ref={passwordInput}
					label="Password"
					password
					value={password}
					onChangeText={setPassword}
					error={fieldError('password')}
					hint={up ? 'At least 8 characters' : undefined}
					autoComplete={up ? 'new-password' : 'current-password'}
					textContentType={up ? 'newPassword' : 'password'}
					returnKeyType={up ? 'next' : 'done'}
					submitBehavior={up ? 'submit' : 'blurAndSubmit'}
					onSubmitEditing={() => (up ? confirmInput.current?.focus() : void submit())}
				/>
				{!up && (
					<View style={{ alignSelf: 'flex-end' }}>
						<TextLink
							title="Forgot password?"
							onPress={() => router.push({ pathname: '/forgot', params: { email: email.trim() } })}
						/>
					</View>
				)}
			</View>
			{up && (
				<Field
					ref={confirmInput}
					label="Confirm password"
					password
					value={confirm}
					onChangeText={setConfirm}
					error={mismatch ? "Passwords don't match" : fieldError('confirm')}
					placeholder="Type it again"
					autoComplete="new-password"
					textContentType="newPassword"
					returnKeyType="done"
					onSubmitEditing={() => void submit()}
				/>
			)}
			<FormError message={formError} />
			<Button
				title={up ? 'Create account' : 'Login'}
				loading={busy === 'submit'}
				disabled={!ready || busy !== null}
				onPress={() => void submit()}
			/>
			<Providers action={action} />
		</AuthScreen>
	);
}
