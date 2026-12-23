import { LEGAL_PAGES } from '#lib/legal.ts';

/** The public pages; everything else needs an account. */
export const prerender = false;

export function GET({ url }) {
	const body =
		`<?xml version="1.0" encoding="UTF-8"?>\n` +
		`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` +
		['/login', ...LEGAL_PAGES].map((p) => `<url><loc>${url.origin}${p}</loc></url>`).join('') +
		`</urlset>`;
	return new Response(body, {
		headers: { 'content-type': 'application/xml', 'cache-control': 'public, max-age=86400' }
	});
}
