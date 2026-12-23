import { page } from '$app/state';

/**
 * Notifications in this browser (Web Push; shown by src/service-worker.ts). The browser remembers who
 * last chose what, as `on:<user id>` or `off:<user id>`: that account gets its subscription back after
 * signing in again, any other one is asked first.
 */
const KEY = 'burble:push';

type State = 'off' | 'on' | 'blocked' | 'desktop' | 'install' | 'unsupported';

/** Who is signed in, as the server last said. */
let me: string | null = null;

function choice() {
	try {
		return localStorage.getItem(KEY) ?? '';
	} catch {
		return '';
	}
}

function choose(on: boolean, userId: string) {
	try {
		localStorage.setItem(KEY, `${on ? 'on' : 'off'}:${userId}`);
	} catch {
		// storage blocked: off again after a reload
	}
}

/** Has this user turned notifications on or off here, or dismissed the offer? */
export const hasChosen = (userId: string) => choice().endsWith(`:${userId}`);
export const declinePush = (userId: string) => choose(false, userId);

function read(): State {
	// Electron has the API but no push service behind it.
	if (window.desktop) return 'desktop';
	if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
		const iOS =
			/iPhone|iPad/.test(navigator.userAgent) ||
			(/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
		// iPhones only have it in an app on the Home Screen.
		return iOS && !matchMedia('(display-mode: standalone)').matches ? 'install' : 'unsupported';
	}
	if (Notification.permission === 'denied') return 'blocked';
	return Notification.permission === 'granted' && me && choice() === `on:${me}` ? 'on' : 'off';
}

let state = $state<State>('off');
export const push = {
	get state() {
		return state;
	}
};

/** Browser only: reads the state and follows permission changes made in the browser's own UI. */
export function watchPush() {
	const update = () => (state = read());
	update();
	let status: PermissionStatus | undefined;
	navigator.permissions
		?.query({ name: 'notifications' })
		.then((s) => (status = s).addEventListener('change', update))
		.catch(() => {});
	return () => status?.removeEventListener('change', update);
}

const send = (method: 'POST' | 'DELETE', body: unknown) =>
	fetch('/api/push', {
		method,
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});

const subscription = async () =>
	(await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();

async function subscribe() {
	// `ready` never fails: without a working service worker it just never comes.
	const { pushManager } = await new Promise<ServiceWorkerRegistration>((resolve, reject) => {
		navigator.serviceWorker.ready.then(resolve);
		setTimeout(() => reject(new Error('no service worker')), 10_000);
	});
	const get = () =>
		pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: page.data.pushKey });
	const sub = await get().catch(async (e) => {
		// Subscribed with an older key (the server's secret changed): start over.
		if (e?.name !== 'InvalidStateError') throw e;
		await (await pushManager.getSubscription())?.unsubscribe();
		return get();
	});
	const res = await send('POST', sub);
	if (!res.ok) throw new Error(`push ${res.status}`);
	me = (await res.json()).user as string;
}

/** From a click only: asks for permission. Throws if it couldn't be turned on. */
export async function turnOnPush() {
	const permission = await Notification.requestPermission();
	if (permission === 'granted') {
		await subscribe();
		choose(true, me!);
	}
	state = read();
}

export async function turnOffPush() {
	if (me) declinePush(me);
	state = read();
	const sub = await subscription();
	if (!sub) return;
	// If the server doesn't hear of it, the push service tells it the subscription is gone.
	await Promise.allSettled([send('DELETE', { endpoint: sub.endpoint }), sub.unsubscribe()]);
}

/**
 * After a load, sign-in or sign-out, on every page: renews the subscription of whoever turned it on,
 * or drops it if that's no longer who is signed in.
 */
export async function refreshPush() {
	if (page.url.pathname === '/login') navigator.clearAppBadge?.().catch(() => {});
	if (!choice().startsWith('on:')) return;
	const res = await fetch('/api/push');
	if (!res.ok) return; // next load tries again
	me = (await res.json()).user;
	state = read();
	if (choice() === `on:${me}`) {
		if (state === 'on') await subscribe();
	} else if (!me || (await subscription())) await forgetPush();
}

/** Signed out: nothing of this account stays on screen or arrives later. */
export async function forgetPush() {
	navigator.clearAppBadge?.().catch(() => {});
	const reg = await navigator.serviceWorker?.getRegistration();
	if (!reg) return;
	for (const n of await reg.getNotifications()) n.close();
	await (await subscription())?.unsubscribe();
}

/** Takes down notifications whose news was seen in the app. */
export async function tidyNotifications(seen: (tag: string) => boolean) {
	const reg = await navigator.serviceWorker?.getRegistration();
	for (const n of (await reg?.getNotifications()) ?? []) if (seen(n.tag)) n.close();
}
