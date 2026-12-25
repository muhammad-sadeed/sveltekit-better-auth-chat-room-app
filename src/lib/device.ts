// First match wins: most browsers also name the ones they descend from.
const APPS: [RegExp, string][] = [
	[/Electron\//, 'Burble desktop app'],
	[/^Burble\/\S+ \(/, 'Burble app'], // the native apps: `Burble/<version> (Android 15; <model>)`
	[/; wv\)/, 'Burble chat bubble'], // the Android app's pop-out; the app itself is Chrome
	[/Edg(A|iOS)?\//, 'Edge'],
	[/OPR\/|OPT\//, 'Opera'],
	[/SamsungBrowser\//, 'Samsung Internet'],
	[/Firefox\/|FxiOS\//, 'Firefox'],
	[/Chrome\/|CriOS\//, 'Chrome'],
	[/Version\/.*Safari\//, 'Safari']
];
const SYSTEMS: [RegExp, string][] = [
	[/iPhone/, 'iPhone'],
	[/iPad/, 'iPad'],
	[/Android/, 'Android'],
	[/CrOS/, 'ChromeOS'],
	[/Windows/, 'Windows'],
	[/Macintosh/, 'Mac'], // iPads too, unless they ask for mobile sites
	[/Linux/, 'Linux']
];

/** "Chrome on Windows" from a user agent, for the list of signed-in devices. */
export function deviceName(userAgent: string | null | undefined) {
	const find = (list: [RegExp, string][]) => list.find(([re]) => re.test(userAgent ?? ''))?.[1];
	return [find(APPS), find(SYSTEMS)].filter(Boolean).join(' on ') || 'Unknown device';
}
