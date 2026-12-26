import { router } from 'expo-router';
import {
	AtSign,
	Ban,
	Bell,
	Bug,
	Download,
	FileText,
	KeyRound,
	LogOut,
	Shield,
	Smartphone,
	Trash2
} from 'lucide-react-native';
import { useState } from 'react';
import { Linking, Switch, View } from 'react-native';
import { errorText } from '~/lib/api.ts';
import { SIDELOAD, VERSION } from '~/lib/config.ts';
import { turnOffPush, turnOnPush, usePush } from '~/lib/push.ts';
import { useUpdate } from '~/lib/update.ts';
import { useMe, useSession } from '~/lib/session.tsx';
import { play, setSoundsOn, useSoundsOn } from '~/lib/sounds.ts';
import { openPage, Segmented } from '~/ui/account/parts.tsx';
import { Profile } from '~/ui/account/profile.tsx';
import { useAction } from '~/ui/account/use-action.ts';
import { Button } from '~/ui/button.tsx';
import { Card, Row } from '~/ui/card.tsx';
import { Header, Screen } from '~/ui/screen.tsx';
import { Sheet } from '~/ui/sheet.tsx';
import { Text } from '~/ui/text.tsx';
import { useTheme, type Appearance } from '~/ui/theme.tsx';
import { toast } from '~/ui/toast.tsx';

const PUSH_ABOUT = 'Messages, calls and friend requests, also when Burble is closed';
const PUSH_TEXT = {
	loading: PUSH_ABOUT,
	on: PUSH_ABOUT,
	off: PUSH_ABOUT,
	blocked:
		"Blocked on this phone. Allow notifications for Burble in the phone's settings, then turn them on here",
	unsupported: "This version of the app can't get notifications"
};

function Toggle({
	title,
	description,
	value,
	disabled,
	onChange
}: {
	title: string;
	description: string;
	value: boolean;
	disabled?: boolean;
	onChange: (on: boolean) => void;
}) {
	const { c } = useTheme();
	return (
		<View
			style={{
				flexDirection: 'row',
				alignItems: 'center',
				gap: 12,
				minHeight: 56,
				paddingHorizontal: 16,
				paddingVertical: 12
			}}
		>
			<View style={{ flex: 1, gap: 1 }}>
				<Text size="label">{title}</Text>
				<Text size="small" tone="mutedText">
					{description}
				</Text>
			</View>
			<Switch
				accessibilityLabel={title}
				accessibilityHint={description}
				value={value}
				disabled={disabled}
				onValueChange={onChange}
				trackColor={{ false: c.input, true: c.primary }}
				thumbColor={c.background}
				ios_backgroundColor={c.input}
			/>
		</View>
	);
}

function About() {
	const { newer } = useUpdate();
	return (
		<>
			{newer && (
				<Card flush>
					<Row
						icon={Download}
						title="Update available"
						subtitle={`Version ${newer.version}`}
						onPress={() =>
							void Linking.openURL(newer.url).catch(() =>
								toast("Couldn't open the download", { tone: 'error' })
							)
						}
					/>
				</Card>
			)}
			<Text size="small" tone="mutedText" style={{ textAlign: 'center' }}>
				Burble {VERSION}
			</Text>
		</>
	);
}

export default function You() {
	const me = useMe();
	const { leave, reloadMe } = useSession();
	const { appearance, setAppearance } = useTheme();
	const push = usePush();
	const sounds = useSoundsOn();
	const notify = useAction();
	const out = useAction();
	const [leaving, setLeaving] = useState(false);
	const [refreshing, setRefreshing] = useState(false);

	const togglePush = (on: boolean) =>
		notify.run(async () => {
			try {
				await (on ? turnOnPush() : turnOffPush());
			} catch (e) {
				toast(errorText(e), { tone: 'error' });
			}
		});

	return (
		<Screen
			header={<Header title="You" back={false} />}
			refreshing={refreshing}
			onRefresh={() => {
				setRefreshing(true);
				void reloadMe().finally(() => setRefreshing(false));
			}}
		>
			<Profile />

			<Card title="Account" flush>
				<Row
					icon={AtSign}
					title="Username"
					subtitle={`@${me.username}`}
					label={`Username, @${me.username}`}
					onPress={() => router.push('/settings/username')}
				/>
				<Row icon={KeyRound} title="Password" onPress={() => router.push('/settings/password')} />
				<Row
					icon={Smartphone}
					title="Signed-in devices"
					onPress={() => router.push('/settings/devices')}
				/>
				<Row icon={Ban} title="Blocked people" onPress={() => router.push('/settings/blocked')} />
			</Card>

			<Card flush>
				{SIDELOAD ? (
					<Row
						icon={Bell}
						title="Notifications"
						subtitle="Through the free ntfy app"
						onPress={() => router.push('/settings/ntfy')}
					/>
				) : (
					<Toggle
						title="Notifications"
						description={PUSH_TEXT[push.state]}
						value={push.state === 'on'}
						disabled={notify.busy !== null || (push.state !== 'on' && push.state !== 'off')}
						onChange={(on) => void togglePush(on)}
					/>
				)}
				{push.state === 'blocked' && (
					<Row title="Open phone settings" onPress={() => void Linking.openSettings()} />
				)}
				<Toggle
					title="Sounds"
					description="Messages and calls"
					value={sounds}
					onChange={(on) => {
						setSoundsOn(on);
						if (on) play('message'); // preview
					}}
				/>
			</Card>

			<Card title="Appearance">
				<Segmented<Appearance>
					name="appearance"
					options={[
						['system', 'System'],
						['light', 'Light'],
						['dark', 'Dark']
					]}
					value={appearance}
					onChange={setAppearance}
				/>
			</Card>

			<Card flush>
				<Row icon={Bug} title="Report a problem" onPress={() => router.push('/settings/report')} />
				<Row icon={Shield} title="Privacy" onPress={() => openPage('/privacy')} />
				<Row icon={FileText} title="Terms" onPress={() => openPage('/terms')} />
			</Card>

			<Button variant="secondary" icon={LogOut} title="Sign out" onPress={() => setLeaving(true)} />
			<Button
				variant="destructive"
				icon={Trash2}
				title="Delete account…"
				onPress={() => router.push('/settings/delete')}
			/>
			<About />

			<Sheet
				open={leaving}
				onClose={() => setLeaving(false)}
				title="Sign out?"
				description="You'll stop getting messages and calls on this phone"
			>
				<View style={{ gap: 8, padding: 16 }}>
					<Button
						title="Sign out"
						accessibilityLabel="Confirm sign out"
						loading={out.busy !== null}
						onPress={() => void out.run(leave)}
					/>
					<Button variant="secondary" title="Cancel" onPress={() => setLeaving(false)} />
				</View>
			</Sheet>
		</Screen>
	);
}
