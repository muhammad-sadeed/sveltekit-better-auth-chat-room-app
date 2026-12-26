import { withAppDelegate, withXcodeProject, type ConfigPlugin } from 'expo/config-plugins';

const EXTENSION = 'BurbleNotifications';
/** Relative to ios/: used where they are, not copied. */
const SOURCES = [
	'../ios-extension/NotificationService.swift',
	'../modules/burble-native/ios/Push.swift'
];

/** What /privacy says is stored with the account. Nothing is used for tracking. */
const COLLECTED = [
	'Name',
	'EmailAddress',
	'UserID',
	'DeviceID', // the notification address
	'Contacts', // friends, in Apple's words the "social graph"
	'EmailsOrTextMessages',
	'PhotosorVideos',
	'CustomerSupport', // reports
	'OtherUsageData' // last online, signed-in devices
];

/** Entitlements, texts and the privacy manifest: everything prebuild writes from the config itself. */
const withSettings: ConfigPlugin = (config) => ({
	...config,
	ios: {
		...config.ios,
		infoPlist: {
			...config.ios?.infoPlist,
			UIBackgroundModes: ['audio', 'voip'],
			NSMicrophoneUsageDescription: 'So that others hear you in calls and in room voice chat.',
			NSPhotoLibraryUsageDescription:
				'To send the pictures you pick and to set your profile picture.',
			// Never asked for: libraries in the app could use a camera, so Apple wants a text.
			NSCameraUsageDescription: 'To take a photo and send it to a friend.'
		},
		entitlements: {
			...config.ios?.entitlements,
			'aps-environment': 'development', // signing for TestFlight and the App Store changes it
			// First = where new Keychain items go; the extension reads them (Push.swift).
			'keychain-access-groups': [`$(AppIdentifierPrefix)${config.ios?.bundleIdentifier}.shared`]
		},
		privacyManifests: {
			NSPrivacyTracking: false,
			NSPrivacyTrackingDomains: [],
			NSPrivacyCollectedDataTypes: COLLECTED.map((type) => ({
				NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
				NSPrivacyCollectedDataTypeLinked: true,
				NSPrivacyCollectedDataTypeTracking: false,
				NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality']
			})),
			// By React Native and Expo, for the app's own data.
			NSPrivacyAccessedAPITypes: [
				['UserDefaults', 'CA92.1'],
				['FileTimestamp', 'C617.1'],
				['SystemBootTime', '35F9.1'],
				['DiskSpace', 'E174.1']
			].map(([api, reason]) => ({
				NSPrivacyAccessedAPIType: `NSPrivacyAccessedAPICategory${api}`,
				NSPrivacyAccessedAPITypeReasons: [reason]
			}))
		}
	}
});

/** Lets a ring start JavaScript without a window (BurbleReact in the native module). */
const withEarlyStart: ConfigPlugin = (config) =>
	withAppDelegate(config, (config) => {
		const anchor = '    reactNativeFactory = factory\n';
		let { contents } = config.modResults;
		if (contents.includes('BurbleReact')) return config;
		if (!contents.includes(anchor)) throw new Error("ios-app.ts: Expo's AppDelegate.swift changed");
		contents = contents.replace(
			anchor,
			`${anchor}    BurbleReact.makeRootView = {
      factory.rootViewFactory.view(withModuleName: "main", initialProperties: nil, launchOptions: nil)
    }
`
		);
		// `internal`, like Expo's own list of modules: Swift refuses a mix.
		config.modResults.contents = `internal import BurbleNative\n${contents}`;
		return config;
	});

const withExtension: ConfigPlugin = (config) =>
	withXcodeProject(config, (config) => {
		const project = config.modResults;
		if (project.pbxTargetByName(EXTENSION)) return config;
		// addTarget silently skips the app's dependency on the extension without these.
		const { objects } = project.hash.project;
		objects.PBXTargetDependency ??= {};
		objects.PBXContainerItemProxy ??= {};

		const target = project.addTarget(
			EXTENSION,
			'app_extension',
			EXTENSION,
			`${config.ios!.bundleIdentifier}.notifications`
		);
		const { uuid } = project.addPbxGroup(SOURCES, EXTENSION, '""');
		project.addToPbxGroup(uuid, project.getFirstProject().firstProject.mainGroup);
		project.addBuildPhase(SOURCES, 'PBXSourcesBuildPhase', 'Sources', target.uuid);
		project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);
		project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', target.uuid);

		const { buildConfigurationList } = target.pbxNativeTarget;
		const list = project.pbxXCConfigurationList()[buildConfigurationList];
		for (const { value } of list.buildConfigurations)
			Object.assign(project.pbxXCBuildConfigurationSection()[value].buildSettings, {
				INFOPLIST_FILE: '"../ios-extension/Info.plist"',
				CODE_SIGN_ENTITLEMENTS: `"../ios-extension/${EXTENSION}.entitlements"`,
				CODE_SIGN_STYLE: 'Automatic',
				// Apple wants the app's own numbers here.
				MARKETING_VERSION: `"${config.version}"`,
				CURRENT_PROJECT_VERSION: `"${config.ios!.buildNumber}"`,
				IPHONEOS_DEPLOYMENT_TARGET: '16.4',
				TARGETED_DEVICE_FAMILY: '1',
				SWIFT_VERSION: '5.0',
				APPLICATION_EXTENSION_API_ONLY: 'YES',
				GENERATE_INFOPLIST_FILE: 'NO'
			});
		return config;
	});

/** The iPhone project: notification extension, calls, permissions, privacy manifest. */
const withBurbleIos: ConfigPlugin = (config) => {
	const app = withEarlyStart(withSettings(config));
	// Sideloaded (lib/config.ts): no notifications, and the extension would use up a free Apple ID's app ids.
	return process.env.EXPO_PUBLIC_SIDELOAD === '1' ? app : withExtension(app);
};
export default withBurbleIos;
