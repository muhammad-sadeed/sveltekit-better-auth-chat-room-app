/**
 * Public Nostr relays used for room/call signaling (trystero) and pokes. Picked by a live probe
 * (Dec 2026): connect + publish/receive round trip, all answered in < 0.5 s. trystero's default
 * list has several dead ones (relay.aarpia.com, …) that slowed connections down.
 * Both peers must share relays, so changing this splits clients on old and new deploys until reload.
 */
export const RELAYS = [
	'wss://relay.damus.io',
	'wss://nos.lol',
	'wss://relay.primal.net',
	'wss://nostr.mom',
	'wss://relay.snort.social',
	// One of the 5 trystero picked by default for our appId, so clients on the previous deploy still
	// meet new ones. Can go once everyone has reloaded.
	'wss://relay.layer.systems'
];

/** Relays the inbox subscribes and publishes on. */
export const INBOX_RELAYS = RELAYS.slice(0, 3);

/** `ping`: my own delivery check (see inbox.svelte.ts), ignored otherwise. */
export type PokeKind = 'call' | 'dm' | 'friend' | 'ping';

/** Event kind for a topic: same formula as @trystero-p2p/nostr (20000–29999, ephemeral: not stored). */
export const topicKind = (topic: string) =>
	(topic.split('').reduce((a, c) => a + c.charCodeAt(0), 0) % 10_000) + 20_000;

/** Nostr REQ for pokes to `topic` from now on. */
export const subscribeMsg = (subId: string, topic: string, since: number) =>
	JSON.stringify(['REQ', subId, { kinds: [topicKind(topic)], since, '#x': [topic] }]);

/**
 * The poke kind in a relay message, or null for anything else (other subscriptions/topics, relay
 * notices, junk). Anyone can publish to a topic, so the result only ever triggers a refetch.
 */
export function parsePoke(raw: unknown, subId: string, topic: string): PokeKind | null {
	if (typeof raw !== 'string' || raw.length > 4096) return null;
	let msg: unknown;
	try {
		msg = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!Array.isArray(msg) || msg[0] !== 'EVENT' || msg[1] !== subId) return null;
	const ev = msg[2] as { tags?: unknown; content?: unknown } | null;
	if (!ev || typeof ev !== 'object' || !Array.isArray(ev.tags)) return null;
	if (!ev.tags.some((t) => Array.isArray(t) && t[0] === 'x' && t[1] === topic)) return null;
	if (typeof ev.content !== 'string') return null;
	try {
		const k = (JSON.parse(ev.content) as { k?: unknown })?.k;
		return k === 'call' || k === 'dm' || k === 'friend' || k === 'ping' ? k : null;
	} catch {
		return null;
	}
}

/**
 * Runs `fn` right away, then at most once per `ms` while calls keep coming (a trailing run catches
 * the last one). Caps what a flood of pokes (duplicates across relays, or a spammer) can refetch.
 */
export function coalesce(fn: () => void, ms: number) {
	let timer: ReturnType<typeof setTimeout> | null = null;
	let dirty = false;
	const open = () => {
		timer = setTimeout(() => {
			timer = null;
			if (dirty) {
				dirty = false;
				fn();
				open();
			}
		}, ms);
	};
	return () => {
		if (timer) {
			dirty = true;
			return;
		}
		fn();
		open();
	};
}
