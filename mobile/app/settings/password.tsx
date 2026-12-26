import { router } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { Platform, type TextInput } from 'react-native';
import { call } from '~/lib/api.ts';
import { useQuery } from '~/lib/query.ts';
import { useMe } from '~/lib/session.tsx';
import { FormError, TextLink } from '~/ui/account/parts.tsx';
import { QueryState } from '~/ui/account/query-state.tsx';
import { useAction } from '~/ui/account/use-action.ts';
import { Button } from '~/ui/button.tsx';
import { Card } from '~/ui/card.tsx';
import { Field } from '~/ui/field.tsx';
import { Header, Screen } from '~/ui/screen.tsx';
import { Text } from '~/ui/text.tsx';
import { toast } from '~/ui/toast.tsx';

export default function Password() {
	const me = useMe();
	const account = useQuery('accountSecurity', undefined, { every: 60_000 });
	const [current, setCurrent] = useState('');
	const [password, setPassword] = useState('');
	const [confirm, setConfirm] = useState('');
	const [sent, setSent] = useState(false);
	const { run, busy, fieldError, formError } = useAction('current', 'password', 'confirm');
	const next = useRef<ComponentRef<typeof TextInput>>(null);
	const last = useRef<ComponentRef<typeof TextInput>>(null);
	const mismatch = confirm !== '' && confirm !== password;
	const ready = !!current && !!password && confirm === password;

	const change = () =>
		run(async () => {
			if (!ready) return;
			const { othersOut } = await call('changePassword', { current, password });
			toast(
				othersOut
					? 'Password changed'
					: 'Password changed, but your other devices are still signed in',
				{
					description: othersOut
						? 'Your other devices are signed out'
						: 'Use "Sign out all other devices" under Signed-in devices'
				}
			);
			router.back();
		}, 'change');

	/** Signed in, so the link is sent from here: a first password, or a forgotten one. */
	const sendLink = () =>
		run(async () => {
			await call('requestReset', { email: me.email });
			setSent(true);
		}, 'link');

	const linkSent = `We sent a link to ${me.email}. It opens on the website and works for 1 hour. Setting the password signs you out on your other devices`;

	return (
		<Screen header={<Header title="Password" />}>
			{!account.data ? (
				<QueryState error={account.error} retry={account.refresh} />
			) : !account.data.hasPassword ? (
				<Card
					description={
						sent
							? linkSent
							: `You sign in with ${Platform.OS === 'ios' ? 'Apple or Google' : 'Google'}. With a password you can also sign in with your email`
					}
				>
					<FormError message={formError} />
					<Button
						variant="secondary"
						title={sent ? 'Check your email' : 'Set a password'}
						onPress={() => void sendLink()}
						loading={busy === 'link'}
						disabled={sent}
					/>
				</Card>
			) : (
				<Card description="Changing it signs you out on your other devices">
					<Field
						label="Current password"
						password
						value={current}
						onChangeText={setCurrent}
						error={fieldError('current')}
						maxLength={128}
						autoComplete="current-password"
						textContentType="password"
						returnKeyType="next"
						submitBehavior="submit"
						onSubmitEditing={() => next.current?.focus()}
					/>
					<Field
						ref={next}
						label="New password"
						password
						value={password}
						onChangeText={setPassword}
						error={fieldError('password')}
						hint="At least 8 characters"
						maxLength={128}
						autoComplete="new-password"
						textContentType="newPassword"
						returnKeyType="next"
						submitBehavior="submit"
						onSubmitEditing={() => last.current?.focus()}
					/>
					<Field
						ref={last}
						label="Confirm new password"
						password
						value={confirm}
						onChangeText={setConfirm}
						error={mismatch ? "Passwords don't match" : fieldError('confirm')}
						maxLength={128}
						autoComplete="new-password"
						textContentType="newPassword"
						returnKeyType="done"
						onSubmitEditing={() => void change()}
					/>
					<FormError message={formError} />
					<Button
						title="Change password"
						onPress={() => void change()}
						loading={busy === 'change'}
						disabled={!ready}
					/>
					{sent ? (
						<Text size="small" tone="mutedText" accessibilityLiveRegion="polite">
							{linkSent}
						</Text>
					) : (
						<TextLink title="Forgot it? Email me a link" onPress={() => void sendLink()} />
					)}
				</Card>
			)}
		</Screen>
	);
}
