import * as SecureStore from 'expo-secure-store';
import { useCallback, useState, useSyncExternalStore } from 'react';
import { parseLastRoom } from '#src/last-room.ts';
import { useWhileOpen } from './query.ts';

// The last room each account had open on this phone, so home can offer a way back after leaving
// by accident (the website's last-room.ts, kept in SecureStore).
const keyOf = (userId: string) => `last-room.${userId}`;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));

function read(userId: string) {
	try {
		return parseLastRoom(SecureStore.getItem(keyOf(userId)));
	} catch {
		return null;
	}
}

/** The room screen calls this on joining and then now and again: the offer lasts 25 min from the last call. */
export function rememberRoom(userId: string, code: string) {
	try {
		SecureStore.setItem(keyOf(userId), JSON.stringify({ code, seen: Date.now() }));
	} catch {
		// nothing to offer later
	}
	changed();
}

/** Drops the offer (dismissed, or the room is gone). With `code`, only if that's the one kept. */
export function forgetRoom(userId: string, code?: string) {
	if (code && read(userId) !== code) return;
	void SecureStore.deleteItemAsync(keyOf(userId))
		.catch(() => {})
		.then(changed);
}

/** The code to offer, or null. `on`: the screen showing it is in front. */
export function useLastRoom(userId: string, on: boolean) {
	const code = useSyncExternalStore(subscribe, () => read(userId));
	const [, setTick] = useState(0);
	// It expires while we look at it.
	useWhileOpen(
		useCallback(() => setTick((n) => n + 1), []),
		15_000,
		on
	);
	return code;
}

/** As rooms show it: `PFA94 79MJ6`. */
export const formatCode = (code: string) => {
	const half = Math.ceil(code.length / 2);
	return `${code.slice(0, half)} ${code.slice(half)}`;
};
