import { Tabs } from 'expo-router';
import { House, Users } from 'lucide-react-native';
import { View } from 'react-native';
import { badge } from '#src/chat/dm.ts';
import { useQuery } from '~/lib/query.ts';
import { useMe } from '~/lib/session.tsx';
import { Avatar } from '~/ui/avatar.tsx';
import { font, useTheme } from '~/ui/theme.tsx';

export default function TabsLayout() {
	const { c } = useTheme();
	const me = useMe();
	const { data } = useQuery('friends', undefined, { every: 30_000 });
	const unread = data?.friends.reduce((n, f) => n + f.unread, 0) ?? 0;
	return (
		<Tabs
			screenOptions={{
				headerShown: false,
				animation: 'shift',
				sceneStyle: { backgroundColor: c.background },
				tabBarActiveTintColor: c.foreground,
				tabBarInactiveTintColor: c.mutedText,
				tabBarStyle: { backgroundColor: c.background, borderTopColor: c.border },
				tabBarLabelStyle: { fontFamily: font.medium, fontSize: 12 },
				tabBarBadgeStyle: {
					backgroundColor: c.primary,
					color: c.onPrimary,
					fontFamily: font.medium
				}
			}}
		>
			<Tabs.Screen
				name="index"
				options={{ title: 'Home', tabBarIcon: ({ color }) => <House size={22} color={color} /> }}
			/>
			<Tabs.Screen
				name="friends"
				options={{
					title: 'Friends',
					// A request without unread messages is just a dot.
					tabBarBadge: unread ? badge(unread) : data?.incoming.length ? '' : undefined,
					tabBarIcon: ({ color }) => <Users size={22} color={color} />
				}}
			/>
			<Tabs.Screen
				name="you"
				options={{
					title: 'You',
					tabBarIcon: ({ focused }) => (
						<View
							style={{
								padding: 1.5,
								borderRadius: 14,
								borderWidth: 1.5,
								borderColor: focused ? c.foreground : 'transparent'
							}}
						>
							<Avatar name={me.name} image={me.image} size={20} />
						</View>
					)
				}}
			/>
		</Tabs>
	);
}
