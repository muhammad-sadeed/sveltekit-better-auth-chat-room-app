import { browser } from '$app/env';

const KEY = 'p2p:android';

/**
 * Client-only. True inside the Android app: the TWA starts at `/?source=twa`, and
 * hooks.server.ts sets a cookie for it too, so the flag survives the redirect to /login.
 */
export function isAndroidApp() {
	if (!browser) return false;
	try {
		if (
			new URLSearchParams(location.search).get('source') === 'twa' ||
			document.cookie.split('; ').includes('p2p_android=1')
		)
			localStorage.setItem(KEY, '1');
		return localStorage.getItem(KEY) === '1';
	} catch {
		return false;
	}
}
