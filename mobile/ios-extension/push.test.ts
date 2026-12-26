import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pushFor, sealPush } from '../../src/lib/server/push-pure.ts';

// The server's own sealPush → the iPhone's Swift. Needs a Mac with Apple's command line tools:
// `bun test mobile/ios-extension` from the repo root.

const MAIN = `
import Foundation
let a = CommandLine.arguments
guard let m = openPush(a[1], key: a[2]) else { print("null"); exit(0) }
let shown: [[AnyHashable: Any]] = [["tag": "dm:sara", "at": 2000.0], ["tag": "dm:omar", "at": 9000.0], [:]]
let out: [String: Any] = [
	"title": m.title, "body": m.text, "tag": m.tag, "url": m.url, "at": m.at ?? 0,
	"kind": m.kind ?? "", "silent": m.isQuiet, "outdated": isOutdated(m, shown: shown)
]
print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
`;

test.if(process.platform === 'darwin')(
	'Swift opens what sealPush made',
	() => {
		const dir = mkdtempSync(join(tmpdir(), 'burble-push-'));
		try {
			writeFileSync(join(dir, 'main.swift'), MAIN);
			const push = join(import.meta.dir, '../modules/burble-native/ios/Push.swift');
			const bin = join(dir, 'push');
			execFileSync('swiftc', ['-o', bin, join(dir, 'main.swift'), push]);
			const open = (sealed: string, key: string) =>
				JSON.parse(execFileSync(bin, [sealed, key], { encoding: 'utf8' }));
			// Keys whose base64url has - and _ in it, like most.
			const keys = Array.from({ length: 4 }, () =>
				Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
			).concat('-_'.repeat(21) + '8');
			const sara = { name: 'Sara 🎈', username: 'sara' };

			for (const key of keys) {
				const { message } = pushFor('dm', sara, 'héllo "you" 👋');
				const sealed = sealPush(key, JSON.stringify({ ...message, at: 1000, kind: 'dm' }));
				expect(open(sealed, key)).toEqual({
					title: 'Sara 🎈',
					body: 'héllo "you" 👋',
					tag: 'dm:sara',
					url: '/dm/sara',
					at: 1000,
					kind: 'dm',
					silent: false,
					outdated: true
				});
			}
			const [key, other] = keys;
			const seal = (kind: 'dmgone' | 'call' | 'missed' | 'callover', at: number) =>
				sealPush(key, JSON.stringify({ ...pushFor(kind, sara, 'x').message, at, kind }));
			expect(open(seal('dmgone', 2000), key)).toMatchObject({ silent: true, outdated: false });
			expect(open(seal('call', 1), key)).toMatchObject({
				title: 'Sara 🎈 is calling', // Calls.swift takes the name out of this
				tag: 'call:sara', // and the username out of this
				outdated: false
			});
			expect(open(seal('missed', 1), key)).toMatchObject({ body: '', silent: false });
			expect(open(seal('callover', 1), key)).toMatchObject({
				title: 'Call ended',
				body: '@sara',
				tag: 'call:sara', // replaces the ring
				silent: true
			});

			const sealed = seal('call', 1);
			const changed = Buffer.from(sealed, 'base64');
			changed[20] ^= 1;
			for (const [bad, k] of [
				[sealed, other],
				[changed.toString('base64'), key],
				['', key],
				['not base64!', key],
				[sealed.slice(0, 20), key],
				[sealed, 'short'],
				[sealPush(key, '{"title":1}'), key]
			])
				expect(open(bad, k)).toBeNull();
		} finally {
			rmSync(dir, { recursive: true });
		}
	},
	60_000
);
