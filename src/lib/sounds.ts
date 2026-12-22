// Short synthesized UI sounds (Web Audio, no files). Everything here is best effort: it never
// throws, and stays silent on the server, when sounds are off or while the browser blocks audio.
import { createSubscriber } from 'svelte/reactivity';

export type Sound = 'message' | 'join' | 'leave';
/** [start offset (s), length (s), from Hz, to Hz, peak gain] */
type Note = [number, number, number, number, number];

const SOUNDS: Record<Sound, Note[]> = {
	message: [[0, 0.1, 330, 880, 0.12]], // bubble "pop"
	join: [
		[0, 0.09, 392, 587, 0.1],
		[0.11, 0.11, 523, 784, 0.1]
	],
	leave: [
		[0, 0.09, 784, 523, 0.1],
		[0.11, 0.11, 587, 392, 0.1]
	]
};
const RINGS = {
	incoming: {
		every: 2500,
		notes: [523, 659, 784, 659, 523, 784].map((f, i): Note => [
			i * 0.14 + (i > 2 ? 0.14 : 0),
			0.13,
			f * 0.6,
			f,
			0.1
		])
	},
	outgoing: {
		every: 3000,
		notes: [
			[0, 0.4, 440, 440, 0.04],
			[0.6, 0.4, 440, 440, 0.04]
		] as Note[]
	}
};

/** A sound that couldn't start within this is dropped, never played late. */
const STALE_MS = 300;
const THROTTLE_MS = 400;
const KEY = 'burble:sounds';
/** Only the tab holding this rings (one ringtone however many tabs are open). */
const RING_LOCK = 'burble:ring';
/** Held (shared) by every tab that's in a call: no tab rings meanwhile. */
const CALL_LOCK = 'burble:call';
/** A ring lock that took longer than this was held by another tab. */
const WAITED_MS = 200;

/** True at most once per `ms` for each key. */
export function throttle(ms: number, now: () => number = Date.now) {
	const last: Record<string, number> = {};
	return (key: string) => {
		const t = now();
		if (t - (last[key] ?? -Infinity) < ms) return false;
		last[key] = t;
		return true;
	};
}
const allow = throttle(THROTTLE_MS);

// --- setting ---

/** Used when storage is unavailable. */
let fallback = true;
const listeners = new Set<() => void>();
function read() {
	try {
		return localStorage.getItem(KEY) !== 'off';
	} catch {
		return fallback;
	}
}
const subscribe = createSubscriber((update) => {
	listeners.add(update);
	addEventListener('storage', update); // changed in another tab
	return () => {
		listeners.delete(update);
		removeEventListener('storage', update);
	};
});

/** Whether sounds are on (default yes). Reactive in components and effects. */
export function soundsOn() {
	subscribe();
	return read();
}

export function setSoundsOn(on: boolean) {
	fallback = on;
	try {
		localStorage.setItem(KEY, on ? 'on' : 'off');
	} catch {
		// private mode etc.: lasts until reload
	}
	if (!on) for (const r of ringing) r.hush();
	listeners.forEach((f) => f());
}

// --- audio ---

let ctx: AudioContext | null = null;
const ringing = new Set<{ tick: () => void; hush: () => void }>();

/** The shared context (created on first use), or null where there's no Web Audio. */
function audio() {
	if (ctx || typeof window === 'undefined' || !window.AudioContext) return ctx;
	ctx = new AudioContext();
	// Autoplay blocked: the first click or key unlocks it, and a ring still going becomes audible.
	const unlock = () => {
		if (!ctx || ctx.state === 'running') return;
		ctx
			.resume()
			.then(() => ringing.forEach((r) => r.tick()))
			.catch(() => {});
	};
	addEventListener('pointerdown', unlock, true);
	addEventListener('keydown', unlock, true);
	return ctx;
}

/** Runs `fn` once audio is running; dropped if that takes longer than STALE_MS. */
function whenRunning(fn: (ac: AudioContext) => void) {
	try {
		const ac = audio();
		if (!ac) return;
		if (ac.state === 'running') return fn(ac);
		const asked = Date.now();
		ac.resume()
			.then(() => {
				if (Date.now() - asked < STALE_MS && ac.state === 'running') fn(ac);
			})
			.catch(() => {});
	} catch {
		// no sound is fine
	}
}

function schedule(ac: AudioContext, out: AudioNode, notes: Note[]) {
	const t0 = ac.currentTime + 0.01;
	for (const [at, length, from, to, peak] of notes) {
		const osc = ac.createOscillator();
		const gain = ac.createGain();
		const start = t0 + at;
		osc.frequency.setValueAtTime(from, start);
		osc.frequency.exponentialRampToValueAtTime(to, start + length * 0.8);
		// Ramped in and out so nothing clicks.
		gain.gain.setValueAtTime(0, start);
		gain.gain.linearRampToValueAtTime(peak, start + 0.012);
		gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
		osc.connect(gain).connect(out);
		osc.onended = () => gain.disconnect();
		osc.start(start);
		osc.stop(start + length + 0.02);
	}
}

export function play(name: Sound): void {
	if (typeof window === 'undefined' || !read() || !allow(name)) return;
	whenRunning((ac) => schedule(ac, ac.destination, SOUNDS[name]));
}

/** Marks this tab as in a call until the returned release is called (or the tab goes away). */
export function holdCall(): () => void {
	let release = () => {};
	const held = new Promise<void>((done) => (release = done));
	if (typeof navigator !== 'undefined')
		navigator.locks?.request(CALL_LOCK, { mode: 'shared' }, () => held).catch(() => {});
	return release;
}

/**
 * Loops until the returned stop is called. Only one tab at a time plays the incoming ring (the next
 * one takes over if it goes away), and none while a tab is in a call.
 */
export function ring(kind: 'incoming' | 'outgoing'): () => void {
	if (typeof window === 'undefined') return () => {};
	const { every, notes } = RINGS[kind];
	const locks = kind === 'incoming' ? navigator.locks : undefined;
	let stopped = false;
	let mine = !locks;
	let askedAt = 0;
	let release: (() => void) | undefined;
	const abort = new AbortController();
	let out: GainNode | null = null;
	let lastAt = 0;

	/** Cuts what's already scheduled, with a short fade. */
	const hush = () => {
		const node = out;
		out = null;
		lastAt = 0;
		if (!node || !ctx) return;
		node.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
		setTimeout(() => node.disconnect(), 100);
	};
	const tick = () => {
		if (stopped || !read()) return;
		whenRunning((ac) => {
			if (stopped) return;
			// Asked for only once this tab can be heard, so a blocked tab doesn't hog the ring.
			if (!mine) {
				if (askedAt) return;
				askedAt = Date.now();
				locks!
					.request(RING_LOCK, { signal: abort.signal }, () => {
						if (stopped) return;
						mine = true;
						// Taking over from another tab: wait a period first. If it let go because the call
						// was declined or cancelled, this tab hears of that too and never makes a sound.
						if (Date.now() - askedAt > WAITED_MS) lastAt = Date.now();
						tick();
						return new Promise<void>((done) => (release = done));
					})
					.catch(() => {}); // aborted by stop()
				return;
			}
			if (!locks) return sound(ac);
			locks
				.query()
				.then(({ held }) => {
					if (stopped || !read()) return;
					if (held?.some((l) => l.name === CALL_LOCK)) hush();
					else sound(ac);
				})
				.catch(() => {});
		});
	};
	const sound = (ac: AudioContext) => {
		if (Date.now() - lastAt < every) return;
		lastAt = Date.now();
		if (!out) {
			out = ac.createGain();
			out.connect(ac.destination);
		}
		schedule(ac, out, notes);
	};
	const entry = { tick, hush };
	ringing.add(entry);
	// Ticks faster than the period: the first play can start late (lock, autoplay unlock).
	const timer = setInterval(tick, 250);
	tick();
	return () => {
		if (stopped) return;
		stopped = true;
		clearInterval(timer);
		ringing.delete(entry);
		abort.abort(); // still waiting for the lock
		release?.();
		hush();
	};
}
