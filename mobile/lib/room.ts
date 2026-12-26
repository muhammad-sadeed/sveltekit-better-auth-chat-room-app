import { joinRoom } from 'trystero';
import { AppState } from 'react-native';
import { mediaDevices, type MediaStream } from 'react-native-webrtc';
import { RELAYS } from '#src/chat/inbox-pure.ts';
import { PENDING, peopleHere } from '#src/chat/people.ts';
import {
	MAX_HISTORY,
	MAX_IMAGE_BYTES,
	cleanId,
	cleanText,
	cleanTs,
	hidesName,
	makeRateGate,
	mentions,
	mergeMessages,
	newId,
	parseHistoryItem,
	parseImageMeta,
	parseRe,
	parseReaction,
	parseVoice,
	setReaction,
	sniffImage,
	verifyTicketUser,
	type Blocked,
	type ChatMessage,
	type Reaction,
	type Ticket,
	type WireChat,
	type WireHistoryItem,
	type WireImageMeta,
	type WireReaction,
	type WireVoice
} from '#src/chat/protocol.ts';
import { holdSpeaking } from '#src/chat/speaking.ts';
import { TEST_RELAYS } from './config.ts';
import { PeerConnection } from './peer-connection.ts';
import { deletePicture, pictureSize, preparePicture, savePicture } from './room-files.ts';
import { holdRelays, online, reconnect } from './room-net.ts';
import {
	dropReactions,
	loudness,
	micError,
	myReactions,
	picturesToDrop,
	refreshTicketIn,
	roomStatus,
	statusLabel,
	ticketEnds
} from './room-pure.ts';
import type { RoomAccess } from './types.ts';

export type { ChatMessage } from '#src/chat/protocol.ts';
export type { RoomStatus } from './room-pure.ts';

type Peer = { name: string; verified: boolean; fun?: boolean };
type Options = {
	/** 1:1 calls: only this user's peers count as verified (not my own other devices). */
	onlyUser?: string;
	blocked?: Blocked;
	/** Fetches a fresh ticket; the room asks for one in time. */
	ticket?: () => Promise<Ticket>;
	/** Tells the server the room is in use; false: it's gone. */
	checkIn?: () => Promise<boolean>;
	/**
	 * Before voice starts: asks for the microphone and keeps the app running in the background (throws an
	 * Error to show). Without it voice ends when the app is hidden. Not for calls: call.ts has its own.
	 */
	keepAlive?: (voice: {
		leave: () => void;
		setMuted: (muted: boolean) => void;
	}) => Promise<VoiceKeeper>;
};
type VoiceKeeper = { setMuted: (muted: boolean) => void; stop: () => void };

const UNVERIFIED = 'Unverified peer';
/** What a room name looks like. */
const HANDLE = /^@[a-z0-9_]{3,20}$/;
/** Sender repeats "typing" this often at most; a receiver forgets it without a repeat. */
const TYPING_SEND_MS = 2000;
const TYPING_EXPIRE_MS = 4000;
const CHECK_IN_MS = 5 * 60_000;
/** After joining again, how long the others get to come back before they count as gone. */
const SETTLE_MS = 10_000;
/** All pictures of a room together, on disk. The oldest go first. */
const MAX_PICTURES = 150 * 1024 * 1024;

/** Rooms and calls not closed yet. */
const rooms = new Set<Room>();
/** Rooms being left, by code: joining again has to wait for it. */
const leaving = new Map<string, Promise<unknown>>();

/**
 * A connection can serve two rooms (a chat room and a call with the same person), so what's heard is
 * decided over all of them. Everything else stays off, also what no room knows about.
 */
function syncSound() {
	const heard = new Set([...rooms].flatMap((r) => r.heard()));
	for (const pc of PeerConnection.all) pc.hear(heard.has(pc));
}
PeerConnection.onTrack = syncSound;

let dialogs = 0;
/**
 * Wrap system dialogs that open over a room (the microphone's is). They pause the app like leaving it
 * does, but its network keeps working, so there's no need to leave the room. A delay can't tell them
 * apart instead: Android stops JavaScript timers the moment the app is paused.
 */
export async function duringDialog<T>(dialog: Promise<T>): Promise<T> {
	dialogs++;
	try {
		return await dialog;
	} finally {
		dialogs--;
	}
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A chat room, or with `onlyUser` the voice connection of a call. The website's is
 * src/lib/chat/room.svelte.ts: same rules, same wire format.
 *
 * Fields are replaced, never changed in place, so a component can watch just one:
 * `useSyncExternalStore(room.subscribe, () => room.messages)`. Getters make new values each time: watch
 * `version` for those.
 */
export class Room {
	messages: ChatMessage[] = [];
	peers: Record<string, Peer> = {};
	/** Peers that announced voice → muted. Use `voiceList` to show them. */
	voices: Record<string, boolean> = {};
	typing: Record<string, boolean> = {};
	/** Who is making sound (peer ids, '' for me); only measured while I'm in voice. */
	speaking: Record<string, boolean> = {};
	inVoice = false;
	muted = false;
	/** The server deleted the room: nobody can join or come back, but whoever is here can go on. */
	gone = false;
	/** New messages since the screen was last watched (`setWatched`). */
	unread = 0;
	/** "@sara mentioned you", from the same time. */
	notice: string | null = null;
	version = 0;
	/** Called for each new live message or picture from a verified peer (not history). */
	onMessage: ((m: ChatMessage) => void) | null = null;

	readonly code: string;
	#listeners = new Set<() => void>();
	#queued = false;
	#watched = true;

	#opts: Options;
	#blocked: Blocked;
	/** Verified name → user id. Kept when they leave: their messages stay. */
	#userIds = new Map<string, string>();
	#seen = new Set<string>();
	#byId: { of: ChatMessage[]; map: Map<string, ChatMessage> } | null = null;

	#closed = false;
	/** Left because the app is hidden. */
	#away = false;
	#hiddenAt = 0;
	#session: ReturnType<Room['join']> | null = null;
	#entering = 0;
	#enteredAt = 0;
	/** Who was here before joining again. */
	#expected = new Set<string>();
	#hadPeople = false;
	#droppedAt = 0;
	#failed = false;
	#shown = '';

	#ticketAt: number;
	#checkInAt = Date.now() + CHECK_IN_MS; // opening the room counted as one
	#checkedAt = Date.now();
	#checking = false;

	#verifying = new Map<string, Promise<Peer>>();
	#typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
	#typingSentAt = 0;

	#local: MediaStream | null = null;
	#joining = false;
	/** Counts leaving voice, also while still joining it. */
	#voiceTurn = 0;
	#keeper: VoiceKeeper | null = null;
	/** Peers my microphone goes to. */
	#fed = new Set<string>();
	#meter: ReturnType<typeof setInterval> | undefined;

	#appState = AppState.addEventListener('change', (s) => this.#onAppState(s));

	constructor(
		readonly data: RoomAccess & { me: { name: string } },
		opts: Options = {}
	) {
		this.code = data.code;
		this.#opts = opts;
		this.#blocked = opts.blocked ?? [];
		this.#ticketAt = Date.now() + refreshTicketIn(data.ticket, Date.now());
		rooms.add(this);
		// Hidden while the room was loading.
		this.#away = !opts.onlyUser && AppState.currentState === 'background';
		void this.#enter();
	}

	subscribe = (fn: () => void) => {
		this.#listeners.add(fn);
		return () => void this.#listeners.delete(fn);
	};

	/** Listeners run once per frame, however much happened. */
	#changed() {
		if (this.#queued) return;
		this.#queued = true;
		// No frames in the background, but a call still has to notice that it ended.
		if (AppState.currentState === 'active') requestAnimationFrame(this.#flush);
		else queueMicrotask(this.#flush);
	}

	#flush = () => {
		if (!this.#queued) return;
		this.#queued = false;
		this.version++;
		for (const fn of [...this.#listeners]) fn();
	};

	// ---- joining and leaving -------------------------------------------------------------------

	/** Also after leaving for a while: messages, voice and everything else of mine stay. */
	async #enter() {
		if (this.#session || this.#closed || this.#away) return;
		const turn = ++this.#entering;
		await leaving.get(this.code);
		// Away for a day: nobody would accept the old ticket.
		if (ticketEnds(this.data.ticket) - Date.now() < 60_000) await this.#refreshTicket();
		if (turn !== this.#entering || this.#session || this.#closed || this.#away) return;
		// Connections kept from before are most likely dead, and trystero would try them first.
		if (![...rooms].some((r) => r.#session)) for (const pc of [...PeerConnection.all]) pc.close();
		this.#enteredAt = Date.now();
		try {
			this.#session = this.join();
			this.#failed = false;
		} catch (e) {
			console.error('Failed to join room:', e);
			this.#failed = true;
		}
		this.#changed();
	}

	#exit() {
		this.#entering++;
		const session = this.#session;
		if (!session) return;
		this.#session = null;
		this.#expected = new Set(this.#verified().map((id) => this.peers[id].name));
		for (const t of this.#typingTimers.values()) clearTimeout(t);
		this.#typingTimers.clear();
		this.#typingSentAt = 0;
		this.#verifying.clear();
		this.#fed.clear();
		this.peers = {};
		this.voices = {};
		this.typing = {};
		this.speaking = {};
		syncSound();
		// Says goodbye at once; the rest can take until the app is back in front.
		const left = session.room.leave().catch(() => {});
		leaving.set(this.code, left);
		void left.then(() => leaving.get(this.code) === left && leaving.delete(this.code));
		session.release();
		this.#changed();
	}

	async #rejoin() {
		const release = holdRelays({ tick() {}, back() {} }); // or they'd reconnect once more
		this.#exit();
		await this.#enter();
		release();
	}

	#connected() {
		return [...(this.#session?.pcs.values() ?? [])].some((pc) => !pc.lost);
	}

	/** Tries again now, with fresh connections. */
	retry() {
		if (this.#session) reconnect();
		else void this.#enter();
	}

	close() {
		if (this.#closed) return leaving.get(this.code) ?? Promise.resolve();
		this.leaveVoice();
		this.#closed = true;
		this.#exit();
		rooms.delete(this);
		this.#appState.remove();
		for (const m of this.messages) if (m.image) deletePicture(m.image.url);
		return leaving.get(this.code) ?? Promise.resolve();
	}

	/**
	 * Android cuts a hidden app's network after about 5 s and stops its timers at once. Left alone, both
	 * sides hang on half-dead connections and coming back takes up to a minute. So say goodbye while
	 * there's still network, and drop the relays so nothing is answered from the background.
	 */
	#onAppState(state: string) {
		if (state !== 'active') this.#flush();
		if (state === 'background') {
			this.#hiddenAt = Date.now();
			if (!dialogs) this.#hide();
		} else if (state === 'active') {
			const hidden = this.#hiddenAt ? Date.now() - this.#hiddenAt : 0;
			this.#hiddenAt = 0;
			if (this.#away) {
				this.#away = false;
				void this.#enter();
			} else if (hidden > 4000 && !this.#connected()) reconnect();
			if (Date.now() - this.#checkedAt >= 60_000) this.#checkIn();
			this.#see();
		}
	}

	#hide() {
		// A call ends when call.ts says so.
		if (this.#away || this.#opts.onlyUser || (this.inVoice && this.#keeper)) return;
		this.leaveVoice();
		this.#away = true;
		this.#exit();
	}

	/** Every second while in the room. */
	#tick(now: number) {
		if (now >= this.#ticketAt) void this.#refreshTicket();
		if (now >= this.#checkInAt) this.#checkIn();
		if (this.#expected.size && now - this.#enteredAt > SETTLE_MS) {
			this.#expected.clear();
			// They didn't come back, or did with a new peer id.
			this.#setMessages(dropReactions(this.messages, (id) => !!id && !(id in this.peers)));
		}
		if (this.status !== this.#shown) this.#changed();
		this.#shown = this.status;
	}

	/** A relay answers again after none did. */
	#back() {
		if (!this.#connected()) void this.#rejoin();
	}

	async #refreshTicket() {
		if (!this.#opts.ticket) return void (this.#ticketAt = Infinity);
		this.#ticketAt = Date.now() + 60_000; // if this one fails
		try {
			const ticket = await this.#opts.ticket();
			this.data.ticket = ticket;
			this.#ticketAt = Date.now() + refreshTicketIn(ticket, Date.now());
		} catch {
			// The old one may still do.
		}
	}

	/** The server deletes a room nobody has checked in to for 30 minutes. */
	#checkIn() {
		if (!this.#opts.checkIn) return void (this.#checkInAt = Infinity);
		if (this.#checking || this.gone || this.#closed) return;
		this.#checking = true;
		this.#checkInAt = Date.now() + CHECK_IN_MS;
		this.#opts
			.checkIn()
			.then(
				(exists) => {
					this.#checkedAt = Date.now();
					if (exists) return;
					this.gone = true;
					this.#checkInAt = Infinity;
					this.#changed();
				},
				(e) => {
					this.#checkInAt = Date.now() + 60_000;
					// Couldn't even reach the server: the relays' sockets may be just as dead.
					if ((e as { status?: number })?.status === 0) this.checkNetwork();
				}
			)
			.finally(() => (this.#checking = false));
	}

	/** Something else failed for lack of network: look again now. */
	checkNetwork() {
		if (this.#session && !this.#connected()) reconnect();
	}

	// ---- what the header shows -----------------------------------------------------------------

	/** The other people here: once per person, verified first. */
	get people() {
		return peopleHere(this.peers, this.data.me.name);
	}

	get status() {
		return roomStatus({
			failed: this.#failed,
			online: this.#session ? online() : null,
			people: this.people.length,
			settling: this.#settling(SETTLE_MS),
			gone: this.gone,
			dropped: Date.now() - this.#droppedAt < 3 * SETTLE_MS,
			hadPeople: this.#hadPeople
		});
	}

	get statusLabel() {
		return statusLabel(this.status, this.people.length);
	}

	/** Verified peers in voice (unverified ones are never listed or heard). */
	get voiceList() {
		return Object.entries(this.voices)
			.filter(([id]) => this.#welcome(id))
			.map(([id, muted]) => ({
				id,
				name: this.peers[id].name,
				muted,
				speaking: !muted && !!this.speaking[id]
			}));
	}

	get selfSpeaking() {
		return this.inVoice && !this.muted && !!this.speaking[''];
	}

	get typingNames() {
		return Object.keys(this.typing)
			.filter((id) => this.#welcome(id))
			.map((id) => this.peers[id].name);
	}

	/** Whether this is someone I blocked. Relayed names are hearsay: matched by @username. */
	isBlocked(name: string) {
		return hidesName(this.#blocked, name, this.#userIds.get(name));
	}

	/** The user behind a verified name seen here. */
	idOf(name: string) {
		return this.#userIds.get(name);
	}

	/** A message here, by the id that replies carry. */
	find(id: string | undefined) {
		if (!id) return;
		if (this.#byId?.of !== this.messages)
			this.#byId = { of: this.messages, map: new Map(this.messages.map((m) => [m.id, m])) };
		return this.#byId.map.get(id);
	}

	/** Someone else's message that mentions me or answers mine. */
	forMe(m: ChatMessage) {
		return !m.mine && (!!this.find(m.re)?.mine || mentions(m.text, this.data.me.name));
	}

	/** The room's screen is in front, or something covers it. The app being hidden counts by itself. */
	setWatched(on: boolean) {
		this.#watched = on;
		this.#see();
	}

	#see() {
		if (!this.#watched || AppState.currentState !== 'active' || (!this.unread && !this.notice))
			return;
		this.unread = 0;
		this.notice = null;
		this.#changed();
	}

	// ---- the wire ------------------------------------------------------------------------------

	private join() {
		const { data } = this;
		const release = holdRelays({ tick: (now) => this.#tick(now), back: () => this.#back() });
		let room;
		try {
			room = joinRoom(
				{
					appId: 'sv-better-auth-chat',
					password: data.roomKey,
					// Default is 256 MiB; this fits one image (5 MiB) or a full text history at a time.
					maxReceiveBytes: 6 * 1024 * 1024,
					rtcConfig: { iceServers: data.iceServers },
					rtcPolyfill: PeerConnection as unknown as typeof globalThis.RTCPeerConnection,
					relayConfig: { urls: TEST_RELAYS ?? RELAYS }
				},
				data.code
			);
		} catch (e) {
			release();
			throw e;
		}
		const pcs = new Map<string, PeerConnection>();
		// Fresh with each joining: coming back often mustn't use up what the others may send.
		const chatGate = makeRateGate(20, 5000);
		const historyGate = makeRateGate(3, 60_000);
		const imageGate = makeRateGate(10, 60_000);
		const voiceGate = makeRateGate(10, 10_000);
		const reactGate = makeRateGate(30, 10_000);
		const typingGate = makeRateGate(20, 10_000);
		/** Nothing from a room we've left counts any more. */
		const here = () => this.#session?.room === room;

		const chat = room.makeAction<WireChat>('chat');
		const hello = room.makeAction<{ ticket: Ticket; fun?: boolean }>('hello');
		const history = room.makeAction<WireHistoryItem[]>('history');
		// Size and rate are checked before the transfer is accepted, so floods cost us nothing.
		const image = room.makeAction<Uint8Array>('image', {
			onReceive: ({ byteLength, peerId }) =>
				byteLength <= MAX_IMAGE_BYTES &&
				!this.isBlocked(this.peers[peerId]?.name ?? '') &&
				imageGate(peerId)
		});
		const voice = room.makeAction<WireVoice>('voice');
		const react = room.makeAction<WireReaction>('react');
		const typing = room.makeAction<boolean>('typing');

		room.onPeerJoin = (peerId) => {
			const pc = room.getPeers()[peerId];
			if (pc) pcs.set(peerId, pc as unknown as PeerConnection);
			const joined = this.peers[peerId] ?? { name: PENDING, verified: false };
			this.#setPeer(peerId, joined);
			// One that never says hello still counts as someone here.
			setTimeout(() => {
				if (here() && this.peers[peerId] === joined && joined.name === PENDING)
					this.#setPeer(peerId, { ...joined, name: UNVERIFIED });
			}, 5000);
			// fun: "I know typing/react". Old tabs would queue unknown actions and then drop our images.
			hello.send({ ticket: data.ticket, fun: true }, { target: peerId }).catch(() => {});
			// Late joiners get what we've seen so far (theirs and others' messages, deduped by id).
			const backlog = this.messages
				.filter((m) => !m.image)
				.slice(-MAX_HISTORY)
				.map(({ id, name, text, ts, re }) => ({ id, name, text, ts, re }));
			if (backlog.length) history.send(backlog, { target: peerId }).catch(() => {});
		};

		room.onPeerLeave = (peerId) => {
			if (!here()) return;
			const dropped = pcs.get(peerId)?.lost;
			pcs.delete(peerId);
			this.#verifying.delete(peerId);
			this.#fed.delete(peerId);
			this.peers = without(this.peers, peerId);
			this.voices = without(this.voices, peerId);
			this.#showTyping(peerId, false);
			// Their reactions go with them (a rejoin has a new peer id and would count twice).
			this.#setMessages(dropReactions(this.messages, (id) => id === peerId));
			syncSound();
			this.#changed();
			if (!dropped || this.#connected()) return;
			// Lost everyone without a goodbye. If it was our network, the relays are dead too.
			this.#droppedAt = Date.now();
			reconnect();
		};

		hello.onMessage = async (msg, { peerId }) => {
			if (!here() || this.#verifying.has(peerId)) return; // one hello per peer
			const { onlyUser } = this.#opts;
			const pending = verifyTicketUser(data.ticketKey, msg?.ticket, {
				code: data.code,
				peerId
			}).then((v): Peer => {
				const ok = !!v && (!onlyUser || v.userId === onlyUser);
				if (ok) this.#userIds.set(v.name, v.userId);
				return { name: ok ? v.name : UNVERIFIED, verified: ok, fun: msg?.fun === true };
			});
			this.#verifying.set(peerId, pending);
			const peer = await pending;
			// Left while we were verifying, or we did.
			if (!here() || this.#verifying.get(peerId) !== pending) return;
			this.#setPeer(peerId, peer);
			// Fill in names on messages that arrived before the hello.
			const nameless = (m: ChatMessage) =>
				m.from === peerId && !m.relayed && (m.name === PENDING || m.name === UNVERIFIED);
			if (this.messages.some(nameless))
				this.#setMessages(this.messages.map((m) => (nameless(m) ? { ...m, name: peer.name } : m)));
			this.#dropHidden();
			if (this.#welcome(peerId) && this.#local) this.#announce([peerId]);
			this.#feed(peerId);
			syncSound();
			// They dropped my reactions when I left.
			if (peer.verified && peer.fun && this.#expected.has(peer.name))
				for (const r of myReactions(this.messages, 20))
					react.send(r, { target: peerId }).catch(() => {});
		};

		/** Once verified, so that someone I blocked never shows, even briefly, or once they've left. */
		const sender = async (peerId: string) =>
			(await this.#verifying.get(peerId)) ?? this.peers[peerId];

		chat.onMessage = async (msg, { peerId }) => {
			if (!here() || !chatGate(peerId)) return;
			const peer = await sender(peerId);
			const id = cleanId(msg?.id);
			const text = cleanText(msg?.text);
			if (!id || !text || this.#closed) return;
			this.#showTyping(peerId, false);
			// Name comes only from the verified hello, never from the message itself.
			const m = message({ id, text, ts: cleanTs(msg.ts), ...parseRe(msg.re) }, peerId, peer?.name);
			if (this.#merge([m]) && peer?.verified) this.#live(m);
		};

		image.onMessage = async (bytes, { peerId, metadata }) => {
			const peer = await sender(peerId);
			const meta = parseImageMeta(metadata);
			if (!meta || !(bytes instanceof Uint8Array) || bytes.byteLength > MAX_IMAGE_BYTES) return;
			const type = sniffImage(bytes); // the declared type is never trusted
			if (!type || this.#closed || this.#seen.has(meta.id) || this.isBlocked(peer?.name ?? ''))
				return;
			this.#showTyping(peerId, false);
			const { w, h, ...rest } = meta;
			const url = await savePicture(bytes, type).catch(() => ''); // no space left: shown as missing
			if (this.#closed) return deletePicture(url);
			// Asked again: saving took a moment, and their hello may have come meanwhile.
			const now = (await sender(peerId)) ?? peer;
			const m = message({ ...rest, text: '', image: { url, w, h } }, peerId, now?.name);
			if (this.#merge([m]) && now?.verified) this.#live(m);
		};

		history.onMessage = async (items, { peerId }) => {
			// shortcut: relayed names are as reported by the sender; per-message signatures would fix this.
			if (!historyGate(peerId) || !Array.isArray(items)) return;
			if (!(await this.#verifying.get(peerId))?.verified || !here() || !this.#welcome(peerId))
				return;
			this.#merge(
				items
					.slice(0, MAX_HISTORY)
					.map((v) => parseHistoryItem(v))
					.filter((h) => h !== null)
					// A relayed name is only hearsay: it must not pass for "You" or a system label.
					.map((h) => ({
						...message(h, '', HANDLE.test(h.name) ? h.name : UNVERIFIED),
						relayed: true
					}))
			);
		};

		react.onMessage = async (msg, { peerId }) => {
			const r = parseReaction(msg);
			if (!r || !reactGate(peerId)) return;
			const pending = this.#verifying.get(peerId);
			if (!(await pending)?.verified || this.#verifying.get(peerId) !== pending) return;
			if (here() && this.#welcome(peerId)) this.#setReaction(r, peerId);
		};

		typing.onMessage = (on, { peerId }) => {
			if (!here() || typeof on !== 'boolean' || !this.#welcome(peerId)) return;
			// "Off" always applies; "on" is rate-gated.
			if (!on || typingGate(peerId)) this.#showTyping(peerId, on);
		};

		voice.onMessage = (msg, { peerId }) => {
			const v = parseVoice(msg);
			if (!v || !here() || !this.peers[peerId]) return;
			// "Off" always applies (it only stops audio); "on" is rate-gated.
			if (!v.on) {
				this.voices = without(this.voices, peerId);
				this.#unfeed(peerId);
			} else {
				if (!voiceGate(peerId)) return;
				this.voices = { ...this.voices, [peerId]: v.muted };
				this.#feed(peerId);
			}
			syncSound();
			this.#changed();
		};

		return { room, release, pcs, chat, image, voice, react, typing };
	}

	#setPeer(id: string, peer: Peer) {
		this.peers = { ...this.peers, [id]: peer };
		if (this.people.length) {
			this.#hadPeople = true;
			this.#droppedAt = 0;
		}
		this.#changed();
	}

	/** Verified, and not someone I blocked. */
	#welcome(peerId: string) {
		const p = this.peers[peerId];
		return !!p?.verified && !this.isBlocked(p.name);
	}

	#verified(test: (id: string) => unknown = () => true) {
		return Object.keys(this.peers).filter((id) => this.peers[id].verified && test(id));
	}

	/** Back in the room, and someone who was here before isn't yet. */
	#settling(ms: number) {
		if (this.#closed || !this.#expected.size) return false;
		if (this.#session && Date.now() - this.#enteredAt > ms) return false;
		const names = new Set(this.#verified().map((id) => this.peers[id].name));
		return [...this.#expected].some((name) => !names.has(name));
	}

	// ---- messages ------------------------------------------------------------------------------

	#setMessages(list: ChatMessage[]) {
		if (list === this.messages) return;
		this.messages = list;
		this.#changed();
	}

	/** True if anything new was added. */
	#merge(incoming: ChatMessage[]) {
		const before = this.messages;
		const wanted = incoming.filter((m) => m.mine || !this.isBlocked(m.name));
		let next = mergeMessages(before, wanted, this.#seen);
		if (incoming.some((m) => m.image)) {
			const drop = new Set(picturesToDrop(next, pictureSize, MAX_PICTURES));
			if (drop.size)
				next = next.map((m) => (drop.has(m) ? { ...m, image: { ...m.image!, url: '' } } : m));
		}
		// Files of pictures that were trimmed, refused or dropped.
		const kept = new Set(next.map((m) => m.image?.url));
		for (const m of [...before, ...incoming])
			if (m.image && !kept.has(m.image.url)) deletePicture(m.image.url);
		this.#setMessages(next);
		return next !== before;
	}

	/** New, and not from history. */
	#live(m: ChatMessage) {
		if (!this.#watched || AppState.currentState !== 'active') {
			this.unread++;
			if (this.forMe(m))
				this.notice = `${m.name} ${mentions(m.text, this.data.me.name) ? 'mentioned you' : 'replied to you'}`;
			this.#changed();
		}
		this.onMessage?.(m);
	}

	#change(id: string, change: (m: ChatMessage) => Partial<ChatMessage>) {
		if (this.find(id))
			this.#setMessages(this.messages.map((m) => (m.id === id ? { ...m, ...change(m) } : m)));
	}

	#setReaction({ id, emoji, on }: WireReaction, who: string) {
		this.#change(id, (m) => ({ reactions: setReaction(m.reactions, who, emoji, on) }));
	}

	/** Who I blocked, as of now. What they sent goes for good; unblocked, they're back from here on. */
	setBlocked(list: Blocked) {
		const before = this.#verified((id) => this.#welcome(id));
		this.#blocked = list;
		const now = this.#verified((id) => this.#welcome(id));
		const out = before.filter((id) => !now.includes(id));
		for (const id of out) {
			this.#unfeed(id);
			this.#showTyping(id, false);
		}
		if (this.#local) this.#announce(out, false); // looks like I left voice
		if (out.length) this.#setMessages(dropReactions(this.messages, (id) => out.includes(id)));
		const back = now.filter((id) => !before.includes(id));
		if (this.#local) this.#announce(back);
		for (const id of back) this.#feed(id);
		if (out.length || back.length) this.#changed();
		syncSound();
		this.#dropHidden();
	}

	#dropHidden() {
		const hidden = this.messages.filter((m) => !m.mine && this.isBlocked(m.name));
		if (!hidden.length) return;
		for (const m of hidden) if (m.image) deletePicture(m.image.url);
		this.#setMessages(this.messages.filter((m) => !hidden.includes(m)));
	}

	/** `re`: id of the message being replied to. */
	send(text: string, re?: string) {
		const clean = cleanText(text);
		if (!clean || this.#closed) return;
		const msg: WireChat = { id: newId(), text: clean, ts: Date.now(), ...parseRe(re) };
		this.#merge([{ ...message(msg, '', this.data.me.name), mine: true }]);
		// Whoever isn't here right now gets it with the history once they are.
		this.#session?.chat.send(msg).catch((e) => console.error('Failed to send message:', e));
	}

	/** Sends a picked picture. Throws an Error with a user-facing message if it can't be sent. */
	async sendImage(
		uri: string,
		w: number,
		h: number,
		mime?: string,
		re?: string,
		onAdded?: () => void
	) {
		const { bytes, type, ...size } = await preparePicture(uri, w, h, mime);
		const url = await savePicture(bytes, type).catch(() => {
			throw new Error('Not enough space on this phone');
		});
		if (this.#closed) return deletePicture(url);
		const base = { id: newId(), ts: Date.now(), ...parseRe(re) };
		const meta: WireImageMeta = { ...base, ...size };
		const m = { ...base, text: '', image: { url, ...size }, pending: true };
		this.#merge([{ ...message(m, '', this.data.me.name), mine: true }]);
		onAdded?.();
		try {
			// Picking a picture hides the app, so the others may still be on their way back. Unlike text,
			// pictures aren't in the history they get.
			const start = Date.now();
			while (this.#settling(this.#verified().length ? SETTLE_MS / 2 : SETTLE_MS)) await sleep(200);
			if (Date.now() - start > 100) await sleep(300); // their side has to finish joining, too
			await this.#session?.image.send(bytes, { metadata: meta });
		} finally {
			this.#change(meta.id, () => ({ pending: false }));
		}
	}

	/** Adds or removes my reaction on a message. */
	react(id: string, emoji: Reaction) {
		const m = this.find(id);
		if (!m) return;
		const on = !m.reactions?.[emoji]?.includes('');
		this.#setReaction({ id, emoji, on }, '');
		// Old tabs would queue unknown actions and then drop our images.
		const target = this.#verified((p) => this.peers[p].fun);
		if (target.length) this.#session?.react.send({ id, emoji, on }, { target }).catch(() => {});
	}

	/** Call as the composer changes: `true` while it has text, `false` once cleared or sent. */
	setTyping(on: boolean) {
		const now = Date.now();
		if (on ? now - this.#typingSentAt < TYPING_SEND_MS : !this.#typingSentAt) return;
		this.#typingSentAt = on ? now : 0;
		const target = this.#verified((p) => this.peers[p].fun);
		if (target.length) this.#session?.typing.send(on, { target }).catch(() => {});
	}

	#showTyping(peerId: string, on: boolean) {
		clearTimeout(this.#typingTimers.get(peerId));
		this.#typingTimers.delete(peerId);
		if (on)
			this.#typingTimers.set(
				peerId,
				setTimeout(() => this.#showTyping(peerId, false), TYPING_EXPIRE_MS)
			);
		if (on === !!this.typing[peerId]) return;
		this.typing = on ? { ...this.typing, [peerId]: true } : without(this.typing, peerId);
		this.#changed();
	}

	// ---- voice ---------------------------------------------------------------------------------

	/** Connections that may be heard: verified, not blocked, in voice, and so am I. For syncSound(). */
	heard() {
		if (!this.inVoice || !this.#session) return [];
		const { pcs } = this.#session;
		return Object.keys(this.voices)
			.filter((id) => this.#welcome(id))
			.flatMap((id) => pcs.get(id) ?? []);
	}

	/** My voice state goes to verified peers only, and to nobody I blocked. */
	#announce(target: string[], on = this.inVoice) {
		if (target.length)
			this.#session?.voice.send({ on, muted: on && this.muted }, { target }).catch(() => {});
	}

	#everyone() {
		return this.#verified((id) => this.#welcome(id));
	}

	/** Sends my mic only to a peer that is verified, not blocked, and has announced voice. */
	#feed(peerId: string) {
		const [session, stream] = [this.#session, this.#local];
		if (!session || !stream || this.#fed.has(peerId)) return;
		if (!this.#welcome(peerId) || !(peerId in this.voices)) return;
		this.#fed.add(peerId);
		const web = stream as unknown as globalThis.MediaStream;
		// trystero adds the mic a moment later: too late for an #unfeed in between, so do that again.
		void Promise.allSettled(session.room.addStream(web, { target: peerId })).then(() => {
			if (this.#local !== stream || !this.#fed.has(peerId)) this.#cut(session.room, stream, peerId);
		});
	}

	#unfeed(peerId: string) {
		if (this.#fed.delete(peerId) && this.#session && this.#local)
			this.#cut(this.#session.room, this.#local, peerId);
	}

	#cut(room: ReturnType<typeof joinRoom>, stream: MediaStream, target: string) {
		if (!(target in room.getPeers())) return;
		try {
			room.removeStream(stream as unknown as globalThis.MediaStream, { target });
		} catch {
			// Its connection just closed.
		}
	}

	/** Asks for the microphone and starts sending. Throws an Error with a user-facing message. */
	async joinVoice() {
		if (this.inVoice || this.#joining || this.#closed) return;
		this.#joining = true;
		const turn = this.#voiceTurn;
		const over = () => turn !== this.#voiceTurn || this.#closed || this.#away;
		let keeper: VoiceKeeper | undefined;
		let stream: MediaStream | undefined;
		try {
			const start = this.#opts.keepAlive?.({
				leave: () => this.leaveVoice(),
				setMuted: (muted) => this.#setMuted(muted)
			});
			keeper = start && (await duringDialog(start));
			if (!over())
				stream = await duringDialog(mediaDevices.getUserMedia({ audio: true })).catch((e) => {
					throw new Error(micError((e as { name?: unknown })?.name), { cause: e });
				});
		} finally {
			this.#joining = false;
			if (!stream || over()) keeper?.stop();
		}
		if (!stream) return;
		// Left the room, or a call took over, while the system was asking.
		if (over()) return stream.release();
		this.#local = stream;
		this.#keeper = keeper ?? null;
		this.muted = false;
		this.inVoice = true;
		this.#announce(this.#everyone());
		for (const id of Object.keys(this.voices)) this.#feed(id);
		syncSound();
		this.#startMeter();
		this.#changed();
	}

	toggleMute() {
		this.#setMuted(!this.muted);
	}

	#setMuted(muted: boolean) {
		if (!this.#local || muted === this.muted) return;
		this.muted = muted;
		for (const t of this.#local.getAudioTracks()) t.enabled = !muted;
		this.#announce(this.#everyone());
		this.#keeper?.setMuted(muted);
		this.#changed();
	}

	leaveVoice() {
		this.#voiceTurn++;
		const stream = this.#local;
		if (!stream) return;
		clearInterval(this.#meter);
		for (const id of [...this.#fed]) this.#unfeed(id);
		this.#local = null;
		this.inVoice = false;
		this.muted = false;
		this.speaking = {};
		stream.release();
		this.#announce(this.#everyone());
		syncSound();
		this.#keeper?.stop();
		this.#keeper = null;
		this.#changed();
	}

	/**
	 * Who is talking, from the connections' own counters: React Native has no Web Audio. My own level
	 * comes from what's being sent, so alone in voice there's none.
	 */
	#startMeter() {
		const counters = new Map<string, { energy: number; seconds: number }>();
		const loud = new Map<string, number>();
		let busy = false;
		const measure = async (
			id: string,
			from: { getStats: () => Promise<unknown> },
			type: string
		) => {
			for (const s of ((await from.getStats()) as Map<string, Record<string, unknown>>).values()) {
				if (s.type !== type || s.kind !== 'audio') continue;
				const is = { energy: Number(s.totalAudioEnergy), seconds: Number(s.totalSamplesDuration) };
				const level = loudness(counters.get(id), is);
				counters.set(id, is);
				const { lastLoud, on } = holdSpeaking(level, loud.get(id) ?? -Infinity, Date.now());
				loud.set(id, lastLoud);
				return on ? id : null;
			}
			return null;
		};
		clearInterval(this.#meter);
		this.#meter = setInterval(async () => {
			if (busy || AppState.currentState !== 'active' || !this.#session) return;
			busy = true;
			const { pcs } = this.#session;
			const jobs = this.heard().flatMap((pc) => {
				const id = [...pcs].find(([, x]) => x === pc)![0];
				const receiver = pc
					.getReceivers()
					.find((r) => r.track?.kind === 'audio' && r.track.enabled);
				return receiver ? [measure(id, receiver, 'inbound-rtp')] : [];
			});
			const mine = [...this.#fed]
				.flatMap((id) => pcs.get(id)?.getSenders() ?? [])
				.find((s) => s.track?.kind === 'audio');
			if (mine) jobs.push(measure('', mine, 'media-source'));
			const now = (await Promise.all(jobs.map((j) => j.catch(() => null)))).filter(
				(id) => id !== null
			);
			busy = false;
			if (!this.inVoice) return;
			if (now.length === Object.keys(this.speaking).length && now.every((id) => this.speaking[id]))
				return;
			this.speaking = Object.fromEntries(now.map((id) => [id, true]));
			this.#changed();
		}, 250);
	}
}

const message = (
	m: WireChat & Pick<ChatMessage, 'image' | 'pending'>,
	from: string,
	name = PENDING
): ChatMessage => ({ ...m, key: newId(), from, name, mine: false, relayed: false });

function without<T>(map: Record<string, T>, key: string) {
	if (!(key in map)) return map;
	const next = { ...map };
	delete next[key];
	return next;
}
