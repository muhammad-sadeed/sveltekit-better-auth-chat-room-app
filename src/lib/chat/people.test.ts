import { expect, test } from 'bun:test';
import { PENDING, peopleHere, voiceByName } from './people.ts';

const peer = (name: string, verified = true) => ({ name, verified });

test('one entry per person, without my other tabs or peers still connecting', () => {
	const peers = {
		a: peer('@zed'),
		b: peer('@bob'),
		c: peer('@bob'),
		d: peer('@me'),
		e: peer(PENDING, false),
		f: peer('Unverified peer', false),
		g: peer('Unverified peer', false)
	};
	expect(peopleHere(peers, '@me').map((p) => [p.key, p.name])).toEqual([
		['@bob', '@bob'],
		['@zed', '@zed'],
		['peer:f', 'Unverified peer'],
		['peer:g', 'Unverified peer']
	]);
});

test('voice: muted only if all tabs are, speaking if any is', () => {
	const v = (name: string, muted: boolean, speaking = false) => ({ name, muted, speaking });
	expect(voiceByName([v('@a', true), v('@a', false, true), v('@b', true)])).toEqual([
		v('@a', false, true),
		v('@b', true)
	]);
});
