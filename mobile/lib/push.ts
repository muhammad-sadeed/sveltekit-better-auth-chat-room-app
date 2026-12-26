import { getRandomBytes } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import {
	askNotifications,
	getPushAddress,
	notificationPermission,
	pushAvailable,
	setNativeSession
} from '~/modules/burble-native/index.ts';
import { ApiError, authHeaders, call } from './api.ts';
import { SERVER, SIDELOAD, USER_AGENT } from './config.ts';
import { onLeave } from './session.tsx';

/**
 * Notifications on this phone. It remembers who last chose what, as `on:<user id>` or `off:<user id>`:
 * that account gets them back after signing in again, any other one is asked first (as on the website,
 * src/lib/push.svelte.ts).
 */
const CHOICE = 'push';
/** 32 random bytes only this phone and our server have: Google and Apple carry the news sealed with it. */
const SECRET = 'push-key';

type State = 'loading' | 'off' | 'on' | 'blocked' | 'unsupported';
type Push = {
	/** blocked: only the phone's settings can allow it (`Linking.openSettings()`). */
	state: State;
	/** Never chose here: offer it once. */
	offer: boolean;
};

let now: Push = { state: 'loading', offer: false };
let me: string | null = null;
let choice = '';
/** The address our server has, until signing out. */
let registered: string | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
	listeners.add(fn);
	return () => void listeners.delete(fn);
};

async function choose(on: boolean) {
	choice = `${on ? 'on' : 'off'}:${me}`;
	await SecureStore.setItemAsync(CHOICE, choice);
}

/** Reads the state again: the phone's settings may have changed it. */
async function read() {
	const user = me;
	let state: State = 'unsupported';
	if (pushAvailable && !SIDELOAD) {
		const permission = await notificationPermission();
		if (permission === 'denied') state = 'blocked';
		else state = permission === 'granted' && choice === `on:${me}` ? 'on' : 'off';
	}
	if (user !== me) return;
	now = { state, offer: state === 'off' && !choice.endsWith(`:${me}`) };
	for (const fn of listeners) fn();
}

/** 43 characters of base64url. */
async function secret() {
	let key = await SecureStore.getItemAsync(SECRET).catch(() => null);
	if (!key) {
		key = btoa(String.fromCharCode(...getRandomBytes(32)))
			.replaceAll('+', '-')
			.replaceAll('/', '_')
			.replaceAll('=', '');
		await SecureStore.setItemAsync(SECRET, key);
	}
	return key;
}

async function register() {
	const user = me;
	const [address, key] = [await getPushAddress(), await secret()];
	const token = authHeaders().authorization?.slice('Bearer '.length);
	if (!address) throw new ApiError(0, "Notifications aren't available right now");
	if (!token || user !== me) return; // signed out meanwhile
	registered = address.token;
	await call('registerPhone', { ...address, key });
	if (user !== me) return;
	await setNativeSession({ server: SERVER, token, userAgent: USER_AGENT, key });
}

async function forget() {
	const token = registered;
	registered = null;
	// First, and at once: signing out drops our session right after this.
	const told = token ? call('unregisterPhone', { token }).catch(() => {}) : null;
	await setNativeSession(null);
	await told;
}

/** From a tap only: asks for permission. Throws an ApiError if it couldn't be turned on. */
export async function turnOnPush() {
	if ((await askNotifications()) === 'granted') {
		await register();
		await choose(true);
	}
	await read();
}

/** Also "No thanks" to the offer. */
export async function turnOffPush() {
	await choose(false);
	await read();
	await forget();
}

/** Once, where someone is signed in (root layout): keeps the address at our server fresh. */
export function useKeepPush(userId: string | null) {
	useEffect(() => {
		if (!userId) return;
		me = userId;
		void (async () => {
			choice = (await SecureStore.getItemAsync(CHOICE).catch(() => null)) ?? '';
			await read();
			// On failure the next start tries again.
			if (now.state === 'on') await register().catch(() => {});
		})();
		const active = AppState.addEventListener('change', (s) => s === 'active' && void read());
		const leave = onLeave(async () => {
			me = null;
			now = { state: 'loading', offer: false };
			await forget();
		});
		return () => {
			active.remove();
			leave();
		};
	}, [userId]);
}

/** The phone itself shows friend requests and messages then, also while the app is in front. */
export const pushOn = () => now.state === 'on' && !!registered;

/** For the switch in Settings and the offer on Home. */
export const usePush = () => useSyncExternalStore(subscribe, () => now);
