import { Tabs } from 'expo-router';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { House, Users } from 'lucide-react-native';
import { Platform, View } from 'react-native';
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
	const requests = !!data?.incoming.length;
	if (Platform.OS === 'ios') {
		// Apple's own bar: Liquid Glass from iOS 26. The pages scroll behind it, and their safe area
		// includes it.
		const page = {
			contentStyle: { backgroundColor: c.background },
			disableAutomaticContentInsets: true
		};
		return (
			<NativeTabs
				tintColor={c.foreground}
				// Before iOS 26 the bar would be see-through: iOS doesn't find our list behind the backdrop.
				disableTransparentOnScrollEdge={parseInt(String(Platform.Version), 10) < 26}
				badgeBackgroundColor={c.destructive}
				labelStyle={{ fontFamily: font.medium }}
			>
				<NativeTabs.Trigger name="index" {...page}>
					<NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} />
					<NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
				</NativeTabs.Trigger>
				<NativeTabs.Trigger name="friends" {...page}>
					<NativeTabs.Trigger.Icon sf={{ default: 'person.2', selected: 'person.2.fill' }} />
					<NativeTabs.Trigger.Label>Friends</NativeTabs.Trigger.Label>
					{(unread > 0 || requests) && (
						<NativeTabs.Trigger.Badge>{unread ? badge(unread) : ' '}</NativeTabs.Trigger.Badge>
					)}
				</NativeTabs.Trigger>
				<NativeTabs.Trigger name="you" {...page}>
					<NativeTabs.Trigger.Icon
						sf={{ default: 'person.crop.circle', selected: 'person.crop.circle.fill' }}
					/>
					<NativeTabs.Trigger.Label>You</NativeTabs.Trigger.Label>
				</NativeTabs.Trigger>
			</NativeTabs>
		);
	}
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
					tabBarBadge: unread ? badge(unread) : requests ? '' : undefined,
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
