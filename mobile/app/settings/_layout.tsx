import { Stack } from 'expo-router';
import { useTheme } from '~/ui/theme.tsx';

export default function SettingsLayout() {
	const { c } = useTheme();
	return (
		<Stack
			screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.background } }}
		/>
	);
}
