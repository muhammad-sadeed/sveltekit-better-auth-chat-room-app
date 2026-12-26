import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { router } from 'expo-router';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState, Linking } from 'react-native';
import { selfId } from 'trystero';
import {
	addListener,
	endRing,
	ringShown,
	setSpeaker,
	startCallService,
	stopCallService
} from '~/modules/burble-native/index.ts';
import { toast } from '~/ui/toast.tsx';
import { call as api } from './api.ts';
import { CallEngine, duration, type CallDeps, type Person, type RoomVoice } from './call-engine.ts';
import { inbox, onConnected, onPoke } from './inbox.ts';
import { peek } from './query.ts';
import { Room } from './room.ts';
import { onLeave } from './session.tsx';
import { play, ring, voiceMode } from './sounds.ts';

export type { CallStatus, CallView, Person } from './call-engine.ts';

/** Signing out waits this long at most for the server to hear that the call is over. */
const LEAVE_MS = 5_000;

/** Voice is on: only its title or `muted` changes then. */
let voice = false;
const audio: CallDeps['audio'] = async (service) => {
	if (!service) {
		if (!voice) return;
		voice = false;
		await stopCallService().catch(() => {});
		return voiceMode(false);
	}
	if (!voice) await voiceMode(true);
	voice = true;
	// Refused (Android, if the app isn't in front any more): the call goes on while the app is open.
	await startCallService(service).catch(() => {});
};

const engine = new CallEngine({
	api,
	peerId: selfId,
	room: (data, ticket) => new Room(data, { onlyUser: data.onlyUser, ticket }),
	async mic() {
		let p = await getRecordingPermissionsAsync();
		if (!p.granted && p.canAskAgain) p = await requestRecordingPermissionsAsync();
		return p.granted ? 'granted' : p.canAskAgain ? 'denied' : 'blocked';
	},
	inbox,
	audio,
	setSpeaker,
	endRing,
	ringShown,
	play,
	ring,
	visible: () => AppState.currentState !== 'background',
	lookup: (username) =>
		peek('friends')?.friends.find((f) => f.username === username) ??
		peek('dmThread', username)?.friend,
	tell: (message) => toast(message, { tone: 'error' }),
	missed: ({ username, name }) =>
		toast(`Missed call from ${name}`, {
			action: { label: 'Call back', onPress: () => router.push(`/dm/${username}`) }
		})
});

AppState.addEventListener('change', () => engine.visibility());
onPoke('call', () => engine.poked());
onConnected(() => engine.poked());
// The phone's own ring screen. Never from an address: a link must not open the microphone.
addListener('answer', (e) => engine.answer(e.username, true));
addListener('decline', (e) => engine.systemDecline(e.username));
addListener('hangup', () => engine.systemHangup());
addListener('mute', (e) => engine.systemMute(!!e.muted));

/** The one 1:1 call of this phone. It goes on from screen to screen, and with the app in the background. */
export const call = {
	/** Rings a friend (or answers, if they're ringing me). A toast says so if another call is on. */
	start: (friend: string | Person) =>
		void (typeof friend === 'string'
			? engine.start(friend)
			: engine.start(friend.username, friend)),
	accept: (username: string) => void engine.accept(username),
	decline: (username: string) => void engine.decline(username),
	hangup: () => void engine.hangup(),
	toggleMute: () => engine.toggleMute(),
	setSpeaker: (on: boolean) => engine.setSpeaker(on),
	/** Closes "Call ended", "No answer" and so on before they go by themselves. */
	dismiss: () => engine.dismiss(),
	openSettings: () => void Linking.openSettings()
};

/** What's going on, with `call`'s functions. */
export function useCall() {
	const view = useSyncExternalStore(engine.subscribe, () => engine.view);
	return useMemo(() => ({ ...call, ...view }), [view]);
}

/** "1:05" since `connectedAt`, or null. */
export function useCallTime() {
	const { connectedAt } = useCall();
	const [now, setNow] = useState(0);
	useEffect(() => {
		if (!connectedAt) return;
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [connectedAt]);
	return connectedAt && duration(now - connectedAt);
}

/**
 * Before `room.joinVoice()`: asks for the microphone and keeps voice going in the background. Throws an
 * Error to show, with `settings: true` on it if only the phone's settings can allow the microphone.
 * A call that starts later calls `leave`.
 */
export const startRoomVoice = (voice: RoomVoice) => engine.startRoomVoice(voice);

/** Once, in the root layout: `on` while someone is signed in and has a username. */
export function useCalls(on: boolean) {
	useEffect(() => {
		if (!on) return;
		engine.turnOn();
		const off = onLeave(() =>
			Promise.race([engine.turnOff(), new Promise((r) => setTimeout(r, LEAVE_MS))])
		);
		return () => {
			off();
			void engine.turnOff();
		};
	}, [on]);
}
