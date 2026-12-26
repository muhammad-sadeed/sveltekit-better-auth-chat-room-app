import Constants from 'expo-constants';
import { Platform } from 'react-native';

/** Set at build time for tests: `EXPO_PUBLIC_SERVER=http://localhost:5210` (through `adb reverse`). */
export const SERVER = process.env.EXPO_PUBLIC_SERVER || 'https://burble.runs-on.dev';
/** The website's Google client id (public): the phone asks Google for a token meant for it. Empty: no Google button. */
export const GOOGLE_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID || '';
/** iPhone only: its own client id, since Google signs in through the browser there. */
export const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || '';
/**
 * An iPhone build to sign with a free Apple ID (AltStore, Sideloadly). Apple allows neither notifications
 * nor Sign in with Apple there.
 */
export const SIDELOAD = process.env.EXPO_PUBLIC_SIDELOAD === '1';
/** Tests point this at a relay on this computer. */
export const TEST_RELAYS = process.env.EXPO_PUBLIC_RELAYS?.split(',');

export const VERSION = Constants.expoConfig?.version ?? '0';
const device =
	Platform.OS === 'android'
		? `Android ${Platform.constants.Release}; ${Platform.constants.Model}`
		: `iPhone; iOS ${Platform.Version}`;
/** The server's device list reads this (src/lib/device.ts). Header values are ASCII only. */
export const USER_AGENT = `Burble/${VERSION} (${device.replace(/[^\x20-\x7e]/g, '')})`;
