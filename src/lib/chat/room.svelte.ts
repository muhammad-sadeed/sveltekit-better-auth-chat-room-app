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
	sniffImage,
	verifyTicket,
	type ChatMessage,
	type Ticket,
	type WireChat,
	type WireHistoryItem,
	type WireImageMeta
} from './protocol.ts';
import { prepareImage } from './image.ts';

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

	constructor(opts: {
		code: string;
		roomKey: string;
		iceServers: RTCIceServer[];
		ticketKey: JsonWebKey;
		ticket: Ticket;
		me: { name: string };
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
				rtcConfig: { iceServers: opts.iceServers }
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
			this.#verifying.delete(peerId);
		};

		hello.onMessage = async ({ ticket }, { peerId }) => {
			if (this.#verifying.has(peerId)) return; // one hello per peer
			const pending = verifyTicket(opts.ticketKey, ticket, { code: this.#code, peerId }).then(
				(name): Peer => ({ name: name ?? UNVERIFIED, verified: name !== null })
			);
			this.#verifying.set(peerId, pending);
			const peer = await pending;
			if (this.#verifying.get(peerId) !== pending) return; // left while we were verifying
			this.peers[peerId] = peer;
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
		for (const m of this.messages) if (m.image) URL.revokeObjectURL(m.image.url);
		return this.#room.leave();
	}
}
