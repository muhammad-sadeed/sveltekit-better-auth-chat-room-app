// Must stay fully self-contained (no imports or outer references): hooks.server.ts inlines it through toString().
export function startAscii(panel: HTMLElement, pre: HTMLElement): () => void {
	const RAMP = ' .:-=+*#%@';
	const LINE = 14; // px, must match the line height of `pre`
	let charW = 7.2; // replaced by the measured glyph width (fonts differ: Consolas is narrower)
	let cols = 70;
	let rows = 40;

	const frame = (t: number) => {
		let out = '';
		for (let y = 0; y < rows; y++) {
			for (let x = 0; x < cols; x++) {
				const px = x * 0.11;
				const py = y * 0.22; // chars are ~2x taller than wide
				let v =
					Math.sin(px + t) +
					Math.sin(py * 1.3 - t * 0.8) +
					Math.sin((px + py) * 0.7 + t * 0.6) +
					Math.sin(Math.hypot(px - cols * 0.055, py - rows * 0.11) * 1.2 - t * 1.4);
				v = (v + 4) / 8;

				out += RAMP[Math.min(RAMP.length - 1, Math.floor(v * RAMP.length))];
			}
			out += '\n';
		}
		return out;
	};

	const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	const measure = () => {
		const probe = document.createElement('span');
		probe.textContent = '0'.repeat(100);
		pre.append(probe);
		charW = probe.offsetWidth / 100 || charW; // 0 while the panel is hidden
		probe.remove();
		cols = Math.ceil(panel.clientWidth / charW) + 1;
		rows = Math.ceil(panel.clientHeight / LINE) + 1;
		if (reduced) pre.textContent = frame(0);
	};
	measure();
	const ro = new ResizeObserver(measure);
	ro.observe(panel);
	if (reduced) return () => ro.disconnect();

	let raf: number;
	let last = 0;
	const loop = (now: number) => {
		// ~30fps, ~15fps for a full screen of characters. The login panel is `hidden` below lg:
		// don't burn CPU drawing it.
		if (now - last > (cols * rows > 10_000 ? 60 : 33) && panel.clientWidth > 0) {
			pre.textContent = frame(now / 1000);
			last = now;
		}
		raf = requestAnimationFrame(loop);
	};
	raf = requestAnimationFrame(loop);

	return () => {
		cancelAnimationFrame(raf);
		ro.disconnect();
	};
}
