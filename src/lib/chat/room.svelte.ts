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
	parseVoice,
	sniffImage,
	verifyTicketUser,
	type ChatMessage,
	type Ticket,
	type WireChat,
	type WireHistoryItem,
	type WireImageMeta,
	type WireVoice
} from './protocol.ts';
import { prepareImage } from './image.ts';
import { RELAYS } from './inbox-pure.ts';

export { MAX_TEXT } from './protocol.ts';
export type { ChatMessage } from './protocol.ts';

type Peer = { name: string; verified: boolean };

/** Bytes from a peer or the other desktop window, in whichever binary form they arrived. */
const toBytes = (v: unknown) =>
	v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : null;

const PENDING = '…';
const UNVERIFIED = 'Unverified peer';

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
		const hello = this.#room.makeAction<{ ticket: Ticket }>('hello');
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
		this.#sendChat = chat.send;
		this.#sendImageBytes = (b, meta) => image.send(b, { metadata: meta });

		this.#room.onPeerJoin = (peerId) => {
			this.peers[peerId] ??= { name: PENDING, verified: false };
			hello.send({ ticket: this.#ticket }, { target: peerId }).catch(() => {});
			// Late joiners get what we've seen so far (theirs and others' messages, deduped by id).
			// shortcut: images aren't relayed to late joiners (too heavy for a backlog burst).
			const backlog = this.messages
				.filter((m) => !m.image)
				.slice(-MAX_HISTORY)
				.map(({ id, name, text, ts, mine }) => ({
					id,
					text,
					ts,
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

		hello.onMessage = async ({ ticket }, { peerId }) => {
			if (this.#verifying.has(peerId)) return; // one hello per peer
			const pending = verifyTicketUser(opts.ticketKey, ticket, { code: this.#code, peerId }).then(
				(v): Peer => {
					const ok = !!v && (!opts.onlyUser || v.userId === opts.onlyUser);
					return { name: ok ? v.name : UNVERIFIED, verified: ok };
				}
			);
			this.#verifying.set(peerId, pending);
			const peer = await pending;
			if (this.#verifying.get(peerId) !== pending) return; // left while we were verifying
			this.peers[peerId] = peer;
			if (peer.verified && this.#local) this.#sendVoice({ on: true, muted: this.muted }, peerId);
			this.#feed(peerId);
			// Fill in names on messages that arrived before the hello.
			for (const m of this.messages)
				if (m.from === peerId && m.name === PENDING) m.name = peer.name;
		};

		chat.onMessage = (msg, { peerId }) => {
			if (!this.#chatGate(peerId)) return;
			const id = cleanId(msg?.id);
			const text = cleanText(msg?.text);
			if (!id || !text) return;
			this.#merge([
				{
					key: newId(),
					id,
					from: peerId,
					// Name comes only from the verified hello, never from the message itself.
					name: this.peers[peerId]?.name ?? PENDING,
					text,
					ts: cleanTs(msg.ts),
					mine: false,
					relayed: false
				}
			]);
		};

		image.onMessage = (data, { peerId, metadata }) => {
			const meta = parseImageMeta(metadata);
			const bytes = toBytes(data);
			if (!meta || !bytes || bytes.byteLength > MAX_IMAGE_BYTES) return;
			const type = sniffImage(bytes); // the declared type is never trusted
			if (!type || this.#seen.has(meta.id)) return;
			this.#merge([
				{
					key: newId(),
					id: meta.id,
					from: peerId,
					name: this.peers[peerId]?.name ?? PENDING,
					text: '',
					ts: meta.ts,
					mine: false,
					relayed: false,
					image: { url: blobUrl(bytes, type), w: meta.w, h: meta.h }
				}
			]);
		};

		history.onMessage = async (items, { peerId }) => {
			// shortcut: relayed names are as reported by the sender; per-message signatures would fix this.
			if (!this.#historyGate(peerId) || !Array.isArray(items)) return;
			if (!(await this.#verifying.get(peerId))?.verified) return;
			const now = Date.now();
			this.#merge(
				items
					.slice(0, MAX_HISTORY)
					.map((v) => parseHistoryItem(v, now))
					.filter((v) => v !== null)
					.map((h) => ({ ...h, key: newId(), from: '', mine: false, relayed: true }))
			);
		};
	}

	/** Verified peers in voice, as `{ name, muted }` (unverified peers are never listed or played). */
	get voiceList() {
		return Object.entries(this.voices)
			.filter(([id]) => this.peers[id]?.verified)
			.map(([id, muted]) => ({ name: this.peers[id].name, muted }));
	}

	/** My voice state goes to verified peers only. */
	#announce(v: WireVoice) {
		for (const [id, p] of Object.entries(this.peers)) if (p.verified) this.#sendVoice(v, id);
	}

	/** Sends my mic only to a peer that is verified and has announced voice. */
	#feed(peerId: string) {
		if (!this.#local || this.#fed.has(peerId)) return;
		if (!this.peers[peerId]?.verified || !(peerId in this.voices)) return;
		this.#fed.add(peerId);
		this.#room.addStream(this.#local, { target: peerId }).forEach((p) => p.catch(() => {}));
	}

	#unfeed(peerId: string) {
		if (!this.#fed.delete(peerId) || !this.#local) return;
		try {
			this.#room.removeStream(this.#local, { target: peerId });
		} catch {
			// peer already gone
		}
	}

	/** Plays a peer's stream only if we're in voice and their ticket verified; otherwise tears it down. */
	#syncAudio(peerId: string) {
		const stream = this.#streams.get(peerId);
		const ok = this.inVoice && this.peers[peerId]?.verified && peerId in this.voices && stream;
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

	send(text: string) {
		const clean = cleanText(text);
		if (!clean) return;
		const msg: WireChat = { id: newId(), text: clean, ts: Date.now() };
		this.#merge([
			{ ...msg, key: msg.id, from: '', name: this.#me.name, mine: true, relayed: false }
		]);
		this.#sendChat(msg).catch((err) => console.error('Failed to send message:', err));
	}

	/** Sends an image file. Throws an Error with a user-facing message if it can't be sent. */
	async sendImage(file: Blob) {
		const { bytes, type, w, h } = await prepareImage(file);
		const meta: WireImageMeta = { id: newId(), ts: Date.now(), w, h };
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

	#merge(incoming: ChatMessage[]) {
		const next = mergeMessages(this.messages, incoming, this.#seen);
		if (next === this.messages) {
			// Duplicates: free any image URLs we made for them.
			for (const m of incoming) if (m.image) URL.revokeObjectURL(m.image.url);
			return;
		}
		// Images trimmed off the end of the list would otherwise stay in memory.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local lookup, not state
		const kept = new Set(next.map((m) => m.key));
		for (const m of [...this.messages, ...incoming])
			if (m.image && !kept.has(m.key)) URL.revokeObjectURL(m.image.url);
		this.messages = next;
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
