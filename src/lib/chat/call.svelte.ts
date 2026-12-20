import { toast } from '@yusufceng1z/ding-svelte';
import type { Room } from './room.svelte.ts';
import {
	acceptCall,
	callState,
	callTicket,
	endCall,
	incomingCall,
	startCall
} from '#lib/calls.remote.ts';

type Status = 'ringing' | 'connecting' | 'connected';
type Incoming = { username: string; name: string; image: string | null; startedAt: number };

/** After an answer, give up if the friend's audio hasn't shown up by then. */
const CONNECT_MS = 30_000;
const POLL_MS = 3_000;
const TICKET_REFRESH_MS = 5 * 60_000;
const INCOMING_POLL_MS = 5_000;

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
	room = $state.raw<Room | null>(null);

	#timers: ReturnType<typeof setTimeout>[] = [];
	#stopEffect: (() => void) | null = null;
	#seq = 0;
	#answeredSeq = -1;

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
			const { joined } = await startCall(username);
			if (seq !== this.#seq) return;
			this.#pollServer(seq);
			if (joined) this.#answered(seq);
		} catch (err) {
			if (seq === this.#seq) this.hangup(message(err, "Couldn't start the call"));
		}
	}

	async accept(username: string, name: string) {
		if (this.friend?.username === username) return;
		if (this.friend) await this.hangup();
		if (this.incoming?.username === username) this.incoming = null;
		const seq = this.#begin(username, name, false);
		try {
			await acceptCall(username);
			if (seq !== this.#seq) return;
			this.#pollServer(seq);
			this.#answered(seq);
		} catch (err) {
			if (seq === this.#seq) this.hangup(message(err, "Couldn't answer the call"));
		}
	}

	decline(username: string) {
		if (this.incoming?.username === username) this.incoming = null;
		endCall(username).catch(() => {});
	}

	/**
	 * Ends the call for both sides and shows `reason` if given. `tellServer: false` when the server
	 * already says it ended. Resolves once the server has it (or failed), e.g. before signing out.
	 */
	hangup(reason?: string, tellServer = true): Promise<void> {
		const f = this.friend;
		if (!f) return Promise.resolve();
		this.#seq++;
		const done = tellServer ? endCall(f.username).catch(() => {}) : Promise.resolve();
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
				return;
			}
			if (seq !== this.#seq) return;
			const s = state.current;
			if (s === 'accepted') this.#answered(seq);
			else if (s === 'declined') this.hangup('Declined', false);
			else if (s === 'ended') this.hangup('Call ended', false);
			else if (s === null)
				this.hangup(this.status === 'ringing' && this.outgoing ? 'No answer' : 'Call ended', false);
		};
		this.#timers.push(setInterval(poll, POLL_MS));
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
		for (const t of this.#timers) clearTimeout(t);
		this.#timers = [];
		this.#stopEffect?.();
		this.#stopEffect = null;
		this.room?.close();
		this.room = null;
		this.friend = null;
		this.connectedAt = null;
	}

	/**
	 * Root layout: polls for incoming rings while visible, and ends the call when the tab goes away.
	 * Returns the cleanup.
	 */
	watch(skip: () => boolean) {
		const q = incomingCall();
		const poll = async () => {
			if (skip()) {
				this.incoming = null;
				if (this.friend) this.hangup(); // e.g. signed out mid-call
				return;
			}
			if (document.visibilityState !== 'visible') return;
			try {
				await q.refresh();
				this.incoming = q.current ?? null;
			} catch {
				// keep the last value through a network blip
			}
		};
		poll();
		const timer = setInterval(poll, INCOMING_POLL_MS);
		const onVisible = () => void poll();
		// Closing the tab (or going into the back/forward cache) ends the call; endCall is best effort.
		const onHide = () => void this.hangup();
		document.addEventListener('visibilitychange', onVisible);
		addEventListener('pagehide', onHide);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', onVisible);
			removeEventListener('pagehide', onHide);
		};
	}
}

export const call = new CallManager();
