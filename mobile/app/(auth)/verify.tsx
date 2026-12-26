import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { call } from '~/lib/api.ts';
import { useSession } from '~/lib/session.tsx';
import { AuthScreen, FormError, TextLink } from '~/ui/account/parts.tsx';
import { useAction, useCooldown } from '~/ui/account/use-action.ts';
import { Button } from '~/ui/button.tsx';
import { Field } from '~/ui/field.tsx';
import { Text } from '~/ui/text.tsx';
import { font } from '~/ui/theme.tsx';
import { toast } from '~/ui/toast.tsx';

export default function Verify() {
	const { email = '', pending = '' } = useLocalSearchParams<{ email: string; pending: string }>();
	const { enter } = useSession();
	const [code, setCode] = useState('');
	// Signing up or in just sent one.
	const cooldown = useCooldown(60);
	const { run, busy, fieldError, formError, clear } = useAction('otp');

	const verify = (otp: string) =>
		run(async () => {
			const { token } = await call('verifyEmail', { email, otp, pending });
			await enter(token);
		}, 'verify');

	const resend = () =>
		run(async () => {
			try {
				await call('resendCode', { email });
			} finally {
				cooldown.start();
			}
			toast('New code sent');
		}, 'resend');

	function type(text: string) {
		const digits = text.replace(/\D/g, '').slice(0, 6);
		if (digits === code) return;
		setCode(digits);
		clear();
		if (digits.length === 6) void verify(digits);
	}

	return (
		<AuthScreen title="Check your email" description={`We sent a 6-digit code to ${email}`}>
			<Field
				label="6-digit code"
				value={code}
				onChangeText={type}
				error={fieldError('otp')}
				keyboardType="number-pad"
				autoComplete="one-time-code"
				textContentType="oneTimeCode"
				placeholder="000000"
				autoFocus
				maxFontSizeMultiplier={1.3}
				style={{ textAlign: 'center', fontSize: 24, letterSpacing: 8, fontFamily: font.medium }}
			/>
			<Text size="small" tone="mutedText">
				The code expires in 10 minutes. Check spam if you don't see it.
			</Text>
			<FormError message={formError} />
			<Button
				title="Verify"
				onPress={() => void verify(code)}
				loading={busy === 'verify'}
				disabled={code.length !== 6}
			/>
			<Button
				variant="secondary"
				title={cooldown.left ? `Resend code in ${cooldown.left}s` : 'Resend code'}
				onPress={() => void resend()}
				loading={busy === 'resend'}
				disabled={cooldown.left > 0}
			/>
			<TextLink title="Use a different email" onPress={() => router.back()} />
		</AuthScreen>
	);
}
