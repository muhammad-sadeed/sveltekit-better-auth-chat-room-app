import type { ExpoConfig } from 'expo/config';
import { version } from '../package.json';

const [major, minor, patch] = version.split('.').map(Number);
/** Same numbers as the old Android app (android/app/build.gradle.kts), so this one installs over it. */
const versionCode = major * 10000 + minor * 100 + patch;
const ID = 'com.muhammadsadeed.p2pchat';
const HOST = 'burble.runs-on.dev';

export default {
	name: 'Burble',
	slug: 'burble',
	scheme: 'burble',
	version,
	orientation: 'portrait',
	userInterfaceStyle: 'automatic',
	icon: './assets/icon.png',
	backgroundColor: '#0a0a0a',
	android: {
		package: ID,
		versionCode,
		adaptiveIcon: {
			foregroundImage: './assets/icon-foreground.png',
			monochromeImage: './assets/icon-foreground.png',
			backgroundColor: '#171717'
		},
		intentFilters: [
			{
				action: 'VIEW',
				autoVerify: true,
				category: ['BROWSABLE', 'DEFAULT'],
				data: ['/room', '/dm', '/friends'].map((pathPrefix) => ({
					scheme: 'https',
					host: HOST,
					pathPrefix
				}))
			}
		]
	},
	ios: {
		bundleIdentifier: ID,
		buildNumber: String(versionCode),
		supportsTablet: false,
		usesAppleSignIn: true,
		// No answer here on encryption: App Store Connect asks the owner.
		associatedDomains: [`applinks:${HOST}`]
	},
	plugins: [
		'expo-router',
		'./plugins/android-app.ts',
		'expo-secure-store',
		'expo-web-browser',
		'expo-apple-authentication',
		'@config-plugins/react-native-webrtc',
		'react-native-quick-crypto',
		'./plugins/ios-app.ts',
		[
			'expo-splash-screen',
			{
				image: './assets/splash.png',
				imageWidth: 120,
				backgroundColor: '#ffffff',
				dark: { image: './assets/splash-dark.png', backgroundColor: '#0a0a0a' }
			}
		]
	]
} satisfies ExpoConfig;
