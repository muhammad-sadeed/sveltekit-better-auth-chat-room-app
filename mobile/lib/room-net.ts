import { getRelaySockets, pauseRelayReconnection, resumeRelayReconnection } from 'trystero';

/** trystero's relays: how rooms and calls find each other. One set of sockets for all of them. */

/** Without any relay for this long, we're offline. */
const OFFLINE_MS = 5000;

type User = { tick: (now: number) => void; back: () => void };
const users = new Set<User>();
let timer: ReturnType<typeof setInterval> | undefined;
let downSince = 0;
let nextTry = 0;
/** The next relay that answers means: the network is back. */
let expecting = false;
/** Null: no relay has answered yet. */
let state: boolean | null = null;

export const online = () => state;

/** Cuts trystero off from the relays until `resumeRelayReconnection()`. */
function drop() {
	pauseRelayReconnection();
	for (const socket of Object.values(getRelaySockets()) as WebSocket[]) {
		// Told at once: a dead socket can take a minute to notice.
		const lost = socket.onclose as (() => void) | null;
		socket.onclose = null;
		socket.close();
		lost?.();
	}
}

/** For when the sockets may be dead without knowing it. Rooms hear `back` once a relay answers. */
export function reconnect() {
	if (state === false) {
		nextTry = 0; // already trying, but not in this moment
		return;
	}
	expecting = true;
	downSince = 0;
	drop();
	resumeRelayReconnection();
}

function tick() {
	const now = Date.now();
	const open = (Object.values(getRelaySockets()) as WebSocket[]).some((s) => s.readyState === 1);
	if (open) {
		if (state === false) resumeRelayReconnection();
		const back = expecting || state === false;
		downSince = 0;
		expecting = false;
		state = true;
		if (back) for (const user of [...users]) user.back();
	} else {
		downSince ||= now;
		if (now - downSince > OFFLINE_MS) state = false;
		if (state === false && now >= nextTry) {
			// trystero waits longer and longer (up to a minute) between tries. Paused, its closed sockets
			// wait for the next resume instead, so all of them try again now.
			nextTry = now + (now - downSince < 60_000 ? 4000 : 15_000);
			resumeRelayReconnection();
			setTimeout(() => state === false && users.size && pauseRelayReconnection(), 0);
		}
	}
	for (const user of [...users]) user.tick(now);
}

/** Keeps the relays connected while in a room. Returns the opposite. */
export function holdRelays(user: User) {
	if (!users.size) {
		downSince = 0;
		expecting = false;
		state = null;
		resumeRelayReconnection();
		timer = setInterval(tick, 1000);
	}
	users.add(user);
	return () => {
		if (!users.delete(user) || users.size) return;
		clearInterval(timer);
		drop();
	};
}
