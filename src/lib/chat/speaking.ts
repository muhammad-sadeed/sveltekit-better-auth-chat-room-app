/** Who is talking: a read-only Web Audio tap on each stream. Nothing is ever connected to the speakers. */

const INTERVAL_MS = 100;
const HANGOVER_MS = 300;
/** RMS of the waveform (-1..1) that counts as voice. */
const THRESHOLD = 0.02;

/** Speaking while loud, and for a short hangover after, so the glow doesn't flicker between words. */
export function holdSpeaking(level: number, lastLoud: number, now: number) {
	const at = level > THRESHOLD ? now : lastLoud;
	return { lastLoud: at, on: now - at < HANGOVER_MS };
}

type Meter = {
	stream: MediaStream;
	source: MediaStreamAudioSourceNode;
	analyser: AnalyserNode;
	lastLoud: number;
	on: boolean;
};

/**
 * Checks `streams()` about 10 times a second and reports changes. Returns the stop function.
 * Without Web Audio (or if it fails) nothing is reported and voice is unaffected.
 */
export function startSpeakingMeter(
	streams: () => Iterable<readonly [string, MediaStream]>,
	onChange: (id: string, on: boolean) => void
): () => void {
	let ctx: AudioContext;
	try {
		ctx = new AudioContext();
	} catch {
		return () => {};
	}
	const meters = new Map<string, Meter>();
	const data = new Float32Array(512);

	const drop = (id: string, m: Meter) => {
		m.source.disconnect();
		meters.delete(id);
		if (m.on) onChange(id, false);
	};

	const tick = () => {
		try {
			// Created outside a click (autoplay policy): stays silent until resumed.
			if (ctx.state === 'suspended') ctx.resume().catch(() => {});
			const current = new Map(streams());
			for (const [id, m] of meters) if (current.get(id) !== m.stream) drop(id, m);
			const now = performance.now();
			for (const [id, stream] of current) {
				let m = meters.get(id);
				if (!m) {
					const source = ctx.createMediaStreamSource(stream);
					const analyser = ctx.createAnalyser();
					analyser.fftSize = data.length;
					source.connect(analyser);
					m = { stream, source, analyser, lastLoud: -Infinity, on: false };
					meters.set(id, m);
				}
				m.analyser.getFloatTimeDomainData(data);
				const level = Math.sqrt(data.reduce((sum, x) => sum + x * x, 0) / data.length);
				const { lastLoud, on } = holdSpeaking(level, m.lastLoud, now);
				m.lastLoud = lastLoud;
				if (on !== m.on) onChange(id, (m.on = on));
			}
		} catch {
			// e.g. a stream without an audio track: no glow, try again next tick.
		}
	};
	const timer = setInterval(tick, INTERVAL_MS);

	return () => {
		clearInterval(timer);
		for (const [id, m] of meters) drop(id, m);
		ctx.close().catch(() => {});
	};
}
