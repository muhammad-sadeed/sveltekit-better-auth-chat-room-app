import { expect, test } from 'bun:test';
import { deviceName } from './device.ts';

const mac =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)';
const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)';
const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15';

test.each([
	[`${win} Chrome/143.0.0.0 Safari/537.36`, 'Chrome on Windows'],
	[`${win} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`, 'Edge on Windows'],
	[`${win} Chrome/142.0.0.0 Safari/537.36 OPR/126.0.0.0`, 'Opera on Windows'],
	[
		`${win} P2P Chat/1.0.1 Chrome/142.0.0.0 Electron/44.9.0 Safari/537.36`,
		'Burble desktop app on Windows'
	],
	[
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15',
		'Safari on Mac'
	],
	[`${mac} Chrome/143.0.0.0 Safari/537.36`, 'Chrome on Mac'],
	['Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0', 'Firefox on Linux'],
	[`${ios} (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1`, 'Safari on iPhone'],
	[`${ios} (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1`, 'Chrome on iPhone'],
	[`${ios} (KHTML, like Gecko) FxiOS/145.0 Mobile/15E148 Safari/605.1.15`, 'Firefox on iPhone'],
	// A web app on the iPhone Home Screen names no browser.
	[`${ios} (KHTML, like Gecko) Mobile/15E148`, 'iPhone'],
	[
		'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
		'Chrome on Android'
	],
	[
		'Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36',
		'Burble chat bubble on Android'
	],
	['Burble/2.0.0 (Android 15; Pixel 8)', 'Burble app on Android'],
	['Burble/2.0.0 (iPhone; iOS 19)', 'Burble app on iPhone'],
	['curl/8.7.1', 'Unknown device'],
	['', 'Unknown device'],
	[null, 'Unknown device'],
	['<script>alert(1)</script>', 'Unknown device']
])('%s → %s', (ua, name) => expect(deviceName(ua)).toBe(name));
