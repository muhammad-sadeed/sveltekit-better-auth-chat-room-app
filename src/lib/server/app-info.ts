import { waitUntil } from '@vercel/functions';

// What the native app asks to learn whether it's too old. Dependency-free (unit tested).

/** Raise it when a server change breaks older apps. */
export const MIN_APP_VERSION = '1.0.0';

const REPO = 'muhammad-sadeed/sveltekit-better-auth-chat-room-app';
const HOUR = 3600_000;

type Latest = { version: string; url: string };

/** The Android app in GitHub's "latest release" answer, or null if it has none. */
export function latestRelease(release: unknown): Latest | null {
	const { tag_name, assets } = (release ?? {}) as {
		tag_name?: unknown;
		assets?: { name?: unknown; browser_download_url?: unknown }[];
	};
	const version = /^v(\d+\.\d+\.\d+)$/.exec(String(tag_name))?.[1];
	const url = (Array.isArray(assets) ? assets : []).find((a) =>
		String(a?.name).endsWith('.apk')
	)?.browser_download_url;
	if (!version || !String(url).startsWith(`https://github.com/${REPO}/releases/download/`))
		return null;
	return { version, url: String(url) };
}

let latest: Latest | null = null;
let asked = 0;
let refreshing: Promise<void> | undefined;

async function refresh() {
	try {
		const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
			headers: { accept: 'application/vnd.github+json', 'user-agent': 'burble-server' },
			signal: AbortSignal.timeout(5000)
		});
		if (!res.ok) throw new Error(String(res.status));
		latest = latestRelease(await res.json());
	} catch (e) {
		console.error('latest release not fetched:', (e as Error)?.message.slice(0, 20));
	}
	asked = Date.now(); // after a failure too: GitHub limits how often it's asked
}

/** Never slow: answers with what it has, and refreshes it in the background once an hour. */
export async function appInfo() {
	if (Date.now() - asked > HOUR && !refreshing) {
		refreshing = refresh().finally(() => (refreshing = undefined));
		waitUntil(refreshing);
	}
	// A new server instance has nothing yet: GitHub gets a moment.
	if (!asked) await Promise.race([refreshing, new Promise((r) => setTimeout(r, 1000))]);
	return { minVersion: MIN_APP_VERSION, latest };
}
