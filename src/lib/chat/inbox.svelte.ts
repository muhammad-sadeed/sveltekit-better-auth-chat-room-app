import { INBOX_RELAYS, coalesce, parsePoke, subscribeMsg, type PokeKind } from './inbox-pure.ts';

/** Same poke kind is acted on at most once per this (a ring + quick cancel shows within it). */
const COALESCE_MS = 2_000;
const MAX_BACKOFF_MS = 30_000;
/** Delivery check: I poke myself this often; no echo within ECHO_MS = treat as disconnected. */
const PING_MS = 60_000;
const ECHO_MS = 5_000;

/**
 * "Pokes" over public Nostr relays: a friend's tab tells mine that something changed (`call`: our
 * call's ring/answer/end; `dm`: new message) and mine refetches it from the server. A poke holds no
 * data, so forged or replayed ones only cause a refetch; polling stays on as the fallback.
 * Relays see the per-user topic and when pokes happen, nothing else (no user ids, no content).
 */
class Inbox {
	/**
	 * Subscribed on a relay and my own pokes come back: pages may poll slowly. A relay that takes
	 * the subscription but doesn't deliver fails the ping check and turns this off.
	 */
	connected = $state(false);
	#delivering = false;
	#pingTimer: ReturnType<typeof setInterval> | null = null;
	#echoTimer: ReturnType<typeof setTimeout> | null = null;

	#topic: string | null = null;
	#sockets = new Map<string, WebSocket>();
	#live = new Set<string>();
	#retry = new Map<string, { ms: number; timer: ReturnType<typeof setTimeout> | null }>();
	#subId = crypto.randomUUID().replaceAll('-', '').slice(0, 16);
	#handlers: Record<PokeKind, Set<() => void>> = {
		call: new Set(),
		dm: new Set(),
		friend: new Set(),
		ping: new Set()
	};
	#fire: Record<PokeKind, () => void> = {
		call: coalesce(() => this.#handlers.call.forEach((f) => f()), COALESCE_MS),
		dm: coalesce(() => this.#handlers.dm.forEach((f) => f()), COALESCE_MS),
		friend: coalesce(() => this.#handlers.friend.forEach((f) => f()), COALESCE_MS),
		ping: () => {}
	};

	/** Starts (or switches) listening on my topic; null stops. */
	listen(topic: string | null) {
		if (topic === this.#topic) return;
		this.#stop();
		this.#topic = topic;
		if (topic) for (const url of INBOX_RELAYS) this.#open(url);
	}

	/** Runs `fn` on each (coalesced) poke of this kind. Returns the unsubscribe. */
	on(kind: PokeKind, fn: () => void) {
		this.#handlers[kind].add(fn);
		return () => void this.#handlers[kind].delete(fn);
	}

	/** Tells a friend's tabs to refetch. Best effort: lost pokes are caught by polling. */
	async poke(topic: string | null | undefined, kind: PokeKind) {
		if (!topic || !this.#topic) return;
		try {
			// Signing (secp256k1) comes with trystero, loaded only when there's something to send.
			const { createEvent } = await import('trystero');
			const event = await createEvent(topic, JSON.stringify({ k: kind }));
			for (const ws of this.#sockets.values()) if (ws.readyState === WebSocket.OPEN) ws.send(event);
		} catch {
			// polling catches up
		}
	}

	#open(url: string) {
		const topic = this.#topic!;
		let ws: WebSocket;
		try {
			ws = new WebSocket(url);
		} catch {
			return this.#reconnect(url);
		}
		this.#sockets.set(url, ws);
		ws.onopen = () => ws.send(subscribeMsg(this.#subId, topic, Math.floor(Date.now() / 1000) - 5));
		ws.onmessage = (e) => {
			if (typeof e.data === 'string' && e.data.startsWith('["EOSE"')) {
				this.#live.add(url);
				this.#retry.delete(url); // healthy again: reset backoff
				if (!this.#pingTimer) {
					this.#ping();
					this.#pingTimer = setInterval(() => this.#ping(), PING_MS);
				}
				return;
			}
			if (typeof e.data === 'string' && e.data.startsWith('["CLOSED"')) return ws.close();
			const kind = parsePoke(e.data, this.#subId, topic);
			if (!kind) return;
			// Anything arriving proves delivery (including other tabs' pings).
			if (this.#echoTimer) clearTimeout(this.#echoTimer);
			this.#echoTimer = null;
			this.#delivering = true;
			this.#update();
			this.#fire[kind]();
		};
		ws.onclose = () => {
			if (this.#sockets.get(url) !== ws) return; // replaced or stopped
			this.#sockets.delete(url);
			this.#live.delete(url);
			this.#update();
			this.#reconnect(url);
		};
	}

	#update() {
		this.connected = this.#live.size > 0 && this.#delivering;
	}

	/** Pokes my own topic; without an echo in ECHO_MS, pages go back to fast polling. */
	#ping() {
		if (!this.#topic || this.#echoTimer) return;
		void this.poke(this.#topic, 'ping');
		this.#echoTimer = setTimeout(() => {
			this.#echoTimer = null;
			this.#delivering = false;
			this.#update();
		}, ECHO_MS);
	}

	#reconnect(url: string) {
		const r = this.#retry.get(url) ?? { ms: 500, timer: null };
		r.ms = Math.min(r.ms * 2, MAX_BACKOFF_MS);
		r.timer = setTimeout(() => {
			r.timer = null;
			if (this.#topic) this.#open(url);
		}, r.ms);
		this.#retry.set(url, r);
	}

	#stop() {
		for (const r of this.#retry.values()) if (r.timer) clearTimeout(r.timer);
		this.#retry.clear();
		const sockets = [...this.#sockets.values()];
		this.#sockets.clear();
		this.#live.clear();
		if (this.#pingTimer) clearInterval(this.#pingTimer);
		if (this.#echoTimer) clearTimeout(this.#echoTimer);
		this.#pingTimer = this.#echoTimer = null;
		this.#delivering = false;
		this.connected = false;
		for (const ws of sockets) ws.close();
		this.#topic = null;
	}
}

export const inbox = new Inbox();

/**
 * Calls `fn` every `fastMs`, or only every `slowMs` while the inbox is connected (pokes then bring
 * changes right away). Goes back to fast on the next tick after a disconnect, or after `fn`
 * resolves `false` (failed, e.g. 429: retry soon). Returns the stop.
 */
export function pollEvery(fn: () => unknown, fastMs: number, slowMs: number) {
	let last = Date.now();
	const timer = setInterval(async () => {
		if (inbox.connected && Date.now() - last < slowMs) return;
		last = Date.now();
		if ((await fn()) === false) last = 0;
	}, fastMs);
	return () => clearInterval(timer);
}
