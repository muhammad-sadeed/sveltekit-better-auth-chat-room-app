import { requireNativeModule, type EventSubscription } from 'expo';
import { AppRegistry, Platform } from 'react-native';

export type Permission = 'granted' | 'denied' | 'ask';
export type PushAddress = { token: string; ios?: { voip: string | null; sandbox: boolean } };
type Event = { username: string; muted?: boolean };

type Native = {
	pushAvailable?: boolean;
	getPushAddress(): Promise<PushAddress | null>;
	notificationPermission(): Promise<Permission>;
	askNotifications(): Promise<Permission>;
	setNativeSession(
		s: { server: string; token: string; userAgent: string; key: string } | null
	): Promise<void>;
	setOpenChat(tag: string | null): void;
	startCallService(o: CallService): Promise<void>;
	stopCallService(): Promise<void>;
	setSpeaker(on: boolean): void;
	ringShown(username: string): boolean;
	endRing(username: string): void;
	googleIdToken(webClientId: string): Promise<string | null>;
	addListener(
		event: 'answer' | 'decline' | 'hangup' | 'mute',
		fn: (e: Event) => void
	): EventSubscription;
};
/** `url`: like the website's addresses, `/dm/sara` or `/room/<code>`. */
export type CallService = { kind: 'call' | 'room'; title: string; url: string; muted?: boolean };

const native = requireNativeModule<Native>('BurbleNative');

// JavaScript's timers stop in the background on Android, except while a task runs. This one never ends
// by itself: startCallService starts it, stopCallService ends it.
if (Platform.OS === 'android')
	AppRegistry.registerHeadlessTask('BurbleCall', () => () => new Promise(() => {}));

/** Can this build get notifications at all (Android: were Firebase's ids set)? */
export const pushAvailable = native.pushAvailable ?? true;
/** Where to send notifications. null: not set up in this build, or not available now. */
export const getPushAddress = () => native.getPushAddress();
export const notificationPermission = () => native.notificationPermission();
export const askNotifications = () => native.askNotifications();
/**
 * What native code needs while no JavaScript runs: decrypt notifications, decline a ring, register a new
 * address. Encrypted on the phone. null: signed out or turned off, also clears what's shown.
 */
export const setNativeSession: Native['setNativeSession'] = (s) => native.setNativeSession(s);
/**
 * The chat on screen (`dm:<username>`): its notifications are taken down and not shown. Other news still
 * shows while the app is in front, except calls: the app rings by itself then.
 */
export const setOpenChat = (tag: string | null) => native.setOpenChat(tag);
/**
 * Keeps a call or room voice going in the background, and routes its sound: a headset, else the ear
 * (call) or the speaker (room). Again with the same `url` only updates title and `muted`. Needs the
 * microphone permission and the app in front, or it throws.
 */
export const startCallService = (o: CallService) => native.startCallService(o);
export const stopCallService = () => native.stopCallService();
/** false: headset or ear. Only while startCallService runs. */
export const setSpeaker = (on: boolean) => native.setSpeaker(on);
/** Is the system ringing for this friend now? */
export const ringShown = (username: string) => native.ringShown(username);
/** The ring was answered or ended: take it down, if it's up. */
export const endRing = (username: string) => native.endRing(username);
/**
 * answer: on the system's ring. Kept until something listens, if that's soon. Never in an address: links
 * could answer calls then. decline: the server was already told.
 * hangup, mute: buttons of the running call; `username` is '' for a room. mute: the new state.
 */
export const addListener: Native['addListener'] = (event, fn) => native.addListener(event, fn);
/** Android only. null: cancelled. Throws if there's no Google account or Play services. */
export const googleIdToken = (webClientId: string) => native.googleIdToken(webClientId);
