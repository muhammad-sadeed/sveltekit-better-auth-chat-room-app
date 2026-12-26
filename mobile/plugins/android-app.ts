import {
	AndroidConfig,
	withAndroidManifest,
	withAppBuildGradle,
	withDangerousMod,
	withGradleProperties,
	withStringsXml,
	type ConfigPlugin
} from 'expo/config-plugins';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// What Android needs beyond modules/burble-native's own manifest.

const env = process.env;

/** The old app's start screen. Home screens keep their icon only while that name exists. */
const OLD_LAUNCHER = 'com.google.androidbrowserhelper.trusted.LauncherActivity';

const manifest: ConfigPlugin = (config) =>
	withAndroidManifest(config, ({ modResults, ...rest }) => {
		const app = AndroidConfig.Manifest.getMainApplicationOrThrow(modResults);
		app.$['android:allowBackup'] = 'false'; // it holds a session
		// "Take a photo" in messages. Phones without a camera may still install Burble.
		const camera = ['android.hardware.camera', 'android.hardware.camera.autofocus'];
		modResults.manifest['uses-feature'] = [
			...(modResults.manifest['uses-feature'] ?? []).filter(
				(f) => !camera.includes(f.$['android:name']!)
			),
			...camera.map((name) => ({
				$: { 'android:name': name, 'android:required': 'false' as const }
			}))
		];
		// Only old Androids need it to take one.
		for (const { $ } of modResults.manifest['uses-permission'] ?? [])
			if ($['android:name'] === 'android.permission.WRITE_EXTERNAL_STORAGE')
				Object.assign($, {
					'android:maxSdkVersion': '28',
					'tools:replace': 'android:maxSdkVersion'
				});
		const main = AndroidConfig.Manifest.getMainActivityOrThrow(modResults);
		const isLauncher = (f: AndroidConfig.Manifest.ManifestIntentFilter) =>
			!!f.category?.some((c) => c.$['android:name'] === 'android.intent.category.LAUNCHER');
		const launcher = main['intent-filter']?.filter(isLauncher);
		if (launcher?.length) {
			main['intent-filter'] = main['intent-filter']!.filter((f) => !isLauncher(f));
			app['activity-alias'] = [
				{
					$: {
						'android:name': OLD_LAUNCHER,
						'android:targetActivity': '.MainActivity',
						'android:exported': 'true'
					},
					'intent-filter': launcher
				}
			];
		}
		return { modResults, ...rest };
	});

// The names Google's own plugin uses: Firebase reads them when the app starts. Without them the app
// has no notifications, and works otherwise.
const firebase: ConfigPlugin = (config) =>
	withStringsXml(config, (c) => {
		const values = {
			project_id: env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
			google_app_id: env.EXPO_PUBLIC_FIREBASE_APP_ID,
			google_api_key: env.EXPO_PUBLIC_FIREBASE_API_KEY,
			gcm_defaultSenderId: env.EXPO_PUBLIC_FIREBASE_SENDER_ID
		};
		if (Object.values(values).every(Boolean))
			c.modResults = AndroidConfig.Strings.setStringItem(
				Object.entries(values).map(([name, _]) => ({ $: { name, translatable: 'false' }, _: _! })),
				c.modResults
			);
		return c;
	});

const GRADLE = {
	'org.gradle.jvmargs': '-Xmx2048m -XX:MaxMetaspaceSize=1g',
	reactNativeArchitectures: 'armeabi-v7a,arm64-v8a',
	'android.minSdkVersion': '26',
	'android.enableMinifyInReleaseBuilds': 'true',
	'android.enableShrinkResourcesInReleaseBuilds': 'true',
	// Compressed: the APK is downloaded by hand, not from a store that would compress it.
	'expo.useLegacyPackaging': 'true'
};
const gradle: ConfigPlugin = (config) =>
	withGradleProperties(config, (c) => {
		c.modResults = c.modResults.filter((p) => p.type !== 'property' || !(p.key in GRADLE));
		for (const [key, value] of Object.entries(GRADLE))
			c.modResults.push({ type: 'property', key, value });
		return c;
	});

/** The same variables as android/app/build.gradle.kts. Without them, release builds use the debug key. */
const signing: ConfigPlugin = (config) =>
	withAppBuildGradle(config, (c) => {
		if (c.modResults.contents.includes('ANDROID_KEYSTORE_FILE')) return c; // prebuild without --clean
		const replace = (from: RegExp, to: string) => {
			if (!from.test(c.modResults.contents))
				throw new Error(`android-app.ts: Expo's build.gradle changed (${from})`);
			c.modResults.contents = c.modResults.contents.replace(from, to);
		};
		replace(
			/signingConfigs \{\n/,
			`signingConfigs {
        if (System.getenv('ANDROID_KEYSTORE_FILE')) {
            release {
                storeFile file(System.getenv('ANDROID_KEYSTORE_FILE'))
                storePassword System.getenv('ANDROID_KEYSTORE_PASSWORD')
                keyAlias System.getenv('ANDROID_KEY_ALIAS')
                keyPassword System.getenv('ANDROID_KEY_PASSWORD')
            }
        }
`
		);
		replace(
			/(buildTypes \{[\s\S]*?\n {8}release \{[\s\S]*?signingConfig )signingConfigs\.debug/,
			`$1signingConfigs.findByName('release') ?: signingConfigs.debug`
		);
		return c;
	});

// Unencrypted only to this computer (Metro, a test server through `adb reverse`), and only in debug
// builds or ones made for such a server.
const cleartext: ConfigPlugin = (config) => {
	const test = !!env.EXPO_PUBLIC_SERVER?.startsWith('http://localhost');
	config = withDangerousMod(config, [
		'android',
		async (c) => {
			const src = path.join(c.modRequest.platformProjectRoot, 'app/src');
			const allow = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">localhost</domain>
        <domain includeSubdomains="false">127.0.0.1</domain>
        <domain includeSubdomains="false">10.0.2.2</domain>
    </domain-config>
</network-security-config>
`;
			const deny = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false" />
</network-security-config>
`;
			for (const [set, xml] of [
				['main', test ? allow : deny],
				['debug', allow]
			]) {
				const dir = path.join(src, set, 'res/xml');
				await mkdir(dir, { recursive: true });
				await writeFile(path.join(dir, 'network_security_config.xml'), xml);
			}
			return c;
		}
	]);
	return withAndroidManifest(config, (c) => {
		const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults);
		app.$['android:networkSecurityConfig'] = '@xml/network_security_config';
		return c;
	});
};

const UNUSED = ['SYSTEM_ALERT_WINDOW', 'READ_EXTERNAL_STORAGE'];

const withAndroidApp: ConfigPlugin = (config) => {
	config = AndroidConfig.Permissions.withBlockedPermissions(
		config,
		UNUSED.map((p) => `android.permission.${p}`)
	);
	return [manifest, firebase, gradle, signing, cleartext].reduce((c, plugin) => plugin(c), config);
};
export default withAndroidApp;
