// Reading url.pathname makes this load re-run on every client-side navigation, so each navigation
// hits the server and the verify/username gate in hooks.server.ts (pages without their own server
// load would otherwise be reached without a server request).
export function load({ url }) {
	void url.pathname;
	return {};
}
