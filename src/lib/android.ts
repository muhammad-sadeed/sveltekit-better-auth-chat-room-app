import { browser } from '$app/env';

// Renamed with the cookie: installed web apps used to start at `?source=twa` and were flagged.
const KEY = 'p2p:twa';

/**
 * Client-only. True inside the Android app: the TWA starts at `/?source=twa`, and
 * hooks.server.ts sets a cookie for it too, so the flag survives the redirect to /login.
 * Old iPhone/desktop installs may keep launching with that URL, hence the user agent check (not
 * `Android`: tablets in desktop mode say Linux).
 */
export function isAndroidApp() {
	if (!browser || /iPhone|iPad|Macintosh|Windows/.test(navigator.userAgent)) return false;
	try {
		if (
			new URLSearchParams(location.search).get('source') === 'twa' ||
			document.cookie.split('; ').includes('p2p_twa=1')
		)
			localStorage.setItem(KEY, '1');
		return localStorage.getItem(KEY) === '1';
	} catch {
		return false;
	}
}
