import { createAudioPlayer, setAudioModeAsync, type AudioMode, type AudioPlayer } from 'expo-audio';
import { getItem, setItem } from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

// The website's sounds (`src/lib/sounds.ts`), rendered to files by `.e2e/app/sounds.ts`: change one there,
// render them again. Best effort: nothing here throws.

export type Sound = 'message' | 'join' | 'leave';
/* eslint-disable @typescript-eslint/no-require-imports -- how Metro bundles files */
const FILES = {
	message: require('../assets/sounds/message.wav'),
	join: require('../assets/sounds/join.wav'),
	leave: require('../assets/sounds/leave.wav'),
	incoming: require('../assets/sounds/incoming.wav'),
	outgoing: require('../assets/sounds/outgoing.wav')
};
/* eslint-enable */
/** A sound that couldn't start within this is dropped, never played late. */
const STALE_MS = 300;
const THROTTLE_MS = 400;
const lastAt: Partial<Record<Sound, number>> = {};

// --- setting, for this phone ---

const KEY = 'sounds';
let on = true;
try {
	on = getItem(KEY) !== 'off';
} catch {
	// unreadable: on
}
const listeners = new Set<() => void>();
export const useSoundsOn = () =>
	useSyncExternalStore(
		(fn) => (listeners.add(fn), () => void listeners.delete(fn)),
		() => on
	);

export function setSoundsOn(next: boolean) {
	on = next;
	for (const p of ringing)
		if (on) p.play();
		else p.pause();
	listeners.forEach((fn) => fn());
	try {
		setItem(KEY, on ? 'on' : 'off');
	} catch {
		// lasts until the app is closed
	}
}

// --- playing ---

const players = new Map<keyof typeof FILES, AudioPlayer>();
const ringing = new Set<AudioPlayer>();
let mode: Promise<unknown> | undefined;

/** Plays it from the start, unless `wanted` says no by the time it can. */
async function start(name: keyof typeof FILES, wanted: () => boolean, loop = false) {
	try {
		await (mode ??= setMode(false));
		let p = players.get(name);
		// Kept active: otherwise the end of a short sound ends the phone's audio session, and a call with it.
		if (!p)
			players.set(name, (p = createAudioPlayer(FILES[name], { keepAudioSessionActive: true })));
		p.loop = loop;
		await p.seekTo(0);
		if (!wanted()) return;
		if (loop) ringing.add(p);
		if (on) p.play();
	} catch {
		// no sound is fine
	}
}

export function play(name: Sound) {
	const now = Date.now();
	if (!on || now - (lastAt[name] ?? 0) < THROTTLE_MS) return;
	lastAt[name] = now;
	void start(name, () => Date.now() - now < STALE_MS);
}

/** Loops until the returned stop is called. */
export function ring(kind: 'incoming' | 'outgoing'): () => void {
	let stopped = false;
	void start(kind, () => !stopped, true);
	return () => {
		stopped = true;
		const p = players.get(kind);
		if (p && ringing.delete(p)) p.pause();
	};
}

const QUIET: AudioMode = {
	playsInSilentMode: false,
	interruptionMode: 'mixWithOthers', // someone's music goes on
	allowsRecording: false,
	shouldPlayInBackground: false,
	shouldRouteThroughEarpiece: false
};

function setMode(voice: boolean) {
	return setAudioModeAsync(
		voice
			? {
					...QUIET,
					playsInSilentMode: true, // ringback is part of the call
					allowsRecording: true,
					shouldPlayInBackground: true,
					// iPhone: like a call. Android: the call service decides, this would override it.
					shouldRouteThroughEarpiece: Platform.OS === 'ios'
				}
			: QUIET
	).catch(() => {});
}

/**
 * Before the call service starts, and after it stopped. Never in between: it resets where the call is
 * heard (Android), or takes the microphone away (iPhone).
 */
export const voiceMode = (voice: boolean) => (mode = setMode(voice));
