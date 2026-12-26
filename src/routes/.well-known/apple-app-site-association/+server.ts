import { error, json } from '@sveltejs/kit';
import { APPLE_TEAM_ID } from '$app/env/private';
import { APP_ID } from '#lib/server/apns.ts';

/** Universal links: these pages open in the iPhone app, if it's installed. */
export function GET() {
	if (!APPLE_TEAM_ID) error(404, 'Not found');
	const appIDs = [`${APPLE_TEAM_ID}.${APP_ID}`];
	const paths = ['/room/*', '/dm/*', '/friends'];
	return json(
		{
			applinks: {
				apps: [],
				// `components` for iOS 13+, `appID`/`paths` for older.
				details: [{ appIDs, appID: appIDs[0], components: paths.map((p) => ({ '/': p })), paths }]
			}
		},
		{ headers: { 'Cache-Control': 'public, max-age=300' } }
	);
}
