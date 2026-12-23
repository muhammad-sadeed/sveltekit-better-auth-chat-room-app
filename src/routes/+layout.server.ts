import { getSiteConfig } from '#lib/server/site.ts';
import { pushKey } from '#lib/server/push.ts';

// Reading url.pathname makes this load re-run on every client-side navigation, so each navigation
// hits the server and the verify/username gate in hooks.server.ts (pages without their own server
// load would otherwise be reached without a server request). Also carries the announcement banner.
// Also renders into the edge-cached signed-out /login HTML: no per-user data here.
export async function load({ url }) {
	void url.pathname;
	return { banner: (await getSiteConfig()).banner, pushKey };
}
