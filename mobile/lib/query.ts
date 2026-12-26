import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { ApiError, call } from './api.ts';
import type { Api } from './types.ts';

type Entry = { data?: unknown; error?: ApiError; at: number; busy?: Promise<unknown> };
type Name = keyof Api;
type Args<K extends Name> = Api[K][0] extends void ? [] : [Api[K][0]];

const entries = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();
let account = 0; // answers for an earlier account are dropped

const keyOf = (name: Name, arg?: unknown) => name + JSON.stringify(arg ?? null);
function put(key: string, entry: Entry) {
	entries.set(key, entry);
	listeners.get(key)?.forEach((fn) => fn());
}

/** Fetches now (or joins the fetch that's running). Never throws: the error is in the entry. */
export function refresh<K extends Name>(name: K, ...args: Args<K>): Promise<void> {
	const key = keyOf(name, args[0]);
	const old = entries.get(key);
	if (old?.busy) return old.busy as Promise<void>;
	const asked = account;
	const busy = (call as (n: Name, a?: unknown) => Promise<unknown>)(name, args[0]).then(
		(data) => {
			if (asked === account) put(key, { data, at: Date.now() });
		},
		(error) => {
			// What we had stays on screen.
			if (asked === account)
				put(key, { ...entries.get(key), error, at: Date.now(), busy: undefined });
		}
	);
	entries.set(key, { at: 0, ...old, busy });
	return busy;
}

/** After a change of ours: an answer already under way may be from before it, so asks once more. */
export async function reload<K extends Name>(name: K, ...args: Args<K>) {
	await entries.get(keyOf(name, args[0]))?.busy;
	await refresh(name, ...args);
}

/** Changes what's shown at once; the next fetch replaces it. */
export function patch<K extends Name>(
	name: K,
	arg: Api[K][0] extends void ? undefined : Api[K][0],
	change: (data: Api[K][1]) => Api[K][1]
) {
	const key = keyOf(name, arg);
	const old = entries.get(key);
	if (old?.data !== undefined) put(key, { ...old, data: change(old.data as Api[K][1]) });
}

export const peek = <K extends Name>(name: K, ...args: Args<K>) =>
	entries.get(keyOf(name, args[0]))?.data as Api[K][1] | undefined;

/** On sign-in and sign-out. */
export function forgetAll() {
	account++;
	const keys = [...entries.keys()];
	entries.clear();
	for (const key of keys) listeners.get(key)?.forEach((fn) => fn());
}

/** Runs while the app is open: now, every `ms`, and on coming back to it. */
export function useWhileOpen(fn: () => void, ms: number, on = true) {
	useEffect(() => {
		if (!on) return;
		let timer: ReturnType<typeof setInterval> | undefined;
		const start = () => {
			clearInterval(timer);
			fn();
			timer = setInterval(fn, ms);
		};
		if (AppState.currentState === 'active') start();
		const sub = AppState.addEventListener('change', (s) =>
			s === 'active' ? start() : clearInterval(timer)
		);
		return () => {
			clearInterval(timer);
			sub.remove();
		};
	}, [fn, ms, on]);
}

/**
 * One of the server's queries, shared by every screen that asks for the same. Fetched when the screen
 * comes to the front, then every `every` ms while it's there and the app is open.
 */
export function useQuery<K extends Name>(
	name: K,
	arg: Args<K>[0],
	{ every = 30_000, on = true } = {}
) {
	const key = keyOf(name, arg);
	const entry = useSyncExternalStore(
		useCallback(
			(fn) => {
				const set = listeners.get(key) ?? new Set();
				listeners.set(key, set.add(fn));
				return () => void set.delete(fn);
			},
			[key]
		),
		() => entries.get(key)
	);
	const again = useCallback(
		() => void refresh(name, ...((arg === undefined ? [] : [arg]) as Args<K>)),
		// `key` stands for `arg`, which may be a new object each time.
		[key]
	);
	useWhileOpen(again, every, useIsFocused() && on);
	return { data: entry?.data as Api[K][1] | undefined, error: entry?.error, refresh: again };
}
