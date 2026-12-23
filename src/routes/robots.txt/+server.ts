import { LEGAL_PAGES } from '#lib/legal.ts';

/** A route, not a static file, so the Sitemap line follows whatever domain serves it. */
export function GET({ url }) {
	const body = [
		'User-agent: *',
		...['/login', ...LEGAL_PAGES].map((p) => `Allow: ${p}`),
		...['/api/', '/admin', '/room/', '/dm/', '/reset', '/verify', '/welcome'].map(
			(p) => `Disallow: ${p}`
		),
		'',
		`Sitemap: ${url.origin}/sitemap.xml`,
		''
	].join('\n');
	return new Response(body, {
		headers: { 'content-type': 'text/plain', 'cache-control': 'public, max-age=86400' }
	});
}
