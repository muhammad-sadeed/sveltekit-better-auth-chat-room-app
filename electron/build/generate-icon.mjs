/**
 * Generates electron/build/icon.png (1024x1024, transparent background) from
 * src/lib/assets/favicon.svg, centered on a square canvas, plus the PWA/Android
 * icons in static/ (192, 512 and a maskable 512 on a white background).
 *
 * Usage: bun run electron/build/generate-icon.mjs
 */
import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const svgPath = join(root, 'src', 'lib', 'assets', 'favicon.svg');
const outPath = join(root, 'electron', 'build', 'icon.png');

const svg = readFileSync(svgPath, 'utf8');

// Extract the inner content of the favicon svg (everything between the <svg> tags).
const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

// Original favicon viewBox is 107x128; center it on a square canvas at `fill` of the height.
const vb = { w: 107, h: 128 };

function render(out, size, fill, background) {
	const scale = (size * fill) / vb.h;
	const tx = size / 2 - (vb.w / 2) * scale;
	const ty = size / 2 - (vb.h / 2) * scale;
	const bg = background ? `<rect width="${size}" height="${size}" fill="${background}"/>` : '';
	const padded = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  ${bg}<g transform="translate(${tx},${ty}) scale(${scale})">${inner}</g>
</svg>`;
	const resvg = new Resvg(padded, { fitTo: { mode: 'width', value: size } });
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(out, resvg.render().asPng());
	console.log(`icon written to ${out}`);
}

render(outPath, 1024, 0.72);
render(join(root, 'static', 'icon-192.png'), 192, 0.72);
render(join(root, 'static', 'icon-512.png'), 512, 0.72);
// Maskable: launchers crop to a circle/squircle, so keep the logo inside the 80% safe zone.
render(join(root, 'static', 'icon-maskable-512.png'), 512, 0.55, '#ffffff');
