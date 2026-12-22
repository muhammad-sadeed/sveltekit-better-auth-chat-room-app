import { toast } from '@yusufceng1z/ding-svelte';
import type { Room } from './room.svelte.ts';
import {
	acceptCall,
	callState,
	callTicket,
	endCall,
	incomingCall,
	ringOutcome,
	startCall
} from '#lib/calls.remote.ts';
import { dmThread, friends } from '#lib/social.remote.ts';
import { page } from '$app/state';
import { inbox, pollEvery } from './inbox.svelte.ts';
import { holdCall, play, ring } from '#lib/sounds.ts';

type Status = 'ringing' | 'connecting' | 'connected';
type Incoming = { username: string; name: string; image: string | null; startedAt: number };

/** After an answer, give up if the friend's audio hasn't shown up by then. */
const CONNECT_MS = 30_000;
// Polls are the fallback; while the inbox is connected, pokes bring changes and polls slow down.
const POLL_MS = 3_000;
const POLL_SLOW_MS = 10_000;
const TICKET_REFRESH_MS = 5 * 60_000;
const INCOMING_POLL_MS = 5_000;
const INCOMING_POLL_SLOW_MS = 15_000;
/** While a ring is showing, check often (even in a background tab) so it stops promptly. */
const RINGING_POLL_MS = 2_000;
/** A ring never sounds longer than the server keeps it (RING_MS in server/call-code.ts). */
const RING_MAX_MS = 45_000;
/** Routes showing friends() (home list, /friends, sidebar). */
const FRIEND_ROUTES = ['/', '/friends', '/dm/[username]'];

const message = (err: unknown, fallback: string) =>
	(err as { body?: { message?: string } })?.body?.message ??
	(err instanceof Error && !('status' in err) ? err.message : fallback);

/**
 * The one active 1:1 call in this tab. A module singleton (not a page's state), so it survives
 * client-side navigation; it ends on hang-up, either side ending it, or the tab closing.
 */
class CallManager {
	/** Friend in the call, or null when idle. */
	friend = $state<{ username: string; name: string } | null>(null);
	status = $state<Status>('ringing');
	outgoing = $state(false);
	/** When audio connected, for the duration timer. */
	connectedAt = $state<number | null>(null);
	/** Newest unanswered ring for me (root layout polls it). */
	incoming = $state<Incoming | null>(null);
	/** Called when a ring disappears without me answering or declining (caller gave up or it expired). */
	onMissed: ((from: Incoming) => void) | null = null;
	room = $state.raw<Room | null>(null);

	#timers: ReturnType<typeof setTimeout>[] = [];
	#stopPoll: (() => void) | null = null;
	/** My poke inbox topic, from incomingCall (null: signed out / not yet known). */
	#own = $state<string | null>(null);
	/** Re-checks the current call's server state now (on a poke). */
	#pollNow: (() => void) | null = null;
	#stopEffect: (() => void) | null = null;
	#seq = 0;
	#answeredSeq = -1;
	/** startedAt of the ring I declined: a poll already in flight mustn't bring it back. */
	#declined = 0;

	get muted() {
		return this.room?.muted ?? false;
	}

	toggleMute() {
		this.room?.toggleMute();
	}

	/** Rings a friend (or answers, if they're already ringing me). */
	async start(username: string, name: string) {
		if (this.friend) {
			if (this.friend.username !== username) toast.error('Hang up your current call first');
			return;
		}
		const seq = this.#begin(username, name, true);
		try {
			const { joined, inbox: theirs } = await startCall(username);
			void inbox.poke(theirs, 'call');
			if (seq !== this.#seq) return;
			this.#pollServer(seq);
			if (joined) {
				void inbox.poke(this.#own, 'call'); // my other tabs stop ringing
				this.#answered(seq);
			}
		} catch (err) {
			if (seq === this.#seq) this.hangup(message(err, "Couldn't start the call"));
		}
	}

	async accept(username: string, name: string) {
		if (this.friend?.username === username) return;
		if (this.incoming?.username === username) this.incoming = null;
		// Not awaited: `friend` must switch in one go, or a poll in between restarts this ring.
		if (this.friend) void this.hangup();
		const seq = this.#begin(username, name, false);
		try {
			void inbox.poke((await acceptCall(username)).inbox, 'call');
			void inbox.poke(this.#own, 'call'); // my other tabs stop ringing
			if (seq !== this.#seq) return;
			this.#pollServer(seq);
			this.#answered(seq);
		} catch (err) {
			if (seq === this.#seq) this.hangup(message(err, "Couldn't answer the call"));
		}
	}

	decline(username: string) {
		let declined = 0;
		if (this.incoming?.username === username) {
			declined = this.#declined = this.incoming.startedAt;
			this.incoming = null;
		}
		endCall(username)
			.then((r) => {
				void inbox.poke(this.#own, 'call');
				return inbox.poke(r?.inbox, 'call');
			})
			.catch(() => {
				// Not declined after all (offline, 429): let the ring come back.
				if (this.#declined === declined) this.#declined = 0;
			});
	}

	/**
	 * Ends the call for both sides and shows `reason` if given. `tellServer: false` when the server
	 * already says it ended. Resolves once the server has it (or failed), e.g. before signing out.
	 */
	hangup(reason?: string, tellServer = true): Promise<void> {
		const f = this.friend;
		if (!f) return Promise.resolve();
		this.#seq++;
		const done = tellServer
			? endCall(f.username)
					.then((r) => void inbox.poke(r?.inbox, 'call'))
					.catch(() => {})
			: Promise.resolve();
		this.#teardown();
		if (reason) toast.info(reason);
		return done;
	}

	#begin(username: string, name: string, outgoing: boolean) {
		this.friend = { username, name };
		this.outgoing = outgoing;
		this.status = outgoing ? 'ringing' : 'connecting';
		this.connectedAt = null;
		return ++this.#seq;
	}

	/** Server-side state, once the ring/answer is recorded. Answer, decline, hang-up and no-answer show up here. */
	#pollServer(seq: number) {
		const state = callState(this.friend!.username);
		const poll = async () => {
			if (seq !== this.#seq) return;
			try {
				await state.refresh();
			} catch (err) {
				const status = (err as { status?: number })?.status;
				// Unfriended or signed out: won't come back. Anything else (network): try again next tick.
				if (seq === this.#seq && (status === 404 || status === 401)) this.hangup('Call ended');
				return false;
			}
			if (seq !== this.#seq) return;
			const s = state.current;
			if (s === 'accepted') this.#answered(seq);
			else if (s === 'declined') this.hangup('Declined', false);
			else if (s === 'ended') this.hangup('Call ended', false);
			else if (s === null)
				this.hangup(this.status === 'ringing' && this.outgoing ? 'No answer' : 'Call ended', false);
		};
		this.#pollNow = () => void poll();
		this.#stopPoll = pollEvery(poll, POLL_MS, POLL_SLOW_MS);
	}

	/** Answered: both sides join the call's P2P room only now, so nobody is heard before Accept. */
	#answered(seq: number) {
		if (this.#answeredSeq === seq || seq !== this.#seq) return;
		this.#answeredSeq = seq;
		this.status = 'connecting';
		this.#timers.push(
			setTimeout(() => {
				if (seq === this.#seq && this.status !== 'connected') this.hangup("Couldn't connect");
			}, CONNECT_MS)
		);
		this.#join(seq).catch((err) => {
			if (seq === this.#seq) this.hangup(message(err, "Couldn't connect"));
		});
	}

	async #join(seq: number) {
		const f = this.friend!;
		// Loaded on first call, so trystero stays out of the bundle every page loads.
		const [{ selfId }, { Room }] = await Promise.all([
			import('trystero'),
			import('./room.svelte.ts')
		]);
		const getTicket = () => callTicket({ username: f.username, peerId: selfId });
		const t = await getTicket();
		if (seq !== this.#seq) return;
		// onlyUser: my own other devices in this room never count as (or hear) the friend.
		const room = new Room(t);
		this.room = room;
		// Tickets are short-lived; keep a fresh one for a peer that reconnects mid-call.
		this.#timers.push(
			setInterval(
				() =>
					getTicket()
						.then((n) => seq === this.#seq && room.setTicket(n.ticket))
						.catch(() => {}),
				TICKET_REFRESH_MS
			)
		);
		await room.joinVoice(); // throws a user-facing Error (no mic, denied)
		if (seq !== this.#seq) return;
		this.#stopEffect = $effect.root(() => {
			$effect(() => {
				const here = room.voiceList.length > 0;
				if (here && this.status !== 'connected') {
					this.status = 'connected';
					this.connectedAt = Date.now();
					play('join');
				} else if (!here && this.status === 'connected') {
					// Not from inside the effect: hangup tears this effect root down.
					queueMicrotask(() => {
						if (seq === this.#seq) this.hangup('Call ended');
					});
				}
			});
		});
	}

	#teardown() {
		if (this.connectedAt) play('leave');
		for (const t of this.#timers) clearTimeout(t);
		this.#timers = [];
		this.#stopPoll?.();
		this.#stopPoll = this.#pollNow = null;
		this.#stopEffect?.();
		this.#stopEffect = null;
		this.room?.close();
		this.room = null;
		this.friend = null;
		this.connectedAt = null;
	}

	/**
	 * Root layout: polls for incoming rings while visible, ends the call when the tab goes away, and
	 * runs the poke inbox (refetches on friends' pokes, even in background tabs). Returns the cleanup.
	 */
	watch(skip: () => boolean) {
		const q = incomingCall();
		const poll = async (poked = false) => {
			if (skip()) {
				this.incoming = null;
				this.#own = null;
				if (this.friend) this.hangup(); // e.g. signed out mid-call
				return;
			}
			if (!poked && document.visibilityState !== 'visible') return;
			try {
				await q.refresh();
				const prev = this.incoming;
				const next = q.current?.ring ?? null;
				this.incoming = next?.startedAt === this.#declined ? null : next;
				// accept()/decline() clear `incoming` themselves; for any other vanish the server says why
				// (answered/declined elsewhere, unfriended and sign-out are not "missed").
				if (prev && !this.incoming && this.friend?.username !== prev.username) {
					const mine = this.#own;
					ringOutcome({ username: prev.username, startedAt: prev.startedAt })
						.then((r) => r === 'missed' && !skip() && mine === this.#own && this.onMissed?.(prev))
						.catch(() => {});
				}
				this.#own = q.current?.inbox ?? null; // signed out: null; rotated (unfriend): the new one
			} catch {
				return false; // network blip or 429: keep the last value, retry on the next tick
			}
		};
		poll(true); // also gets my inbox topic, so even in a background tab
		const stopPoll = pollEvery(poll, INCOMING_POLL_MS, INCOMING_POLL_SLOW_MS);
		const onVisible = () => void poll();
		// Listen only while signed in (incomingCall gave my topic) and calls are on for this page.
		const stopListen = $effect.root(() => {
			$effect(() => inbox.listen(skip() ? null : this.#own));
			return () => inbox.listen(null);
		});
		const refreshFriends = () => {
			if (FRIEND_ROUTES.includes(page.route.id ?? ''))
				friends()
					.refresh()
					.catch(() => {});
		};
		// Visible only: fetching a thread marks it read (the friend would see "Seen" too early).
		const refreshThread = () => {
			if (
				page.route.id === '/dm/[username]' &&
				page.params.username &&
				document.visibilityState === 'visible'
			)
				dmThread(page.params.username)
					.refresh()
					.catch(() => {});
		};
		// Ringtone while someone rings me, ringback while I ring them.
		const stopSounds = $effect.root(() => {
			// A string, so the fresh `incoming` object of every poll doesn't restart the ringtone.
			const alert = $derived.by(() => {
				const from = this.incoming;
				if (!from || skip() || this.friend?.username === from.username) return null;
				return `${this.friend ? 'busy' : 'ring'}:${from.startedAt}`;
			});
			const calling = $derived(this.outgoing && !!this.friend && this.status === 'ringing');
			$effect(() => {
				if (!alert) return;
				const check = setInterval(() => void poll(true), RINGING_POLL_MS);
				let stop: (() => void) | undefined;
				// In another call: one soft pop, not a ringtone over the conversation.
				if (alert.startsWith('busy')) play('message');
				else stop = ring('incoming');
				const expire = setTimeout(() => stop?.(), RING_MAX_MS);
				return () => {
					clearInterval(check);
					clearTimeout(expire);
					stop?.();
				};
			});
			$effect(() => {
				if (!calling) return;
				const stop = ring('outgoing');
				const expire = setTimeout(stop, RING_MAX_MS);
				return () => {
					clearTimeout(expire);
					stop();
				};
			});
			// Other tabs don't ring over this tab's call. Released however the call ends.
			const inCall = $derived(!!this.friend);
			$effect(() => {
				if (inCall) return holdCall();
			});
		});
		// Only what a call change can affect, so poke spam can't use up the callq limit.
		const offCall = inbox.on('call', () => {
			if (this.friend) return this.#pollNow?.();
			void poll(true);
			refreshThread(); // DM page's call banner (dmThread isn't on the callq limit)
		});
		const offDm = inbox.on('dm', () => {
			refreshThread();
			refreshFriends();
		});
		// Closing the tab (or going into the back/forward cache) ends the call; endCall is best effort.
		const onHide = () => void this.hangup();
		document.addEventListener('visibilitychange', onVisible);
		addEventListener('pagehide', onHide);
		return () => {
			stopPoll();
			stopSounds();
			stopListen();
			offCall();
			offDm();
			document.removeEventListener('visibilitychange', onVisible);
			removeEventListener('pagehide', onHide);
		};
	}
}

export const call = new CallManager();
