/// <reference lib="webworker" />
import type { PushMessage } from '#lib/server/push-pure.ts';

// Notifications while Burble is closed or in the background, and a "can't connect" page. Nothing is
// cached, so it can never serve old app code or another account's page.

const sw = self as unknown as ServiceWorkerGlobalScope;

// No state to hand over between versions: a new one takes over at once.
sw.addEventListener('install', () => void sw.skipWaiting());
sw.addEventListener('activate', (event) =>
	event.waitUntil(
		Promise.all([
			sw.clients.claim(),
			// Off: a navigation that fetch below leaves alone would drop the preloaded answer and ask again,
			// using up one-time links (Google's sign-in code, /api/handoff).
			sw.registration.navigationPreload?.disable()
		])
	)
);

/** Pop-outs have their own error handling and show no toasts. */
const isPopout = (url: string) => new URL(url).searchParams.has('overlay');

sw.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.mode !== 'navigate' || request.method !== 'GET') return;
	if (new URL(request.url).pathname.startsWith('/api/') || isPopout(request.url)) return;
	event.respondWith(
		fetch(request).catch(
			() =>
				new Response(OFFLINE_PAGE, {
					status: 503,
					headers: { 'content-type': 'text/html; charset=utf-8' }
				})
		)
	);
});

const windows = () => sw.clients.matchAll({ type: 'window', includeUncontrolled: true });

/** Safari, and every browser on iPhone. */
const WEBKIT = /AppleWebKit/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent);
/** When the newest news of a tag happened, for what arrives out of order (until the worker stops). */
const newest = new Map<string, number>();
let queue = Promise.resolve();

sw.addEventListener('push', (event) => {
	const message = event.data?.json() as PushMessage | undefined;
	if (!message) return;
	// One at a time: a ring and its end can arrive together.
	const job = queue.then(() => show(message));
	queue = job.catch(() => {});
	event.waitUntil(job);
});

async function show({ title, body, tag, url, close, at = 0, ...options }: PushMessage) {
	const ring = !!options.sticky;
	const onScreen = await sw.registration.getNotifications({ tag });
	const last = Math.max(newest.get(tag) ?? 0, ...onScreen.map((n) => n.data?.at ?? 0));
	// A ring that's over already (45 s: RING_MS), or anything that something newer has replaced.
	const late = at < last || (ring && Date.now() > at + 45_000);
	newest.set(tag, Math.max(last, at));
	// Looking at Burble: the app's own toasts, sounds and call bar tell them.
	const looking = (await windows()).some(
		(c) => c.visibilityState === 'visible' && !isPopout(c.url)
	);
	const put = (tag: string, silent = options.silent) =>
		sw.registration.showNotification(title, {
			body,
			tag,
			silent,
			renotify: options.renotify,
			requireInteraction: options.sticky,
			icon: '/icon-192.png',
			badge: '/badge-96.png', // Android status bar: only its alpha is used
			data: { url, at, ring }
		} as NotificationOptions);

	if (!late && !close && !looking) {
		await put(tag);
		if (tag.startsWith('dm:')) await navigator.setAppBadge?.();
		return;
	}
	// Nothing to show. Browsers punish that, WebKit even with Burble in front (it ends the subscription
	// after a few): show it without a sound and take it down at once. Own tag: it replaces nothing.
	if (WEBKIT || !looking) {
		await put('quiet', true);
		for (const n of await sw.registration.getNotifications({ tag: 'quiet' })) n.close();
	}
	// What it's news about, e.g. a ring shown before they opened the app. The end of a ring leaves an
	// earlier "Missed call" alone.
	if (!late) for (const n of onScreen) if (!close || n.data?.ring) n.close();
}

sw.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const url = new URL(event.notification.data?.url ?? '/', location.origin);
	if (url.origin === location.origin) event.waitUntil(open(url));
});

async function open(url: URL) {
	// `client.url` is the page a window loaded first, not where it is now: ask. No answer from a window
	// in a room (don't pull them out of it), an error page or a frozen tab.
	const free = (client: WindowClient) =>
		new Promise<WindowClient>((resolve) => {
			const { port1, port2 } = new MessageChannel();
			port1.onmessage = () => resolve(client);
			client.postMessage({ free: true }, [port2]);
		});
	const none = new Promise<null>((resolve) => setTimeout(resolve, 500, null));
	const all = await windows();
	const client = all.length ? await Promise.race([none, ...all.map(free)]) : null;
	if (!client) return void (await sw.clients.openWindow(url));
	await client.focus();
	// The page navigates itself, so a call in it goes on.
	client.postMessage({ goto: url.pathname });
}

// The push service replaced this browser's subscription. The server takes the new one only if the old
// one belongs to whoever is signed in (else, or without either, the next page load sorts it out).
sw.addEventListener('pushsubscriptionchange', (e) => {
	const event = e as ExtendableEvent & {
		oldSubscription?: PushSubscription;
		newSubscription?: PushSubscription;
	};
	event.waitUntil(
		(async () => {
			const options = event.oldSubscription?.options;
			const sub =
				event.newSubscription ??
				(options && (await sw.registration.pushManager.subscribe(options)));
			if (sub && event.oldSubscription)
				await fetch('/api/push', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ ...sub.toJSON(), old: event.oldSubscription.endpoint })
				});
		})()
	);
});

/**
 * No app code or Tailwind here: colors inlined, like the maintenance page (hooks.server.ts). Reloads a
 * second after `online`: the first request right after it still fails.
 */
const OFFLINE_PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Can't connect · Burble</title>
<style>
:root{color-scheme:light dark;--bg:oklch(1 0 0);--fg:oklch(0.145 0 0)}
@media (prefers-color-scheme:dark){:root{--bg:oklch(0.145 0 0);--fg:oklch(0.985 0 0)}}
body{box-sizing:border-box;display:flex;min-height:100dvh;flex-direction:column;align-items:center;justify-content:center;gap:1rem;margin:0;padding:1rem;font:16px system-ui,sans-serif;text-align:center;background:var(--bg);color:var(--fg)}
h1{margin:0;font-size:1.5rem;font-weight:600}
p{margin:0;opacity:.7}
a{padding:.75rem 1.25rem;border:1px solid color-mix(in srgb,var(--fg) 20%,transparent);border-radius:9999px;color:inherit;font-size:.875rem;text-decoration:none}
</style>
<svg width="40" height="40" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="17" height="17" rx="4" fill-opacity=".4"/><rect x="12" y="12" width="17" height="17" rx="4" fill-opacity=".7"/><path d="M12 16a4 4 0 0 1 4-4h4v4a4 4 0 0 1-4 4h-4z"/></svg>
<h1>Can't connect</h1>
<p>Check your internet connection.</p>
<a href="">Try again</a>
<script>addEventListener('online',()=>setTimeout(()=>location.reload(),1000))</script>
</html>`;
