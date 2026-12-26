import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { call } from '~/lib/api.ts';
import { AuthScreen, FormError, TextLink } from '~/ui/account/parts.tsx';
import { useAction, useCooldown } from '~/ui/account/use-action.ts';
import { Button } from '~/ui/button.tsx';
import { Field } from '~/ui/field.tsx';
import { Text } from '~/ui/text.tsx';
import { toast } from '~/ui/toast.tsx';

export default function Forgot() {
	const params = useLocalSearchParams<{ email?: string }>();
	const [email, setEmail] = useState(params.email ?? '');
	const [sent, setSent] = useState(false);
	const cooldown = useCooldown();
	const { run, busy, fieldError, formError, clear } = useAction('email');
	const address = email.trim();

	const send = () =>
		run(async () => {
			if (!address || cooldown.left) return;
			try {
				await call('requestReset', { email: address });
			} catch (e) {
				if ((e as { status?: number }).status === 429) cooldown.start();
				throw e;
			}
			if (sent) toast('New link sent');
			setSent(true);
			cooldown.start();
		});

	return (
		<AuthScreen
			title={sent ? 'Check your email' : 'Reset your password'}
			description={
				sent
					? `If ${address} has an account, we sent it a link to set a new password. It expires in 1 hour.`
					: "Enter your account's email and we'll send you a link."
			}
		>
			{sent ? (
				<>
					<Text size="small" tone="mutedText">
						The link opens on the website: set the new password there, then sign in here. Check spam
						if you don't see it. Resetting signs you out on every other device.
					</Text>
					<FormError message={formError ?? fieldError('email')} />
					<Button
						variant="secondary"
						title={cooldown.left ? `Resend link in ${cooldown.left}s` : 'Resend link'}
						onPress={() => void send()}
						loading={busy !== null}
						disabled={cooldown.left > 0}
					/>
					<TextLink
						title="Use a different email"
						onPress={() => {
							setSent(false);
							cooldown.start(0);
							clear();
						}}
					/>
				</>
			) : (
				<>
					<Field
						label="Email"
						value={email}
						onChangeText={setEmail}
						error={fieldError('email')}
						placeholder="m@example.com"
						keyboardType="email-address"
						autoCapitalize="none"
						autoCorrect={false}
						autoComplete="email"
						textContentType="emailAddress"
						returnKeyType="send"
						onSubmitEditing={() => void send()}
						autoFocus
					/>
					<FormError message={formError} />
					<Button
						title="Send link"
						onPress={() => void send()}
						loading={busy !== null}
						disabled={!address}
					/>
				</>
			)}
			<TextLink title="Back to login" onPress={() => router.back()} />
		</AuthScreen>
	);
}
