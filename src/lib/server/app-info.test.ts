import { expect, test } from 'bun:test';
import { latestRelease } from './app-info.ts';

const at =
	'https://github.com/muhammad-sadeed/sveltekit-better-auth-chat-room-app/releases/download/';
const apk = { name: 'Burble-1.2.3.apk', browser_download_url: at + 'v1.2.3/Burble-1.2.3.apk' };

test('the APK of the latest release', () => {
	const exe = { name: 'Burble-Setup.exe', browser_download_url: at + 'v1.2.3/Burble-Setup.exe' };
	expect(latestRelease({ tag_name: 'v1.2.3', assets: [exe, apk] })).toEqual({
		version: '1.2.3',
		url: apk.browser_download_url
	});
});

test('nothing without one, or from anywhere else', () => {
	for (const bad of [
		null,
		{},
		{ tag_name: 'v1.2.3', assets: [] },
		{ tag_name: 'win-build-39', assets: [apk] },
		{ tag_name: 'v1.2.3', assets: {} },
		{
			tag_name: 'v1.2.3',
			assets: [{ name: 'a.apk', browser_download_url: 'https://evil.test/a.apk' }]
		}
	])
		expect(latestRelease(bad)).toBeNull();
});
