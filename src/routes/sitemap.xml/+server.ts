/** Only the sign-in page is public; everything else needs an account. */
export const prerender = false;

export function GET({ url }) {
	const body =
		`<?xml version="1.0" encoding="UTF-8"?>\n` +
		`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` +
		`<url><loc>${url.origin}/login</loc></url></urlset>`;
	return new Response(body, {
		headers: { 'content-type': 'application/xml', 'cache-control': 'public, max-age=86400' }
	});
}
