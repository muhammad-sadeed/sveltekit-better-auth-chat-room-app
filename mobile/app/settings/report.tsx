import { router } from 'expo-router';
import { useState } from 'react';
import { Platform } from 'react-native';
import { call } from '~/lib/api.ts';
import { FormError } from '~/ui/account/parts.tsx';
import { useAction } from '~/ui/account/use-action.ts';
import { Button } from '~/ui/button.tsx';
import { Card } from '~/ui/card.tsx';
import { Field } from '~/ui/field.tsx';
import { Header, Screen } from '~/ui/screen.tsx';
import { toast } from '~/ui/toast.tsx';

export default function Report() {
	const [details, setDetails] = useState('');
	const { run, busy, fieldError, formError } = useAction('details');
	const ready = details.trim().length >= 5;

	const send = () =>
		run(async () => {
			await call('reportBug', { details, page: `${Platform.OS} app` });
			toast('Thanks — we got your report');
			router.back();
		});

	return (
		<Screen header={<Header title="Report a problem" />}>
			<Card description="Found a bug or have feedback? Tell us what happened">
				<Field
					label="Details"
					value={details}
					onChangeText={setDetails}
					error={fieldError('details')}
					multiline
					maxLength={2000}
					style={{ minHeight: 120, paddingTop: 12, textAlignVertical: 'top' }}
				/>
				<FormError message={formError} />
				<Button
					title="Send report"
					onPress={() => void send()}
					loading={busy !== null}
					disabled={!ready}
				/>
			</Card>
		</Screen>
	);
}
