import { RTCPeerConnection, type MediaStreamTrack } from 'react-native-webrtc';

type Args<K extends 'setLocalDescription' | 'setRemoteDescription' | 'dispatchEvent'> = Parameters<
	RTCPeerConnection[K]
>[0];

/**
 * react-native-webrtc's connection, made safe for trystero:
 * - Browsers run description changes one at a time and ask for a new offer only once they're done. It
 *   does neither: when both sides turned their mic on or off at the same moment, both ended up waiting
 *   for the other's answer for good (no sound).
 * - Any call after close() can crash the whole app: the native side is gone.
 * - It plays every track that arrives, by itself. Here a track is off until `hear(true)`.
 */
export class PeerConnection extends RTCPeerConnection {
	/** Every connection not closed yet. */
	static readonly all = new Set<PeerConnection>();
	/** A track arrived, switched off: room.ts decides if it may be heard. */
	static onTrack = () => {};

	#queue: Promise<unknown> = Promise.resolve();
	#running = 0;
	#needed: Args<'dispatchEvent'> | null = null;
	#incoming = new Set<MediaStreamTrack>();
	#closed = false;
	#lost = false;

	constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) {
		super(...args);
		PeerConnection.all.add(this);
	}

	/** Ended (or ending) because the network went, not because one side closed it. */
	get lost() {
		return this.#closed ? this.#lost : ['disconnected', 'failed'].includes(this.connectionState);
	}

	/** Lets the other side's sound through, or not. Video never. */
	hear(on: boolean) {
		if (this.#closed) return;
		for (const t of this.#incoming) t.enabled = on && t.kind === 'audio';
	}

	#check() {
		if (this.#closed) throw new Error('Connection closed');
	}

	#run<T>(change: () => Promise<T>) {
		this.#running++;
		const result = this.#queue
			.then(() => {
				this.#check();
				return change();
			})
			.finally(() => {
				this.#running--;
				// Mid-negotiation the event is outdated: the native side raises it again if still needed.
				if (this.signalingState !== 'stable') this.#needed = null;
				this.#negotiate();
			});
		this.#queue = result.catch(() => {});
		return result;
	}

	#negotiate() {
		const event = this.#needed;
		if (!event || this.#running) return;
		this.#needed = null;
		if (this.signalingState === 'stable' && !this.#closed) super.dispatchEvent(event);
	}

	setLocalDescription(d?: Args<'setLocalDescription'>) {
		return this.#run(() => super.setLocalDescription(d));
	}

	setRemoteDescription(d: Args<'setRemoteDescription'>) {
		return this.#run(() => super.setRemoteDescription(d));
	}

	async createOffer(...args: Parameters<RTCPeerConnection['createOffer']>) {
		this.#check();
		return super.createOffer(...args);
	}

	async createAnswer() {
		this.#check();
		return super.createAnswer();
	}

	async addIceCandidate(...args: Parameters<RTCPeerConnection['addIceCandidate']>) {
		this.#check();
		return super.addIceCandidate(...args);
	}

	addTrack(...args: Parameters<RTCPeerConnection['addTrack']>) {
		this.#check();
		return super.addTrack(...args);
	}

	removeTrack(...args: Parameters<RTCPeerConnection['removeTrack']>) {
		this.#check();
		super.removeTrack(...args);
	}

	restartIce() {
		if (!this.#closed) super.restartIce();
	}

	close() {
		if (this.#closed) return;
		this.#lost = this.lost;
		this.#closed = true;
		PeerConnection.all.delete(this);
		super.close();
		// The event that says so comes later; until then trystero would pick this connection again.
		this.connectionState = 'closed';
	}

	dispatchEvent(event: Args<'dispatchEvent'>) {
		if (event.type === 'track') {
			const { track } = event as unknown as { track: MediaStreamTrack };
			// Both, because a track can be on natively while its JavaScript side already says off.
			track.enabled = true;
			track.enabled = false;
			this.#incoming.add(track);
			super.dispatchEvent(event);
			PeerConnection.onTrack();
			return true;
		}
		if (event.type !== 'negotiationneeded') return super.dispatchEvent(event);
		this.#needed = event;
		this.#negotiate();
		return true;
	}
}
