import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { call } from './api.ts';
import { VERSION } from './config.ts';
import type { Api } from './types.ts';

const number = (v: string) => v.split('.').reduce((n, part) => n * 1000 + (Number(part) || 0), 0);

/** `needed`: too old to work with the server. `newer`: Android's next APK (iPhones update by the App Store). */
export function useUpdate() {
	const [info, setInfo] = useState<Api['appInfo'][1] | null>(null);
	useEffect(() => void call('appInfo').then(setInfo, () => {}), []);
	const latest = Platform.OS === 'android' ? info?.latest : null;
	return {
		needed: !!info && number(VERSION) < number(info.minVersion),
		newer: latest && number(latest.version) > number(VERSION) ? latest : null
	};
}
