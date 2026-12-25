import { RTCPeerConnection } from 'react-native-webrtc';

type Args<K extends 'setLocalDescription' | 'setRemoteDescription' | 'dispatchEvent'> = Parameters<
	RTCPeerConnection[K]
>[0];

/**
 * Browsers run description changes one at a time and ask for a new offer only once they're done.
 * react-native-webrtc does neither, and trystero relies on it: when both sides turned their mic on or
 * off at the same moment, both ended up waiting for the other's answer for good (no sound).
 */
export class PeerConnection extends RTCPeerConnection {
	#queue: Promise<unknown> = Promise.resolve();
	#running = 0;
	#needed: Args<'dispatchEvent'> | null = null;

	#run<T>(change: () => Promise<T>) {
		this.#running++;
		const result = this.#queue
			.then(() => {
				// Once closed, the native side is gone and this call would crash the whole app.
				if (this.signalingState === 'closed') throw new Error('Connection closed');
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
		if (this.signalingState === 'stable') super.dispatchEvent(event);
	}

	setLocalDescription(d?: Args<'setLocalDescription'>) {
		return this.#run(() => super.setLocalDescription(d));
	}

	setRemoteDescription(d: Args<'setRemoteDescription'>) {
		return this.#run(() => super.setRemoteDescription(d));
	}

	dispatchEvent(event: Args<'dispatchEvent'>) {
		if (event.type !== 'negotiationneeded') return super.dispatchEvent(event);
		this.#needed = event;
		this.#negotiate();
		return true;
	}
}
