import { json } from '@sveltejs/kit';
import { ANDROID_CERT_SHA256 } from '$app/env/private';

/** Digital Asset Links: lets the Android TWA open this site full-screen (no URL bar). */
export function GET() {
	return json(
		ANDROID_CERT_SHA256.length
			? [
					{
						relation: ['delegate_permission/common.handle_all_urls'],
						target: {
							namespace: 'android_app',
							package_name: 'com.muhammadsadeed.p2pchat',
							sha256_cert_fingerprints: ANDROID_CERT_SHA256
						}
					}
				]
			: [],
		{ headers: { 'Cache-Control': 'public, max-age=300' } }
	);
}
