import type { Api, CallData, Ring } from './types.ts';

// 1:1 calls: what happens when, without anything of the phone's (call.ts plugs that in), so that every
// order of events can be tested. Same rules as the website's `chat/call.svelte.ts`.
//
// Nothing waits on a timer of its own: deadlines are times, checked by one tick a second and again on
// every event (network, push, room, coming back to the app). A phone may freeze timers with the screen off.

export type Person = { username: string; name: string; image: string | null };
export type CallStatus =
	| 'idle'
	/** I'm ringing them. Their ring to me is `incoming`. */
	| 'ringing'
	| 'connecting'
	| 'connected'
	/** The connection dropped; both sides have a moment to find each other again. */
	| 'reconnecting'
	// Over. Shown for a moment, then `idle`.
	| 'declined'
	| 'noanswer'
	| 'ended'
	| 'failed';

export type CallView = {
	status: CallStatus;
	/** A call is going on (ringing out up to reconnecting). */
	active: boolean;
	/** Who it's with; also while the way it ended is shown. */
	friend: Person | null;
	outgoing: boolean;
	/** When they were first heard, for the timer. */
	connectedAt: number | null;
	/** Why it failed or ended, ready to show. */
	reason: string | null;
	/** The microphone is refused for good: offer the phone's settings. Stays until `dismiss()`. */
	settings: boolean;
	canMute: boolean;
	muted: boolean;
	speaker: boolean;
	/** They're talking / I am. */
	speaking: boolean;
	meSpeaking: boolean;
	/** Someone is ringing me (also during another call). */
	incoming: Ring | null;
};

/** What a call uses of `Room`. */
export type CallRoom = {
	voiceList: { muted: boolean; speaking: boolean }[];
	speaking: Record<string, boolean>;
	inVoice: boolean;
	muted: boolean;
	subscribe(fn: () => void): () => void;
	joinVoice(): Promise<void>;
	toggleMute(): void;
	close(): unknown;
};

/** Same as the native module's `CallService`. */
type Service = { kind: 'call' | 'room'; title: string; url: string; muted?: boolean };
export type Mic = 'granted' | 'denied' | 'blocked';
export type CallDeps = {
	api<K extends keyof Api>(
		name: K,
		...arg: Api[K][0] extends void ? [] : [Api[K][0]]
	): Promise<Api[K][1]>;
	peerId: string;
	room(data: CallData, ticket: () => Promise<CallData['ticket']>): CallRoom;
	/** Asks if it has to. */
	mic(): Promise<Mic>;
	inbox: {
		readonly connected: boolean;
		listen(topic: string | null): void;
		poke(topic: string | null | undefined, kind: 'call'): unknown;
		/** Stay connected although the app is hidden. */
		hold(on: boolean): void;
	};
	/** Keeps the call alive in the background and picks its loudspeaker. Off: null. */
	audio(service: Service | null): Promise<unknown>;
	setSpeaker(on: boolean): void;
	endRing(username: string): void;
	/** The phone's own ring screen is up for this friend. */
	ringShown(username: string): boolean;
	play(sound: 'message' | 'join' | 'leave'): void;
	/** Loops until the returned stop. */
	ring(kind: 'incoming' | 'outgoing'): () => void;
	/** The app is on screen. */
	visible(): boolean;
	lookup(username: string): Person | undefined;
	tell(message: string): void;
	missed(ring: Ring): void;
};

export type RoomVoice = {
	title: string;
	url: string;
	/** A call takes over, or "Leave" in the notification. */
	leave(): void;
	/** The notification's mute button. */
	setMuted(muted: boolean): void;
};

/** The server keeps a ring this long (RING_MS in server/call-code.ts). */
const RING_MS = 45_000;
/** Longer than the server's, whose word on "no answer" is better. */
const RINGING_MS = RING_MS + 5_000;
/** After an answer, give up if they can't be heard by then. */
const CONNECT_MS = 30_000;
/** How long a dropped call waits for the connection to come back. */
const LOST_MS = 20_000;
/** They hung up, or the connection dropped? The server knows a moment later: nothing is shown until then. */
const DOUBT_MS = 1_500;
// Polls are the fallback; while the inbox is connected, pokes bring changes and polls slow down.
const STATE_MS = 3_000;
const STATE_SLOW_MS = 10_000;
const STATE_LOST_MS = 1_000;
const RING_POLL_MS = 5_000;
const RING_POLL_SLOW_MS = 15_000;
const RING_POLL_SHOWN_MS = 2_000;
/** How long starting a call waits for hanging up the last one. */
const QUEUE_MS = 3_000;
const OVER_MS = 3_000;
const FAILED_MS = 6_000;

const HANG_UP_FIRST = 'Hang up your current call first';
export const NO_MIC = "Burble can't use your microphone";

const statusOf = (e: unknown) => (e as { status?: number } | null)?.status;
const textOf = (e: unknown, fallback: string) => (e instanceof Error && e.message) || fallback;

/** 65 s → "1:05", as on the website. */
export function duration(ms: number) {
	const s = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class CallEngine {
	#d: CallDeps;
	#listeners = new Set<() => void>();
	view: CallView;

	#status: CallStatus = 'idle';
	#friend: Person | null = null;
	#outgoing = false;
	#connectedAt: number | null = null;
	#reason: string | null = null;
	#settings = false;
	#speaker = false;
	#room: CallRoom | null = null;
	#offRoom: (() => void) | null = null;

	/** Which call: anything still under way for an earlier one is dropped. */
	#seq = 0;
	/** The server may know of this call, so it must hear of its end. */
	#told = false;
	/** Its state is worth asking for: ringing or answered there. */
	#recorded = false;
	#joined = false;
	/** When ringing, connecting, reconnecting or showing the end is over. */
	#until = Infinity;
	#lostAt = 0;

	#on = false;
	/** Goes up on signing out: answers for the earlier account are dropped. */
	#account = 0;
	/** My poke inbox. */
	#topic: string | null = null;
	#incoming: Ring | null = null;
	/** When this phone first heard of it: its clock may differ from the server's. */
	#ringSeenAt = 0;
	/** startedAt of the ring I answered, declined or let run out: a slow poll mustn't bring it back. */
	#handled = 0;
	/** The ring was confirmed since the app was last hidden; only then does it (still) sound. */
	#fresh = false;
	#pending: { username: string; system: boolean; at: number } | null = null;

	#timer: ReturnType<typeof setInterval> | undefined;
	#stateAt = 0;
	#statePolls = 0;
	#ringAt = 0;
	#ringPolls = 0;
	#ringAsked = 0;
	#ringSeen = 0;
	#sound = '';
	#stopSound: (() => void) | undefined;
	#queue: Promise<unknown> = Promise.resolve();
	#audio: Promise<unknown> = Promise.resolve();
	#roomVoice: RoomVoice | null = null;

	constructor(deps: CallDeps) {
		this.#d = deps;
		this.view = this.#snapshot();
	}

	subscribe = (fn: () => void) => {
		this.#listeners.add(fn);
		return () => void this.#listeners.delete(fn);
	};

	// --- signed in or out, hidden or not ---

	/** Signed in: starts looking for rings. */
	turnOn() {
		if (this.#on) return;
		this.#on = true;
		this.#timer ??= setInterval(this.#tick, 1000);
		void this.#pollRing(); // also brings my inbox topic, so even when hidden
		const p = this.#pending;
		this.#pending = null;
		if (p && Date.now() - p.at < RING_MS) this.answer(p.username, p.system);
	}

	/** Signed out. Resolves once the server knows that the call is over (or can't be reached). */
	turnOff(): Promise<unknown> {
		const done = this.hangup();
		this.#leaveRoomVoice();
		this.#on = false;
		this.#account++;
		clearInterval(this.#timer);
		this.#timer = undefined;
		this.#ringSeen = this.#ringAsked; // answers under way are for the account that's gone
		if (this.#incoming) this.#d.endRing(this.#incoming.username);
		this.#incoming = this.#pending = this.#topic = null;
		this.#handled = 0;
		void done.then(() => this.#on || this.#d.inbox.listen(null)); // after telling them
		this.dismiss();
		this.#changed();
		return done;
	}

	/** The app came to the front or was hidden. */
	visibility() {
		if (!this.#d.visible()) this.#fresh = false;
		else {
			if (this.#on) void this.#pollRing();
			if (this.#recorded) void this.#pollState();
		}
		this.#tick();
	}

	/** Something about a call of mine changed on the server. */
	poked() {
		if (this.#recorded) void this.#pollState();
		if (this.#on) void this.#pollRing();
		this.#tick();
	}

	#tick = () => {
		const now = Date.now();
		if (now >= this.#until) {
			this.#until = Infinity;
			if (this.#status === 'ringing') void this.#end('noanswer');
			else if (this.#status === 'connecting') void this.#end('failed', "Couldn't connect");
			else if (this.#active) void this.#end('ended', 'Connection lost');
			else this.dismiss();
		}
		if (this.#lostAt && now - this.#lostAt >= DOUBT_MS) this.#reconnecting();
		if (this.#incoming && now - this.#ringSeenAt >= RING_MS) {
			this.#handled = this.#incoming.startedAt;
			this.#setRing(null);
		}
		if (this.#recorded && now >= this.#stateAt && !this.#statePolls) void this.#pollState();
		if (this.#on && this.#d.visible() && now >= this.#ringAt && !this.#ringPolls)
			void this.#pollRing();
		this.#changed();
	};

	// --- my call ---

	get #active() {
		return ['ringing', 'connecting', 'connected', 'reconnecting'].includes(this.#status);
	}

	/** Rings a friend, or answers if they're ringing me. */
	async start(username: string, known?: Person) {
		if (this.#active) {
			if (this.#friend?.username !== username) this.#d.tell(HANG_UP_FIRST);
			return;
		}
		if (this.#incoming?.username === username) return this.accept(username);
		const seq = this.#begin(username, true, known);
		if (!(await this.#ready(seq))) return;
		this.#told = true;
		this.#until = Date.now() + RINGING_MS;
		this.#changed(); // ringback
		try {
			const { joined, inbox } = await this.#ask('startCall', username);
			this.#d.inbox.poke(inbox, 'call');
			if (seq !== this.#seq) return;
			this.#record();
			if (!joined) return;
			this.#d.inbox.poke(this.#topic, 'call'); // my other devices stop ringing
			this.#answered(seq);
		} catch (e) {
			if (seq === this.#seq) void this.#end('failed', textOf(e, "Couldn't start the call"), e);
		}
	}

	/**
	 * Answers a friend's ring, ending the call I may be in. `system`: tapped on the phone's own ring
	 * screen, which then turns into the call by itself.
	 */
	async accept(username: string, system = false) {
		if (this.#active && this.#friend?.username === username) return; // I'm ringing them: that connects
		const ring = this.#take(username);
		if (!system) this.#d.endRing(username);
		if (this.#active) void this.hangup();
		const seq = this.#begin(username, false, ring);
		this.#told = true; // refusing the microphone now is declining
		if (!(await this.#ready(seq))) return;
		try {
			const { inbox } = await this.#ask('acceptCall', username);
			this.#d.inbox.poke(inbox, 'call');
			this.#d.inbox.poke(this.#topic, 'call');
			if (seq !== this.#seq) return;
			this.#record();
			this.#answered(seq);
		} catch (e) {
			if (seq === this.#seq) void this.#end('failed', textOf(e, "Couldn't answer the call"), e);
		}
	}

	/** `accept`, for a tap that may come before the app is ready (it was just opened by it). */
	answer(username: string, system = false) {
		if (this.#on) void this.accept(username, system);
		else this.#pending = { username, system, at: Date.now() };
	}

	async decline(username: string) {
		if (this.#active && this.#friend?.username === username) return this.hangup();
		const ring = this.#take(username);
		this.#d.endRing(username);
		this.#changed();
		try {
			const r = await this.#ask('endCall', username);
			this.#d.inbox.poke(this.#topic, 'call');
			this.#d.inbox.poke(r?.inbox, 'call');
		} catch {
			// Not declined after all (offline, 429): let the ring come back.
			if (ring && this.#handled === ring.startedAt) this.#handled = 0;
		}
	}

	/** Declined on the phone's own ring screen, which has told the server. */
	systemDecline(username: string) {
		if (this.#active && this.#friend?.username === username) return void this.hangup();
		this.#take(username);
		this.#d.inbox.poke(this.#topic, 'call');
		this.#changed();
	}

	/** Resolves once the server knows (or can't be reached). */
	hangup() {
		return this.#end('ended');
	}

	/** Stops showing how the last call ended. */
	dismiss() {
		if (this.#active) return;
		this.#status = 'idle';
		this.#friend = this.#reason = null;
		this.#settings = false;
		this.#until = Infinity;
		this.#changed();
	}

	toggleMute() {
		if (!this.#room?.inVoice) return;
		this.#room.toggleMute();
		this.#showMuted();
		this.#changed();
	}

	setSpeaker(on: boolean) {
		if (!this.#active) return;
		this.#speaker = on;
		this.#d.setSpeaker(on);
		this.#changed();
	}

	#begin(username: string, outgoing: boolean, who?: Person | null) {
		const known = who ?? this.#d.lookup(username);
		this.#friend = {
			username,
			name: known?.name ?? `@${username}`,
			image: known?.image ?? null
		};
		this.#outgoing = outgoing;
		this.#status = outgoing ? 'ringing' : 'connecting';
		this.#connectedAt = this.#reason = null;
		this.#settings = false;
		this.#until = Infinity; // however long the microphone question stays open
		this.#d.inbox.hold(true);
		this.#changed();
		return ++this.#seq;
	}

	/** Microphone, then the service that keeps the call alive: Android allows it only from the front. */
	async #ready(seq: number) {
		const mic = await this.#d.mic().catch((): Mic => 'denied');
		if (seq !== this.#seq) return false;
		if (mic !== 'granted') {
			this.#settings = mic === 'blocked';
			void this.#end('failed', NO_MIC);
			return false;
		}
		this.#leaveRoomVoice();
		const { name, username } = this.#friend!;
		await this.#setAudio({ kind: 'call', title: name, url: `/dm/${username}` });
		return seq === this.#seq;
	}

	/** The notification's button shows it. */
	#showMuted() {
		const { name, username } = this.#friend!;
		const muted = this.#room?.muted;
		void this.#setAudio({ kind: 'call', title: name, url: `/dm/${username}`, muted });
	}

	/** One at a time, so that an earlier call's "off" can't end up after a later one's "on". */
	#setAudio(service: Service | null) {
		return (this.#audio = this.#audio.then(() => this.#d.audio(service)).catch(() => {}));
	}

	/**
	 * Start, answer and hang up reach the server in that order. Side by side, a quick hang-up could be
	 * handled before the ring it's meant for, which would then ring on for nobody.
	 */
	#ask<K extends 'startCall' | 'acceptCall' | 'endCall'>(name: K, username: string) {
		const asked = this.#queue.then(() =>
			(this.#d.api as (n: K, a: string) => Promise<Api[K][1]>)(name, username)
		);
		// Not for long: with no network, hanging up can take half a minute to fail.
		this.#queue = Promise.race([
			asked.catch(() => {}),
			new Promise((r) => setTimeout(r, QUEUE_MS))
		]);
		return asked;
	}

	#record() {
		this.#recorded = true;
		this.#stateAt = Date.now() + STATE_MS;
	}

	async #pollState() {
		const seq = this.#seq;
		const { username } = this.#friend!;
		this.#statePolls++;
		let state: Api['callState'][1] | 'unknown' = 'unknown';
		let failed: unknown;
		try {
			state = await this.#d.api('callState', username);
		} catch (e) {
			failed = e;
		}
		this.#statePolls--;
		if (seq !== this.#seq) return;
		this.#stateAt =
			Date.now() +
			(this.#lostAt
				? STATE_LOST_MS
				: this.#d.inbox.connected && !failed
					? STATE_SLOW_MS
					: STATE_MS);
		// Unfriended or signed out won't come back. Anything else (network): asked again.
		if ([401, 404].includes(statusOf(failed) ?? 0)) return void this.#end('ended', null, false);
		if (state === 'accepted') this.#answered(seq);
		else if (state === 'declined') void this.#end('declined', null, false);
		else if (state === 'ended') void this.#end('ended', null, false);
		else if (state === null)
			void this.#end(this.#status === 'ringing' ? 'noanswer' : 'ended', null, false);
		else if (this.#lostAt && failed) this.#reconnecting(); // it's this phone's network
	}

	/** Answered: both sides join the call's room only now, so nobody is heard before that. */
	#answered(seq: number) {
		if (this.#joined) return;
		this.#joined = true;
		this.#take(this.#friend!.username); // we rang each other
		this.#status = 'connecting';
		this.#until = Date.now() + CONNECT_MS;
		this.#changed();
		this.#join(seq).catch((e) => {
			if (seq === this.#seq) void this.#end('failed', textOf(e, "Couldn't connect"));
		});
	}

	async #join(seq: number) {
		const { username } = this.#friend!;
		const access = () => this.#d.api('callTicket', { username, peerId: this.#d.peerId });
		let data: CallData | undefined;
		while (!data) {
			try {
				data = await access();
			} catch (e) {
				if (seq !== this.#seq) return;
				if (statusOf(e) !== 0) throw e;
				await new Promise((r) => setTimeout(r, 1000)); // no network for a moment: CONNECT_MS decides
			}
			if (seq !== this.#seq) return;
		}
		const room = this.#d.room(data, async () => (await access()).ticket);
		this.#room = room;
		const changed = () => {
			if (seq === this.#seq) this.#roomChanged(room);
		};
		this.#offRoom = room.subscribe(changed);
		await room.joinVoice(); // throws an Error to show (no microphone)
		changed();
	}

	#roomChanged(room: CallRoom) {
		if (room.inVoice && room.voiceList.length) {
			this.#lostAt = 0;
			this.#until = Infinity;
			this.#status = 'connected';
			if (!this.#connectedAt) {
				this.#connectedAt = Date.now();
				this.#d.play('join');
			}
		} else if (this.#status === 'connected' && !this.#lostAt) {
			this.#lostAt = Date.now();
			this.#until = this.#lostAt + LOST_MS;
			void this.#pollState();
		}
		this.#changed();
	}

	#reconnecting() {
		if (this.#status !== 'connected') return;
		this.#status = 'reconnecting';
		this.#changed();
	}

	/**
	 * `cause`: what the server said to starting or answering; false: it already knows that it's over. If
	 * it refused, there's no call of this phone's to end: the friend's may have been answered on my
	 * other one, which would be cut off.
	 */
	#end(status: CallStatus, reason: string | null = null, cause?: unknown): Promise<void> {
		if (!this.#active) return Promise.resolve();
		const { username } = this.#friend!;
		const code = statusOf(cause) ?? 0;
		const tell = this.#told && cause !== false && !(code >= 400 && code < 500);
		this.#seq++;
		// Answered on the phone's own ring screen, but it never became a call (no microphone).
		if (!this.#outgoing && !this.#recorded) this.#d.endRing(username);
		const done = tell
			? this.#ask('endCall', username).then(
					(r) => {
						this.#d.inbox.poke(r?.inbox, 'call');
						this.#d.inbox.poke(this.#topic, 'call');
					},
					() => {}
				)
			: Promise.resolve();
		if (this.#connectedAt) this.#d.play('leave');
		this.#offRoom?.();
		this.#room?.close();
		this.#offRoom = this.#room = null;
		this.#told = this.#recorded = this.#joined = this.#speaker = false;
		this.#lostAt = 0;
		this.#status = status;
		this.#reason = reason;
		this.#until = this.#settings
			? Infinity
			: Date.now() + (status === 'failed' ? FAILED_MS : OVER_MS);
		void this.#setAudio(null);
		// The poke that tells them goes out first.
		void done.then(() => this.#active || this.#d.inbox.hold(false));
		this.#changed();
		return done;
	}

	// --- being rung ---

	async #pollRing() {
		const n = ++this.#ringAsked;
		this.#ringPolls++;
		try {
			const { inbox, ring } = await this.#d.api('incomingCall');
			if (n <= this.#ringSeen) return; // something newer was here first, or signed out
			this.#ringSeen = n;
			if (inbox !== this.#topic) this.#d.inbox.listen((this.#topic = inbox)); // new after unfriending
			this.#fresh = this.#d.visible();
			// Asked before I answered it.
			const answered = this.#active && (this.#joined || !this.#outgoing);
			if (ring && answered && ring.username === this.#friend?.username)
				this.#handled = ring.startedAt;
			this.#setRing(ring && ring.startedAt !== this.#handled ? ring : null);
			this.#ringAt =
				Date.now() +
				(this.#incoming
					? RING_POLL_SHOWN_MS
					: this.#d.inbox.connected
						? RING_POLL_SLOW_MS
						: RING_POLL_MS);
		} catch {
			this.#ringAt = Date.now() + (this.#incoming ? RING_POLL_SHOWN_MS : RING_POLL_MS);
		} finally {
			this.#ringPolls--;
			this.#changed();
		}
	}

	#setRing(next: Ring | null) {
		const prev = this.#incoming;
		if (next) {
			if (next.startedAt === prev?.startedAt && next.username === prev.username) return;
			this.#ringSeenAt = Date.now();
		}
		this.#incoming = next;
		if (!prev || next) return;
		this.#d.endRing(prev.username);
		if (this.#active && this.#friend?.username === prev.username) return;
		// The server says why it's gone: answered or declined on another device isn't "missed".
		const account = this.#account;
		this.#d
			.api('ringOutcome', { username: prev.username, startedAt: prev.startedAt })
			.then((r) => r === 'missed' && account === this.#account && this.#d.missed(prev))
			.catch(() => {});
	}

	/** This friend's ring is dealt with. */
	#take(username: string) {
		const ring = this.#incoming?.username === username ? this.#incoming : null;
		if (!ring) return null;
		this.#handled = ring.startedAt;
		this.#incoming = null;
		return ring;
	}

	// --- voice in rooms: one of the two at a time ---

	/**
	 * For the room screen, before `room.joinVoice()`. Throws an Error to show (`settings: true` on it:
	 * offer the phone's settings). Call `stop` after leaving voice.
	 */
	async startRoomVoice(voice: RoomVoice) {
		if (this.#active) throw new Error(HANG_UP_FIRST);
		const mic = await this.#d.mic();
		if (mic !== 'granted') throw Object.assign(new Error(NO_MIC), { settings: mic === 'blocked' });
		if (this.#active) throw new Error(HANG_UP_FIRST);
		this.#leaveRoomVoice();
		this.#roomVoice = voice;
		const { title, url } = voice;
		const set = (muted: boolean) => this.#setAudio({ kind: 'room', title, url, muted });
		await set(false);
		return {
			/** Shows it in the notification. */
			setMuted: (muted: boolean) => void (this.#roomVoice === voice && set(muted)),
			stop: () => void (this.#roomVoice === voice && this.#stopRoomVoice())
		};
	}

	#stopRoomVoice() {
		this.#roomVoice = null;
		void this.#setAudio(null);
	}

	#leaveRoomVoice() {
		const voice = this.#roomVoice;
		if (!voice) return;
		this.#stopRoomVoice();
		voice.leave();
	}

	// --- the phone's own buttons (notification, lock screen, headset) ---

	systemHangup() {
		if (this.#active) void this.hangup();
		else this.#leaveRoomVoice();
	}

	systemMute(muted: boolean) {
		if (!this.#active) this.#roomVoice?.setMuted(muted);
		else if (!this.#room?.inVoice)
			this.#showMuted(); // not yet: the button goes back
		else if (muted !== this.#room.muted) this.toggleMute();
	}

	// --- out ---

	#snapshot(): CallView {
		const friend = this.#friend;
		const them = this.#room?.voiceList ?? [];
		return {
			status: this.#status,
			active: this.#active,
			friend,
			outgoing: this.#outgoing,
			connectedAt: this.#connectedAt,
			reason: this.#reason,
			settings: this.#settings,
			canMute: !!this.#room?.inVoice,
			muted: this.#room?.muted ?? false,
			speaker: this.#speaker,
			speaking: them.some((v) => v.speaking),
			meSpeaking: !!this.#room?.inVoice && !this.#room.muted && !!this.#room.speaking[''],
			// Ringing each other: that's my call, about to connect.
			incoming:
				this.#active && this.#incoming?.username === friend?.username ? null : this.#incoming
		};
	}

	#changed() {
		const next = this.#snapshot();
		this.#makeSound(next);
		const old = this.view;
		if ((Object.keys(next) as (keyof CallView)[]).every((k) => next[k] === old[k])) return;
		this.view = next;
		for (const fn of this.#listeners) fn();
	}

	#makeSound({ incoming, active }: CallView) {
		let sound = '';
		if (this.#status === 'ringing' && this.#told) sound = 'outgoing';
		else if (incoming && this.#fresh && this.#d.visible() && !this.#d.ringShown(incoming.username))
			// In another call: one soft pop, not a ringtone over the conversation.
			sound = `${active ? 'busy' : 'incoming'}:${incoming.startedAt}`;
		if (sound === this.#sound) return;
		this.#sound = sound;
		this.#stopSound?.();
		this.#stopSound = undefined;
		if (sound.startsWith('busy')) this.#d.play('message');
		else if (sound) this.#stopSound = this.#d.ring(sound === 'outgoing' ? 'outgoing' : 'incoming');
	}
}
