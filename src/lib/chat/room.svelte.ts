import { joinRoom } from 'trystero';
import {
	MAX_HISTORY,
	MAX_MESSAGES,
	cleanId,
	cleanText,
	cleanTs,
	makeRateGate,
	mergeMessages,
	newId,
	parseHistoryItem,
	verifyTicket,
	type ChatMessage,
	type Ticket,
	type WireChat,
	type WireHistoryItem
} from './protocol.ts';

export { MAX_TEXT } from './protocol.ts';
export type { ChatMessage } from './protocol.ts';

type Peer = { name: string; verified: boolean };

const PENDING = '…';
const UNVERIFIED = 'Unverified peer';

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
				// Default is 256 MiB per frame; a full history (100 × 4000 chars) fits well under this.
				maxReceiveBytes: 2 * 1024 * 1024,
				rtcConfig: { iceServers: opts.iceServers }
			},
			opts.code
		);

		const chat = this.#room.makeAction<WireChat>('chat');
		const hello = this.#room.makeAction<{ ticket: Ticket }>('hello');
		const history = this.#room.makeAction<WireHistoryItem[]>('history');
		this.#sendChat = chat.send;

		this.#room.onPeerJoin = (peerId) => {
			this.peers[peerId] ??= { name: PENDING, verified: false };
			hello.send({ ticket: this.#ticket }, { target: peerId }).catch(() => {});
			// Late joiners get what we've seen so far (theirs and others' messages, deduped by id).
			const backlog = this.messages.slice(-MAX_HISTORY).map(({ id, name, text, ts, mine }) => ({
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

	#merge(incoming: ChatMessage[]) {
		this.messages = mergeMessages(this.messages, incoming, this.#seen);
	}

	/** Restores messages carried over from the other desktop window (sanitized like peer input). */
	seed(items: unknown) {
		if (!Array.isArray(items)) return;
		const now = Date.now();
		this.#merge(
			items.slice(-MAX_MESSAGES).flatMap((v) => {
				const h = parseHistoryItem(v, now);
				if (!h) return [];
				const mine = (v as { mine?: unknown }).mine === true;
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
		return this.#room.leave();
	}
}
