import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { createEvent } from 'trystero';
import {
	INBOX_RELAYS,
	coalesce,
	parsePoke,
	subscribeMsg,
	type PokeKind
} from '#src/chat/inbox-pure.ts';
import { newId } from '#src/chat/protocol.ts';
import { TEST_RELAYS } from './config.ts';
import { reload } from './query.ts';

// "Pokes" over public Nostr relays, as in the website's `chat/inbox.svelte.ts`: friends tell my phone that
// something changed (never what), and it asks the server. Polling stays on as the fallback. The sockets
// are open while the app is on screen or in a call; hidden, notifications take over.

/** The same kind is acted on at most once per this. */
const COALESCE_MS = 2_000;
const MAX_BACKOFF_MS = 30_000;
/** Delivery check: I poke myself this often; no echo within ECHO_MS = not connected. */
const PING_MS = 60_000;
const ECHO_MS = 5_000;
/** A poke with no relay to go to waits this long for one: the app was opened by "Answer", say. */
const UNSENT_MS = 20_000;
const URLS = TEST_RELAYS?.slice(0, INBOX_RELAYS.length) ?? INBOX_RELAYS;

const subId = newId().replaceAll('-', '').slice(0, 16);
const sockets = new Map<string, WebSocket>();
const live = new Set<string>();
const retry = new Map<string, { ms: number; timer?: ReturnType<typeof setTimeout> }>();
const unsent: { to: string; kind: PokeKind; at: number }[] = [];
let topic: string | null = null;
let held = false;
let running = false;
let delivering = false;
let connected = false;
let pingTimer: ReturnType<typeof setInterval> | undefined;
let echoTimer: ReturnType<typeof setTimeout> | undefined;

const changed = new Set<() => void>();
const handlers: Record<PokeKind, Set<() => void>> = {
	call: new Set(),
	dm: new Set(),
	friend: new Set(),
	ping: new Set()
};
const fireLater = (kind: PokeKind) =>
	coalesce(() => handlers[kind].forEach((fn) => fn()), COALESCE_MS);
const fire = {
	call: fireLater('call'),
	dm: fireLater('dm'),
	friend: fireLater('friend'),
	ping: () => {}
};

function update() {
	const now = live.size > 0 && delivering;
	if (now === connected) return;
	connected = now;
	changed.forEach((fn) => fn());
}

function open(url: string) {
	const mine = topic!;
	const ws = new WebSocket(url);
	sockets.set(url, ws);
	const current = () => sockets.get(url) === ws; // not replaced or stopped
	ws.onopen = () =>
		current() && ws.send(subscribeMsg(subId, mine, Math.floor(Date.now() / 1000) - 5));
	ws.onmessage = ({ data }) => {
		if (!current() || typeof data !== 'string') return;
		if (data.startsWith('["EOSE"')) {
			live.add(url);
			const now = Date.now();
			for (const p of unsent.splice(0)) if (now - p.at < UNSENT_MS) void poke(p.to, p.kind);
			pingTimer ??= setInterval(ping, PING_MS);
			if (!delivering) ping();
			return;
		}
		if (data.startsWith('["CLOSED"')) return lost(url);
		const kind = parsePoke(data, subId, mine);
		if (!kind) return;
		// Anything arriving proves delivery.
		retry.delete(url);
		clearTimeout(echoTimer);
		echoTimer = undefined;
		delivering = true;
		update();
		fire[kind]();
	};
	ws.onclose = () => current() && lost(url);
}

/** Closes it and tries again later. A dead socket can take minutes to say that it closed. */
function lost(url: string) {
	const ws = sockets.get(url);
	sockets.delete(url);
	live.delete(url);
	ws?.close();
	if (!live.size) {
		// Delivery has to be shown again by whatever comes back.
		clearTimeout(echoTimer);
		echoTimer = undefined;
		delivering = false;
	}
	update();
	const r = retry.get(url) ?? { ms: 500 };
	r.ms = Math.min(r.ms * 2, MAX_BACKOFF_MS);
	r.timer = setTimeout(() => open(url), r.ms);
	retry.set(url, r);
}

function ping() {
	if (echoTimer) return;
	void poke(topic, 'ping');
	echoTimer = setTimeout(() => {
		echoTimer = undefined;
		delivering = false;
		update();
		// Phones change networks, which can leave sockets that look open and carry nothing.
		for (const url of [...sockets.keys()]) lost(url);
	}, ECHO_MS);
}

function stop() {
	running = false;
	for (const r of retry.values()) clearTimeout(r.timer);
	retry.clear();
	const old = [...sockets.values()];
	sockets.clear();
	live.clear();
	clearInterval(pingTimer);
	clearTimeout(echoTimer);
	pingTimer = echoTimer = undefined;
	delivering = false;
	update();
	for (const ws of old) ws.close();
}

function sync() {
	const wanted = !!topic && (held || AppState.currentState !== 'background');
	if (wanted === running) return;
	if (!wanted) return stop();
	running = true;
	for (const url of URLS) open(url);
}
AppState.addEventListener('change', sync);

/** Tells a friend's devices (or my other ones) to ask the server. Best effort: they poll too. */
export async function poke(to: string | null | undefined, kind: PokeKind) {
	if (!to) return;
	try {
		const event = await createEvent(to, JSON.stringify({ k: kind }));
		const open = [...sockets.values()].filter((ws) => ws.readyState === WebSocket.OPEN);
		if (!open.length && kind !== 'ping') unsent.push({ to, kind, at: Date.now() });
		for (const ws of open) ws.send(event);
	} catch {
		// polling catches up
	}
}

/** For call.ts, which knows my topic and when a call needs it while the app is hidden. */
export const inbox = {
	get connected() {
		return connected;
	},
	poke,
	/** My topic (a new one after unfriending someone); null when signed out. */
	listen(next: string | null) {
		if (next === topic) return;
		stop();
		if (!next) unsent.length = 0;
		topic = next;
		sync();
	},
	hold(on: boolean) {
		held = on;
		sync();
	}
};

/** Runs `fn` each time pokes start to arrive: any sent before that were missed. */
export const onConnected = (fn: () => void) => void changed.add(() => connected && fn());

/** Runs `fn` on each (coalesced) poke of this kind. Returns the unsubscribe. */
export function onPoke(kind: PokeKind, fn: () => void) {
	handlers[kind].add(fn);
	return () => void handlers[kind].delete(fn);
}

/** Pokes bring changes at once, so screens may ask less often: `pollEvery(connected, 3000, 10_000)`. */
export const useInboxConnected = () =>
	useSyncExternalStore(
		(fn) => (changed.add(fn), () => void changed.delete(fn)),
		() => connected
	);
export const pollEvery = (connected: boolean, fast: number, slow: number) =>
	connected ? slow : fast;

let chat: string | null = null;
/** The chat on screen, if any. notify.ts keeps it. */
export const openChat = () => chat;
export const setOpenChat = (username: string | null) => void (chat = username);

// Only while someone looks at it: asking for a chat marks it read.
const refetchChat = () => {
	if (chat && AppState.currentState === 'active') void reload('dmThread', chat);
};
onPoke('call', refetchChat); // its call banner
onPoke('dm', refetchChat);
onPoke('dm', () => void reload('friends'));
onPoke('friend', () => void reload('friends'));
