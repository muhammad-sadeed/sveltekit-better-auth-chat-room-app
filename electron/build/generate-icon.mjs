/**
 * Generates electron/build/icon.png (1024x1024, rounded dark tile, transparent corners) from
 * src/lib/assets/logo.svg, plus the PWA/Android
 * icons in static/ (192, 512 and a full-bleed maskable 512).
 *
 * Usage: bun run electron/build/generate-icon.mjs
 */
import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const svgPath = join(root, 'src', 'lib', 'assets', 'logo.svg');

const svg = readFileSync(svgPath, 'utf8');
// Mark paths only (viewBox 32), recolored to the icon foreground.
const inner = svg
	.replace(/^[\s\S]*?<svg[^>]*>/, '')
	.replace(/<\/svg>\s*$/, '')
	.replace(/<title>.*?<\/title>/, '');
// Center on the mark's bounding box (x 3..29, y 3..29), not the viewBox.
const BOX = { cx: 16, cy: 16, w: 26 };

function render(out, size, fill, { radius = 0 } = {}) {
	const scale = (size * fill) / BOX.w;
	const tx = size / 2 - BOX.cx * scale;
	const ty = size / 2 - BOX.cy * scale;
	const bg = `<rect width="${size}" height="${size}" rx="${size * radius}" fill="#171717"/>`;
	const padded = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  ${bg}<g fill="#fafafa" transform="translate(${tx},${ty}) scale(${scale})">${inner}</g>
</svg>`;
	const resvg = new Resvg(padded, { fitTo: { mode: 'width', value: size } });
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(out, resvg.render().asPng());
	console.log(`icon written to ${out}`);
}

render(join(root, 'electron', 'build', 'icon.png'), 1024, 0.56, { radius: 0.22 });
render(join(root, 'static', 'icon-192.png'), 192, 0.56, { radius: 0.22 });
render(join(root, 'static', 'icon-512.png'), 512, 0.56, { radius: 0.22 });
// Maskable: full-bleed, launchers crop it, so keep the mark inside the 80% safe zone.
render(join(root, 'static', 'icon-maskable-512.png'), 512, 0.5);
