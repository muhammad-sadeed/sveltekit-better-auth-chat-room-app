import { joinRoom } from 'trystero';
import {
	MAX_HISTORY,
	MAX_IMAGE_BYTES,
	MAX_MESSAGES,
	cleanId,
	cleanName,
	cleanText,
	cleanTs,
	makeRateGate,
	mergeMessages,
	newId,
	parseHistoryItem,
	parseImageMeta,
	parseRe,
	parseReaction,
	hidesName,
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
} from './protocol.ts';
import { prepareImage } from './image.ts';
import { RELAYS } from './inbox-pure.ts';
import { startSpeakingMeter } from './speaking.ts';
import { PENDING } from './people.ts';

export { MAX_TEXT } from './protocol.ts';
export type { ChatMessage } from './protocol.ts';

type Peer = { name: string; verified: boolean; fun?: boolean };

/** Sender repeats "typing" this often at most; a receiver forgets it without a repeat. */
const TYPING_SEND_MS = 2000;
const TYPING_EXPIRE_MS = 4000;

/** Bytes from a peer or the other desktop window, in whichever binary form they arrived. */
const toBytes = (v: unknown) =>
	v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : null;

const UNVERIFIED = 'Unverified peer';
/** What a room name looks like. */
const HANDLE = /^@[a-z0-9_]{3,20}$/;

const blobUrl = (bytes: Uint8Array, type: string) =>
	URL.createObjectURL(new Blob([bytes as BlobPart], { type }));

export class Room {
	messages = $state<ChatMessage[]>([]);
	peers = $state<Record<string, Peer>>({});
	/** Voice chat (audio only). Voice ends on navigation or pop-out (a new Room starts without it) and on close(). */
	inVoice = $state(false);
	muted = $state(false);
	/** Peers that announced voice -> their muted flag. Presence in the map means "in voice". */
	voices = $state<Record<string, boolean>>({});
	/** Verified peers currently typing. */
	typing = $state<Record<string, boolean>>({});
	/** Who is making sound right now (peer ids, '' for me); only measured while I'm in voice. */
	speaking = $state<Record<string, boolean>>({});
	/** Called for each new live message or image from a verified peer (not history or handoff). */
	onMessage: ((m: ChatMessage) => void) | null = null;

	/** People I blocked: hidden here, and never sent my voice. What I write still reaches them. */
	#blocked = $state.raw<Blocked>([]);
	/** Verified name → user id. Kept when they leave: their messages stay. Not rendered. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	#ids = new Map<string, string>();

	#room;
	#code: string;
	#me: { name: string };
	// Dedupe index only, never rendered, so it doesn't need to be reactive.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	#seen = new Set<string>();
	#sendChat: (m: WireChat) => Promise<unknown>;
	#ticket: Ticket;
	// One verification per peer; history waits on it (hello and history arrive back to back). Not rendered.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	#verifying = new Map<string, Promise<Peer>>();
	// Drop peers flooding us: 20 chats per 5s, plus a few history/hello frames.
	#chatGate = makeRateGate(20, 5000);
	#historyGate = makeRateGate(3, 60_000);
	#imageGate = makeRateGate(10, 60_000);
	#sendImageBytes: (b: Uint8Array, meta: WireImageMeta) => Promise<unknown>;
	#sendVoice: (v: WireVoice, peerId: string) => void;
	#closed = false;
	#joining = false;
	// Peers we've added our mic stream to (verified and in voice only). Not rendered.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	#fed = new Set<string>();
	#voiceGate = makeRateGate(10, 10_000);
	#reactGate = makeRateGate(30, 10_000);
	#typingGate = makeRateGate(20, 10_000);
	// Not rendered.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	#typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
	#typingSentAt = 0;
	#sendReaction: (v: WireReaction, peerIds: string[]) => void;
	#sendTyping: (v: boolean, peerIds: string[]) => void;
	#stopMeter: (() => void) | null = null;
	#local: MediaStream | null = null;
	// Incoming streams are held until the peer is verified and we're in voice; then played. Not rendered.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	#streams = new Map<string, MediaStream>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	#audios = new Map<string, HTMLAudioElement>();

	constructor(opts: {
		code: string;
		roomKey: string;
		iceServers: RTCIceServer[];
		ticketKey: JsonWebKey;
		ticket: Ticket;
		me: { name: string };
		/** 1:1 calls: only this user's peers count as verified (not my own other devices). */
		onlyUser?: string;
	}) {
		this.#code = opts.code;
		this.#me = opts.me;
		this.#ticket = opts.ticket;
		this.#room = joinRoom(
			{
				appId: 'sv-better-auth-chat',
				password: opts.roomKey,
				// Default is 256 MiB; this fits one image (5 MiB) or a full text history at a time.
				maxReceiveBytes: 6 * 1024 * 1024,
				rtcConfig: { iceServers: opts.iceServers },
				// Known-good relays (trystero's defaults include dead ones that slow joining).
				relayConfig: { urls: RELAYS }
			},
			opts.code
		);

		const chat = this.#room.makeAction<WireChat>('chat');
		const hello = this.#room.makeAction<{ ticket: Ticket; fun?: boolean }>('hello');
		const history = this.#room.makeAction<WireHistoryItem[]>('history');
		// Size and rate are checked before the transfer is accepted, so floods cost us nothing.
		const image = this.#room.makeAction<Uint8Array>('image', {
			onReceive: ({ byteLength, peerId }) =>
				byteLength <= MAX_IMAGE_BYTES && this.#imageGate(peerId)
		});
		const voice = this.#room.makeAction<WireVoice>('voice');
		this.#sendVoice = (v, peerId) => {
			voice.send(v, { target: peerId }).catch(() => {});
		};
		const react = this.#room.makeAction<WireReaction>('react');
		this.#sendReaction = (v, target) => {
			react.send(v, { target }).catch(() => {});
		};
		const typing = this.#room.makeAction<boolean>('typing');
		this.#sendTyping = (v, target) => {
			typing.send(v, { target }).catch(() => {});
		};
		this.#sendChat = chat.send;
		this.#sendImageBytes = (b, meta) => image.send(b, { metadata: meta });

		this.#room.onPeerJoin = (peerId) => {
			this.peers[peerId] ??= { name: PENDING, verified: false };
			// One that never says hello still counts as someone here.
			const joined = this.peers[peerId];
			setTimeout(() => {
				if (this.peers[peerId] === joined && joined.name === PENDING) joined.name = UNVERIFIED;
			}, 5000);
			// fun: "I know typing/react". Old tabs would queue unknown actions and then drop our images.
			hello.send({ ticket: this.#ticket, fun: true }, { target: peerId }).catch(() => {});
			// Late joiners get what we've seen so far (theirs and others' messages, deduped by id).
			// shortcut: images aren't relayed to late joiners (too heavy for a backlog burst).
			const backlog = this.messages
				.filter((m) => !m.image)
				.slice(-MAX_HISTORY)
				.map(({ id, name, text, ts, mine, re }) => ({
					id,
					text,
					ts,
					re,
					name: mine ? this.#me.name : name
				}));
			if (backlog.length) history.send(backlog, { target: peerId }).catch(() => {});
		};

		this.#room.onPeerLeave = (peerId) => {
			delete this.peers[peerId];
			delete this.voices[peerId];
			this.#verifying.delete(peerId);
			this.#streams.delete(peerId);
			this.#fed.delete(peerId);
			this.#syncAudio(peerId);
			this.#showTyping(peerId, false);
			// Their reactions go with them (a rejoin has a new peer id and would count twice).
			this.#dropReactions(peerId);
		};

		// shortcut: late joiners and the pop-out handoff don't get earlier reactions.
		react.onMessage = async (msg, { peerId }) => {
			const r = parseReaction(msg);
			if (!r || !this.#reactGate(peerId)) return;
			const pending = this.#verifying.get(peerId);
			if (!(await pending)?.verified || this.#verifying.get(peerId) !== pending) return;
			if (!this.#welcome(peerId)) return;
			const m = this.messages.find((x) => x.id === r.id);
			if (m) m.reactions = setReaction(m.reactions, peerId, r.emoji, r.on);
		};

		typing.onMessage = (on, { peerId }) => {
			if (typeof on !== 'boolean' || !this.#welcome(peerId)) return;
			// "Off" always applies; "on" is rate-gated.
			if (on && !this.#typingGate(peerId)) return;
			this.#showTyping(peerId, on);
		};

		voice.onMessage = (msg, { peerId }) => {
			const v = parseVoice(msg);
			if (!v) return;
			// "Off" always applies (it only stops audio); "on" is rate-gated.
			if (!v.on) {
				delete this.voices[peerId];
				this.#streams.delete(peerId);
				this.#unfeed(peerId);
			} else {
				if (!this.#voiceGate(peerId)) return;
				this.voices[peerId] = v.muted;
				this.#feed(peerId);
			}
			this.#syncAudio(peerId);
		};

		this.#room.onPeerStream = (stream, peerId) => {
			// Video is never played; keep only the audio tracks.
			const audio = stream.getAudioTracks();
			if (!audio.length) return;
			const held = new MediaStream(audio);
			this.#streams.set(peerId, held);
			// Drop it when the remote track ends or is removed, so a dead stream isn't kept or replayed.
			const drop = () => {
				if (held.getAudioTracks().some((t) => t.readyState === 'live')) return;
				if (this.#streams.get(peerId) !== held) return;
				this.#streams.delete(peerId);
				this.#syncAudio(peerId);
			};
			for (const t of audio) t.addEventListener('ended', drop);
			held.addEventListener('removetrack', drop);
			this.#syncAudio(peerId);
		};

		hello.onMessage = async ({ ticket, fun }, { peerId }) => {
			if (this.#verifying.has(peerId)) return; // one hello per peer
			const pending = verifyTicketUser(opts.ticketKey, ticket, { code: this.#code, peerId }).then(
				(v): Peer => {
					const ok = !!v && (!opts.onlyUser || v.userId === opts.onlyUser);
					if (ok) this.#ids.set(v.name, v.userId);
					return { name: ok ? v.name : UNVERIFIED, verified: ok, fun: fun === true };
				}
			);
			this.#verifying.set(peerId, pending);
			const peer = await pending;
			if (this.#verifying.get(peerId) !== pending) return; // left while we were verifying
			this.peers[peerId] = peer;
			if (this.#welcome(peerId) && this.#local)
				this.#sendVoice({ on: true, muted: this.muted }, peerId);
			this.#feed(peerId);
			// Fill in names on messages that arrived before the hello.
			for (const m of this.messages)
				if (m.from === peerId && !m.relayed && (m.name === PENDING || m.name === UNVERIFIED))
					m.name = peer.name;
			this.#dropHidden();
		};

		chat.onMessage = async (msg, { peerId }) => {
			if (!this.#chatGate(peerId)) return;
			// So that someone I blocked never shows, even briefly, or once they've left.
			const peer = (await this.#verifying.get(peerId)) ?? this.peers[peerId];
			const id = cleanId(msg?.id);
			const text = cleanText(msg?.text);
			if (!id || !text) return;
			this.#showTyping(peerId, false);
			const m: ChatMessage = {
				key: newId(),
				id,
				from: peerId,
				// Name comes only from the verified hello, never from the message itself.
				name: peer?.name ?? PENDING,
				text,
				ts: cleanTs(msg.ts),
				mine: false,
				relayed: false,
				...parseRe(msg.re)
			};
			if (this.#merge([m]) && peer?.verified) this.onMessage?.(m);
		};

		image.onMessage = async (data, { peerId, metadata }) => {
			const peer = (await this.#verifying.get(peerId)) ?? this.peers[peerId];
			const meta = parseImageMeta(metadata);
			const bytes = toBytes(data);
			if (!meta || !bytes || bytes.byteLength > MAX_IMAGE_BYTES) return;
			const type = sniffImage(bytes); // the declared type is never trusted
			if (!type || this.#seen.has(meta.id)) return;
			this.#showTyping(peerId, false);
			const m: ChatMessage = {
				key: newId(),
				id: meta.id,
				from: peerId,
				name: peer?.name ?? PENDING,
				text: '',
				ts: meta.ts,
				mine: false,
				relayed: false,
				re: meta.re,
				image: { url: blobUrl(bytes, type), w: meta.w, h: meta.h }
			};
			if (this.#merge([m]) && peer?.verified) this.onMessage?.(m);
		};

		history.onMessage = async (items, { peerId }) => {
			// shortcut: relayed names are as reported by the sender; per-message signatures would fix this.
			if (!this.#historyGate(peerId) || !Array.isArray(items)) return;
			if (!(await this.#verifying.get(peerId))?.verified || !this.#welcome(peerId)) return;
			const now = Date.now();
			this.#merge(
				items
					.slice(0, MAX_HISTORY)
					.map((v) => parseHistoryItem(v, now))
					.filter((v) => v !== null)
					.map((h) => ({
						...h,
						// A relayed name is only hearsay: it must not pass for "You" or a system label.
						name: HANDLE.test(h.name) ? h.name : UNVERIFIED,
						key: newId(),
						from: '',
						mine: false,
						relayed: true
					}))
			);
		};
	}

	/** Whether this is someone I blocked. Relayed names are hearsay: matched by @username. */
	isBlocked(name: string) {
		return hidesName(this.#blocked, name, this.#ids.get(name));
	}

	/** The user behind a verified name seen here. */
	idOf(name: string) {
		return this.#ids.get(name);
	}

	/** Verified, and not someone I blocked. */
	#welcome(peerId: string) {
		const p = this.peers[peerId];
		return !!p?.verified && !this.isBlocked(p.name);
	}

	/** Who I blocked, as of now. What they sent goes for good; unblocked, they're back from here on. */
	setBlocked(list: Blocked) {
		const welcome = () => Object.keys(this.peers).filter((id) => this.#welcome(id));
		const before = welcome();
		this.#blocked = list;
		const now = welcome();
		for (const id of before.filter((id) => !now.includes(id))) {
			this.#unfeed(id);
			if (this.#local) this.#sendVoice({ on: false, muted: false }, id); // looks like I left voice
			this.#syncAudio(id);
			this.#showTyping(id, false);
			this.#dropReactions(id);
		}
		for (const id of now.filter((id) => !before.includes(id))) {
			if (this.#local) this.#sendVoice({ on: true, muted: this.muted }, id);
			this.#feed(id);
			this.#syncAudio(id);
		}
		this.#dropHidden();
	}

	#dropHidden() {
		const kept = this.messages.filter((m) => m.mine || !this.isBlocked(m.name));
		if (kept.length === this.messages.length) return;
		for (const m of this.messages)
			if (m.image && !kept.includes(m)) URL.revokeObjectURL(m.image.url);
		this.messages = kept;
	}

	#dropReactions(peerId: string) {
		for (const m of this.messages)
			for (const emoji of Object.keys(m.reactions ?? {}) as Reaction[])
				m.reactions = setReaction(m.reactions, peerId, emoji, false);
	}

	/** Verified peers in voice (unverified peers are never listed or played). */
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

	/** Peers that may be sent `typing` and `react`. */
	#funIds() {
		return Object.keys(this.peers).filter((id) => this.peers[id].verified && this.peers[id].fun);
	}

	#showTyping(peerId: string, on: boolean) {
		clearTimeout(this.#typingTimers.get(peerId));
		this.#typingTimers.delete(peerId);
		if (!on) {
			delete this.typing[peerId];
			return;
		}
		this.typing[peerId] = true;
		this.#typingTimers.set(
			peerId,
			setTimeout(() => this.#showTyping(peerId, false), TYPING_EXPIRE_MS)
		);
	}

	/** Call as the composer changes: `true` while it has text, `false` once cleared or sent. */
	setTyping(on: boolean) {
		const now = Date.now();
		if (on ? now - this.#typingSentAt < TYPING_SEND_MS : !this.#typingSentAt) return;
		this.#typingSentAt = on ? now : 0;
		const ids = this.#funIds();
		if (ids.length) this.#sendTyping(on, ids);
	}

	/** Adds or removes my reaction on a message (by its local key). */
	react(key: string, emoji: Reaction) {
		const m = this.messages.find((x) => x.key === key);
		if (!m) return;
		const on = !m.reactions?.[emoji]?.includes('');
		m.reactions = setReaction(m.reactions, '', emoji, on);
		const ids = this.#funIds();
		if (ids.length) this.#sendReaction({ id: m.id, emoji, on }, ids);
	}

	/** Speaking levels for my mic and every peer stream being played. Read-only taps, never played. */
	#startMeter() {
		this.#stopMeter = startSpeakingMeter(
			() => [
				...(this.#local ? [['', this.#local] as const] : []),
				...[...this.#audios].map(([id, el]) => [id, el.srcObject as MediaStream] as const)
			],
			(id, on) => {
				if (on) this.speaking[id] = true;
				else delete this.speaking[id];
			}
		);
	}

	#endMeter() {
		this.#stopMeter?.();
		this.#stopMeter = null;
		this.speaking = {};
	}

	/** My voice state goes to verified peers only, and to nobody I blocked. */
	#announce(v: WireVoice) {
		for (const id of Object.keys(this.peers)) if (this.#welcome(id)) this.#sendVoice(v, id);
	}

	/** Sends my mic only to a peer that is verified, not blocked, and has announced voice. */
	#feed(peerId: string) {
		if (!this.#local || this.#fed.has(peerId)) return;
		if (!this.#welcome(peerId) || !(peerId in this.voices)) return;
		this.#fed.add(peerId);
		const stream = this.#local;
		// trystero adds the mic a moment later: too late for an #unfeed in between, so do that again.
		void Promise.allSettled(this.#room.addStream(stream, { target: peerId })).then(() => {
			if (this.#local !== stream || !this.#fed.has(peerId)) this.#cut(stream, peerId);
		});
	}

	#unfeed(peerId: string) {
		if (this.#fed.delete(peerId) && this.#local) this.#cut(this.#local, peerId);
	}

	#cut(stream: MediaStream, peerId: string) {
		try {
			this.#room.removeStream(stream, { target: peerId });
		} catch {
			// peer already gone
		}
	}

	/** Plays a peer's stream only if we're in voice and they're verified and not blocked; otherwise tears it down. */
	#syncAudio(peerId: string) {
		const stream = this.#streams.get(peerId);
		const ok = this.inVoice && this.#welcome(peerId) && peerId in this.voices && stream;
		const el = this.#audios.get(peerId);
		if (!ok) {
			if (el) {
				el.pause();
				el.srcObject = null;
				this.#audios.delete(peerId);
			}
			return;
		}
		if (el?.srcObject === stream) return;
		const audio = el ?? new Audio();
		audio.autoplay = true;
		audio.srcObject = stream;
		this.#audios.set(peerId, audio);
		audio.play().catch(() => {});
	}

	/** Asks for the mic and starts sending audio. Throws an Error with a user-facing message. */
	async joinVoice() {
		if (this.inVoice || this.#joining || this.#closed) return;
		if (!navigator.mediaDevices?.getUserMedia)
			throw new Error('Voice needs a microphone and a secure (https) connection.');
		let stream: MediaStream;
		this.#joining = true;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
				video: false
			});
		} catch (err) {
			const name = err instanceof DOMException ? err.name : '';
			throw new Error(
				name === 'NotAllowedError' || name === 'SecurityError'
					? 'Microphone access was denied.'
					: name === 'NotFoundError' || name === 'OverconstrainedError'
						? 'No microphone found.'
						: "Couldn't start the microphone.",
				{ cause: err }
			);
		} finally {
			this.#joining = false;
		}
		if (this.#closed || this.inVoice) {
			for (const t of stream.getTracks()) t.stop();
			return;
		}
		this.#local = stream;
		this.muted = false;
		this.inVoice = true;
		this.#announce({ on: true, muted: false });
		for (const id of Object.keys(this.voices)) this.#feed(id);
		for (const id of this.#streams.keys()) this.#syncAudio(id);
		this.#startMeter();
	}

	toggleMute() {
		if (!this.#local) return;
		this.muted = !this.muted;
		for (const t of this.#local.getAudioTracks()) t.enabled = !this.muted;
		this.#announce({ on: true, muted: this.muted });
	}

	leaveVoice() {
		const stream = this.#local;
		if (!stream) return;
		this.#endMeter();
		this.#local = null;
		this.inVoice = false;
		this.muted = false;
		for (const id of [...this.#fed]) {
			try {
				this.#room.removeStream(stream, { target: id });
			} catch {
				// peer already gone
			}
		}
		this.#fed.clear();
		for (const t of stream.getTracks()) t.stop();
		this.#announce({ on: false, muted: false });
		for (const id of [...this.#audios.keys()]) this.#syncAudio(id);
	}

	get peerCount() {
		return Object.keys(this.peers).length;
	}

	/** `re`: id of the message being replied to. */
	send(text: string, re?: string) {
		const clean = cleanText(text);
		if (!clean) return;
		const msg: WireChat = { id: newId(), text: clean, ts: Date.now(), ...parseRe(re) };
		this.#merge([
			{ ...msg, key: msg.id, from: '', name: this.#me.name, mine: true, relayed: false }
		]);
		this.#sendChat(msg).catch((err) => console.error('Failed to send message:', err));
	}

	/** Sends an image file. Throws an Error with a user-facing message if it can't be sent. */
	async sendImage(file: Blob, re?: string) {
		const { bytes, type, w, h } = await prepareImage(file);
		const meta: WireImageMeta = { id: newId(), ts: Date.now(), w, h, ...parseRe(re) };
		this.#merge([
			{
				...meta,
				key: meta.id,
				from: '',
				name: this.#me.name,
				text: '',
				mine: true,
				relayed: false,
				image: { url: blobUrl(bytes, type), w, h },
				pending: true
			}
		]);
		try {
			await this.#sendImageBytes(bytes, meta);
		} finally {
			const m = this.messages.find((x) => x.id === meta.id);
			if (m) m.pending = false;
		}
	}

	/** True if anything new was added. */
	#merge(incoming: ChatMessage[]) {
		const wanted = incoming.filter((m) => m.mine || !this.isBlocked(m.name));
		const next = mergeMessages(this.messages, wanted, this.#seen);
		if (next === this.messages) {
			// Duplicates, or from someone I blocked: free any image URLs we made for them.
			for (const m of incoming) if (m.image) URL.revokeObjectURL(m.image.url);
			return false;
		}
		// Images trimmed off the end of the list would otherwise stay in memory.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local lookup, not state
		const kept = new Set(next.map((m) => m.key));
		for (const m of [...this.messages, ...incoming])
			if (m.image && !kept.has(m.key)) URL.revokeObjectURL(m.image.url);
		this.messages = next;
		return true;
	}

	/** Restores messages carried over from the other desktop window (sanitized like peer input). */
	seed(items: unknown) {
		if (!Array.isArray(items)) return;
		const now = Date.now();
		this.#merge(
			items.slice(-MAX_MESSAGES).flatMap((v): ChatMessage[] => {
				const o = (v ?? {}) as { mine?: unknown; name?: unknown; image?: unknown };
				const mine = o.mine === true;
				const bytes = toBytes(o.image);
				if (bytes) {
					const meta = parseImageMeta(v, now);
					const type = bytes.byteLength <= MAX_IMAGE_BYTES ? sniffImage(bytes) : null;
					if (!meta || !type) return [];
					return [
						{
							...meta,
							key: newId(),
							from: '',
							name: mine ? this.#me.name : cleanName(o.name),
							text: '',
							mine,
							relayed: false,
							image: { url: blobUrl(bytes, type), w: meta.w, h: meta.h }
						}
					];
				}
				const h = parseHistoryItem(v, now);
				if (!h) return [];
				return [
					{
						...h,
						name: mine ? this.#me.name : h.name,
						key: newId(),
						from: '',
						mine,
						relayed: false
					}
				];
			})
		);
	}

	/** Swap in a fresh ticket before the old one expires; used for peers joining later. */
	setTicket(ticket: Ticket) {
		this.#ticket = ticket;
	}

	close() {
		this.#closed = true;
		this.#endMeter();
		for (const t of this.#typingTimers.values()) clearTimeout(t);
		this.#typingTimers.clear();
		this.typing = {};
		this.#fed.clear();
		for (const t of this.#local?.getTracks() ?? []) t.stop();
		this.#local = null;
		this.inVoice = false;
		this.#streams.clear();
		for (const id of [...this.#audios.keys()]) this.#syncAudio(id);
		for (const m of this.messages) if (m.image) URL.revokeObjectURL(m.image.url);
		return this.#room.leave();
	}
}
