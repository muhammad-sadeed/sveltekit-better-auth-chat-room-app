/**
 * Renders the Android launcher icons, splash and widget preview from
 * src/lib/assets/favicon.svg into android/app/src/main/res.
 *
 * Usage (repo root): bun run android/scripts/generate-icons.mjs
 */
import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const res = join(root, 'android', 'app', 'src', 'main', 'res');
const svg = readFileSync(join(root, 'src', 'lib', 'assets', 'favicon.svg'), 'utf8');

// Favicon viewBox is 107x128; inner markup is reused inside our own canvases.
const VB = { w: 107, h: 128 };
const inner = svg
	.replace(/^[\s\S]*?<svg[^>]*>/, '')
	.replace(/<\/svg>\s*$/, '')
	.replace(/<title>.*?<\/title>/, '');
const paths = [...inner.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);

/** Logo placed centered on a size x size canvas, logo height = frac * size. */
function logo(size, frac, body = inner) {
	const scale = (size * frac) / VB.h;
	const tx = size / 2 - (VB.w / 2) * scale;
	const ty = size / 2 - (VB.h / 2) * scale;
	return `<g transform="translate(${tx},${ty}) scale(${scale})">${body}</g>`;
}

function png(file, w, h, body) {
	const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
	const out = new Resvg(doc, {
		fitTo: { mode: 'width', value: w },
		font: { loadSystemFonts: true }
	})
		.render()
		.asPng();
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, out);
}

// Monochrome (themed icon): outer shape with the inner "S" cut out.
const mono = `<defs><mask id="m"><rect x="-10" y="-10" width="200" height="200" fill="#fff"/><path d="${paths[1]}" fill="#000"/></mask></defs><path d="${paths[0]}" fill="#000" mask="url(#m)"/>`;

const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [name, k] of Object.entries(densities)) {
	const dir = join(res, `mipmap-${name}`);
	// Adaptive layers are 108dp; the logo stays inside the 66dp safe zone.
	const a = Math.round(108 * k);
	png(join(dir, 'ic_launcher_foreground.png'), a, a, logo(a, 0.46));
	png(join(dir, 'ic_launcher_monochrome.png'), a, a, logo(a, 0.46, mono));
	// No legacy 48dp PNGs: minSdk is 26, so every device uses the adaptive icon.
}

// TWA splash image and widget logo.
png(join(res, 'drawable-nodpi', 'splash.png'), 384, 384, logo(384, 0.9));

// Widget picker preview (pre-Android 12; 12+ renders previewLayout instead).
const W = 720,
	H = 180;
const font = `font-family="Roboto, Helvetica, Arial, sans-serif"`;
png(
	join(res, 'drawable-nodpi', 'widget_preview.png'),
	W,
	H,
	`<rect width="${W}" height="${H}" rx="48" fill="#fff"/>
	<g transform="translate(40,54)">${logo(72, 1)}</g>
	<text x="130" y="103" ${font} font-size="38" font-weight="700" fill="#0a0a0a">P2P Chat</text>
	<rect x="352" y="45" width="168" height="90" rx="24" fill="#0a0a0a"/>
	<text x="436" y="102" ${font} font-size="27" fill="#fff" text-anchor="middle">New room</text>
	<rect x="532" y="45" width="152" height="90" rx="24" fill="#f0f0f0"/>
	<text x="608" y="102" ${font} font-size="27" fill="#0a0a0a" text-anchor="middle">Join room</text>`
);

console.log(`icons written to ${res}`);
