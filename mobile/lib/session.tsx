import * as SecureStore from 'expo-secure-store';
import {
	createContext,
	use,
	useCallback,
	useEffect,
	useMemo,
	useState,
	type ReactNode
} from 'react';
import { setNativeSession } from '~/modules/burble-native/index.ts';
import { ApiError, call, setToken, whenGated, whenSignedOut } from './api.ts';
import { forgetAll } from './query.ts';
import type { Me } from './types.ts';

// The token lives in Android's Keystore / the iPhone's Keychain.
const KEY = 'session';

type Session = {
	/** loading: reading the stored token. offline: signed in, but `me` was never loaded. */
	state: 'loading' | 'out' | 'in' | 'offline';
	me: Me | null;
	/** After any sign-in. */
	enter: (token: string) => Promise<void>;
	/** Signs out here, and on the server if it can be reached. */
	leave: () => Promise<void>;
	reloadMe: () => Promise<void>;
};
const Context = createContext<Session | null>(null);
export const useSession = () => use(Context)!;
/** For screens behind the sign-in. */
export const useMe = () => useSession().me!;

/** Run before the token goes: hang up, stop notifications. */
const leaving = new Set<() => unknown>();
export function onLeave(fn: () => unknown) {
	leaving.add(fn);
	return () => void leaving.delete(fn);
}

export function SessionProvider({ children }: { children: ReactNode }) {
	const [state, setState] = useState<Session['state']>('loading');
	const [me, setMe] = useState<Me | null>(null);

	const drop = useCallback(async () => {
		setToken(null);
		setMe(null);
		setState('out');
		forgetAll();
		// Also when nobody got in: a session refused on opening the app leaves its notifications behind.
		await setNativeSession(null).catch(() => {});
		await SecureStore.deleteItemAsync(KEY).catch(() => {});
	}, []);

	const reloadMe = useCallback(async () => {
		try {
			setMe(await call('me'));
			setState('in');
		} catch (e) {
			if (!(e instanceof ApiError) || e.code !== 'signin')
				setState((s) => (s === 'in' ? s : 'offline'));
		}
	}, []);

	const enter = useCallback(
		async (token: string) => {
			forgetAll();
			// Readable while the phone is locked: a call can start the app then (iPhone).
			// If it can't be stored (a sideloaded app's Keychain), they're signed in until the app is closed.
			await SecureStore.setItemAsync(KEY, token, {
				keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY
			}).catch(() => {});
			setToken(token);
			await reloadMe();
		},
		[reloadMe]
	);

	const leave = useCallback(async () => {
		await Promise.allSettled([...leaving].map(async (fn) => fn()));
		await call('signOut').catch(() => {});
		await drop();
	}, [drop]);

	useEffect(() => {
		whenSignedOut(() => {
			for (const fn of leaving) Promise.resolve(fn()).catch(() => {});
			void drop();
		});
		whenGated(() => void reloadMe()); // `me` then leads to the welcome screen
		// Unreadable after a restore to another phone: that's signed out.
		void SecureStore.getItemAsync(KEY)
			.catch(() => null)
			.then((token) => {
				if (!token) return setState('out');
				setToken(token);
				return reloadMe();
			});
	}, [drop, reloadMe]);

	const value = useMemo(
		() => ({ state, me, enter, leave, reloadMe }),
		[state, me, enter, leave, reloadMe]
	);
	return <Context value={value}>{children}</Context>;
}
