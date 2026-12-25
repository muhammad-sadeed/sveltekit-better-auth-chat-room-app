import { getRelaySockets, joinRoom, pauseRelayReconnection } from 'trystero';
import { mediaDevices, type MediaStream } from 'react-native-webrtc';
import {
	MAX_HISTORY,
	MAX_IMAGE_BYTES,
	cleanId,
	cleanText,
	cleanTs,
	makeRateGate,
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
	type ChatMessage,
	type Reaction,
	type Ticket,
	type WireChat,
	type WireHistoryItem,
	type WireImageMeta,
	type WireReaction,
	type WireVoice
} from '../src/lib/chat/protocol.ts';
import { RELAYS } from '../src/lib/chat/inbox-pure.ts';
import { PENDING } from '../src/lib/chat/people.ts';
import { fromByteArray } from 'react-native-quick-base64';
import { PeerConnection } from './peer-connection.ts';
import type { RoomData } from './server.ts';

const UNVERIFIED = 'Unverified peer';
const HANDLE = /^@[a-z0-9_]{3,20}$/;
type Peer = { name: string; verified: boolean; fun?: boolean };

/** Cuts trystero off from the relays until `resumeRelayReconnection()`. */
export function dropRelays() {
	pauseRelayReconnection();
	for (const socket of Object.values(getRelaySockets()) as WebSocket[]) {
		// Told at once: a dead socket can take a minute to notice.
		const lost = socket.onclose as (() => void) | null;
		socket.onclose = null;
		socket.close();
		lost?.();
	}
}

export class Room {
	messages: ChatMessage[] = [];
	peers: Record<string, Peer> = {};
	voices: Record<string, boolean> = {};
	typing: Record<string, boolean> = {};
	inVoice = false;
	muted = false;

	#room;
	#seen = new Set<string>();
	#verifying = new Map<string, Promise<Peer>>();
	#streams = new Map<string, MediaStream>();
	#fed = new Set<string>();
	#local: MediaStream | null = null;
	#joining = false;
	#closed = false;
	#typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
	#send;

	constructor(
		readonly data: RoomData,
		private changed: () => void,
		log: (line: string) => void,
		messages: ChatMessage[] = []
	) {
		this.messages = mergeMessages([], messages, this.#seen);
		this.#room = joinRoom(
			{
				appId: 'sv-better-auth-chat',
				password: data.roomKey,
				maxReceiveBytes: 6 * 1024 * 1024,
				rtcConfig: { iceServers: data.iceServers },
				rtcPolyfill: PeerConnection as unknown as typeof globalThis.RTCPeerConnection,
				relayConfig: { urls: process.env.EXPO_PUBLIC_RELAYS?.split(',') ?? RELAYS }
			},
			data.code,
			{ onJoinError: (e) => log(`join error: ${e.error}`) }
		);
		const chatGate = makeRateGate(20, 5000);
		const historyGate = makeRateGate(3, 60_000);
		const imageGate = makeRateGate(10, 60_000);
		const chat = this.#room.makeAction<WireChat>('chat');
		const hello = this.#room.makeAction<{ ticket: Ticket; fun?: boolean }>('hello');
		const history = this.#room.makeAction<WireHistoryItem[]>('history');
		const image = this.#room.makeAction<Uint8Array>('image', {
			onReceive: ({ byteLength, peerId }) => byteLength <= MAX_IMAGE_BYTES && imageGate(peerId)
		});
		const voice = this.#room.makeAction<WireVoice>('voice');
		const react = this.#room.makeAction<WireReaction>('react');
		const typing = this.#room.makeAction<boolean>('typing');
		this.#send = { chat, image, voice, react, typing };

		this.#room.onPeerJoin = (id) => {
			log(`peer joined ${id}`);
			this.peers[id] ??= { name: PENDING, verified: false };
			hello.send({ ticket: data.ticket, fun: true }, { target: id }).catch(() => {});
			const backlog = this.messages
				.filter((m) => !m.image)
				.slice(-MAX_HISTORY)
				.map(({ id, name, text, ts, re }) => ({ id, name, text, ts, re }));
			if (backlog.length) history.send(backlog, { target: id }).catch(() => {});
			changed();
		};
		this.#room.onPeerLeave = (id) => {
			log(`peer left ${this.peers[id]?.name} ${id}`);
			this.#verifying.delete(id);
			this.#streams.delete(id);
			this.#fed.delete(id);
			for (const map of [this.peers, this.voices, this.typing]) delete map[id];
			changed();
		};

		hello.onMessage = async ({ ticket, fun }, { peerId }) => {
			if (this.#verifying.has(peerId)) return;
			const pending = verifyTicketUser(data.ticketKey, ticket, { code: data.code, peerId }).then(
				(v): Peer => ({ name: v?.name ?? UNVERIFIED, verified: !!v, fun: fun === true })
			);
			this.#verifying.set(peerId, pending);
			const peer = await pending;
			if (this.#verifying.get(peerId) !== pending) return;
			this.peers[peerId] = peer;
			log(`${peer.verified ? 'verified' : 'NOT verified'} ${peer.name}`);
			if (peer.verified && this.#local) this.#announce(peerId);
			this.#syncVoice(peerId);
			changed();
		};
		chat.onMessage = async (msg, { peerId }) => {
			if (!chatGate(peerId)) return;
			const peer = await this.#verifying.get(peerId);
			const id = cleanId(msg?.id);
			const text = cleanText(msg?.text);
			if (!id || !text) return;
			delete this.typing[peerId];
			this.#add({ id, text, ts: cleanTs(msg.ts), ...parseRe(msg.re) }, peerId, peer?.name);
		};
		history.onMessage = async (items, { peerId }) => {
			if (!historyGate(peerId) || !Array.isArray(items)) return;
			if (!(await this.#verifying.get(peerId))?.verified) return;
			const parsed = items.slice(0, MAX_HISTORY).map((v) => parseHistoryItem(v));
			// A relayed name is only hearsay: it must not pass for "You" or a system label.
			for (const h of parsed)
				if (h) this.#add(h, '', HANDLE.test(h.name) ? h.name : UNVERIFIED, { relayed: true });
		};
		image.onMessage = async (bytes, { peerId, metadata }) => {
			const peer = await this.#verifying.get(peerId);
			const meta = parseImageMeta(metadata);
			const type = bytes instanceof Uint8Array ? sniffImage(bytes) : null;
			if (!meta || !type) return;
			log(`image ${type} ${bytes.byteLength} bytes`);
			this.#addImage(meta, bytes, type, peerId, peer?.name);
		};
		react.onMessage = async (msg, { peerId }) => {
			const r = parseReaction(msg);
			if (!r || !(await this.#verifying.get(peerId))?.verified) return;
			this.#setReaction(r, peerId);
		};
		typing.onMessage = (on, { peerId }) => {
			if (!this.peers[peerId]?.verified) return;
			clearTimeout(this.#typingTimers.get(peerId));
			if (on !== true) delete this.typing[peerId];
			else {
				this.typing[peerId] = true;
				const forget = () => (delete this.typing[peerId], changed());
				this.#typingTimers.set(peerId, setTimeout(forget, 4000));
			}
			changed();
		};
		voice.onMessage = (msg, { peerId }) => {
			const v = parseVoice(msg);
			if (!v) return;
			if (v.on) this.voices[peerId] = v.muted;
			else delete this.voices[peerId];
			this.#syncVoice(peerId);
			changed();
		};
		this.#room.onPeerStream = (stream, peerId) => {
			this.#streams.set(peerId, stream as unknown as MediaStream);
			this.#syncVoice(peerId);
		};
	}

	#add(
		m: WireChat & { image?: ChatMessage['image'] },
		from: string,
		name = PENDING,
		extra: { mine?: boolean; relayed?: boolean } = {}
	) {
		const full = { ...m, key: newId(), from, name, mine: false, relayed: false, ...extra };
		this.messages = mergeMessages(this.messages, [full], this.#seen);
		this.changed();
	}

	#addImage(meta: WireImageMeta, bytes: Uint8Array, type: string, from: string, name?: string) {
		const { w, h, ...rest } = meta;
		const url = `data:${type};base64,${fromByteArray(bytes)}`;
		this.#add({ ...rest, text: '', image: { url, w, h } }, from, name, { mine: !from });
	}

	#setReaction({ id, emoji, on }: WireReaction, who: string) {
		this.messages = this.messages.map((m) =>
			m.id === id ? { ...m, reactions: setReaction(m.reactions, who, emoji, on) } : m
		);
		this.changed();
	}

	#ids(test: (p: Peer) => unknown = () => true) {
		return Object.keys(this.peers).filter((id) => this.peers[id].verified && test(this.peers[id]));
	}

	#announce(target: string | string[]) {
		const v = { on: this.inVoice, muted: this.muted };
		if (target.length) this.#send.voice.send(v, { target }).catch(() => {});
	}

	/** My mic goes to verified peers in voice; theirs is heard only once verified and I'm in voice. */
	#syncVoice(id: string) {
		const ok = !!this.#local && !!this.peers[id]?.verified && id in this.voices;
		// React Native plays a remote track by itself as soon as it arrives.
		for (const t of this.#streams.get(id)?.getAudioTracks() ?? []) t.enabled = ok;
		if (!this.#local || ok === this.#fed.has(id)) return;
		const stream = this.#local as unknown as globalThis.MediaStream;
		if (ok) {
			this.#fed.add(id);
			for (const p of this.#room.addStream(stream, { target: id })) p.catch(() => {});
		} else {
			this.#fed.delete(id);
			this.#room.removeStream(stream, { target: id });
		}
	}

	send(text: string, re?: string) {
		const msg = { id: newId(), text, ts: Date.now(), ...parseRe(re) };
		this.#add(msg, '', this.data.me.name, { mine: true });
		return this.#send.chat.send(msg);
	}

	sendImage(bytes: Uint8Array, w: number, h: number) {
		const type = sniffImage(bytes);
		if (!type || bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("Can't send that image");
		const meta: WireImageMeta = { id: newId(), ts: Date.now(), w, h };
		this.#addImage(meta, bytes, type, '', this.data.me.name);
		return this.#send.image.send(bytes, { metadata: meta });
	}

	react(id: string, emoji: Reaction) {
		const on = !this.messages.find((m) => m.id === id)?.reactions?.[emoji]?.includes('');
		this.#setReaction({ id, emoji, on }, '');
		const target = this.#ids((p) => p.fun);
		if (target.length) this.#send.react.send({ id, emoji, on }, { target }).catch(() => {});
	}

	setTyping(on: boolean) {
		const target = this.#ids((p) => p.fun);
		if (target.length) this.#send.typing.send(on, { target }).catch(() => {});
	}

	async joinVoice() {
		if (this.#local || this.#joining || this.#closed) return;
		this.#joining = true;
		const stream = await mediaDevices
			.getUserMedia({ audio: true })
			.finally(() => (this.#joining = false));
		// Asking for permission pauses the app, which closes the room: don't leave the mic on.
		if (this.#closed) return stream.release();
		this.#local = stream;
		this.inVoice = true;
		this.#announce(this.#ids());
		for (const id of Object.keys(this.peers)) this.#syncVoice(id);
		this.changed();
	}

	toggleMute() {
		this.muted = !this.muted;
		for (const t of this.#local?.getAudioTracks() ?? []) t.enabled = !this.muted;
		this.#announce(this.#ids());
		this.changed();
	}

	leaveVoice() {
		const stream = this.#local;
		if (!stream) return;
		for (const id of this.#fed)
			this.#room.removeStream(stream as unknown as globalThis.MediaStream, { target: id });
		this.#fed.clear();
		this.#local = null;
		this.inVoice = this.muted = false;
		stream.release();
		this.#announce(this.#ids());
		for (const id of this.#streams.keys()) this.#syncVoice(id);
		this.changed();
	}

	/** Live connections, for measuring. */
	get connections() {
		return this.#room.getPeers();
	}

	close() {
		this.#closed = true;
		this.leaveVoice();
		return this.#room.leave();
	}
}
