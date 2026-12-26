import { expect, test } from 'bun:test';
import { createDecipheriv, createECDH, randomBytes } from 'node:crypto';
import {
	iphone,
	isPushEndpoint,
	ntfyFor,
	ntfyTopic,
	phone,
	pushFor,
	sealPush,
	vapidKeys
} from './push-pure.ts';

test('VAPID keys: stable per secret, a matching P-256 pair', () => {
	const a = vapidKeys('secret-a');
	// Pinned: a different key makes every browser subscribe again.
	expect(a.publicKey).toBe(
		'BBaaNCFff0iGMlt77TPnd_4QykZk_gP_K1LnP_he5gra-PueyjjauvJ6HsME7QWF1fdaoE68i2IczMS_OxHO-BE'
	);
	expect(vapidKeys('secret-b').publicKey).not.toBe(a.publicKey);
	const ecdh = createECDH('prime256v1');
	ecdh.setPrivateKey(a.privateKey, 'base64url');
	expect(ecdh.getPublicKey('base64url')).toBe(a.publicKey);
	expect(Buffer.from(a.publicKey, 'base64url').length).toBe(65);
	expect(Buffer.from(a.privateKey, 'base64url').length).toBe(32);
});

test('push endpoints: only the browsers’ push services', () => {
	for (const ok of [
		'https://fcm.googleapis.com/fcm/send/abc:def',
		'https://fcm.googleapis.com/wp/abc',
		'https://updates.push.services.mozilla.com/wpush/v2/abc',
		'https://web.push.apple.com/QAbc',
		'https://wns2-by3p.notify.windows.com/w/?token=abc'
	])
		expect(isPushEndpoint(ok)).toBe(true);
	for (const bad of [
		'http://fcm.googleapis.com/x',
		'https://fcm.googleapis.com.evil.com/x',
		'https://evil.com/fcm.googleapis.com',
		'https://evilfcm.googleapis.com/x',
		'https://storage.googleapis.com/x',
		'https://fcm.googleapis.com@evil.com/x',
		'https://user:pw@fcm.googleapis.com/x',
		'https://evil.com#@fcm.googleapis.com/x',
		'https://evil.com\\@fcm.googleapis.com/x',
		'https://fcm.googleapis.com:8443/x',
		'https://evilpush.apple.com/x',
		'https://push.apple.com.evil.com/x',
		'https://evil.com/.push.apple.com',
		'https://127.0.0.1/x',
		'https://localhost/x',
		'https://[::1]/x',
		'file:///etc/passwd',
		'//fcm.googleapis.com/x',
		''
	])
		expect(isPushEndpoint(bad)).toBe(false);
});

test('messages: preview cut, tags per conversation, paths on this site', () => {
	const who = { name: 'Sara', username: 'sara' };
	const long = pushFor('dm', who, 'a\n'.repeat(100) + '😀'.repeat(100)).message;
	expect([...long.body!].length).toBe(120);
	expect(long.body!.isWellFormed()).toBe(true);
	expect(long).toMatchObject({ title: 'Sara', tag: 'dm:sara', url: '/dm/sara' });
	// A ring is replaced by its outcome, and never outlives the 45 s ring.
	const tags = (['call', 'missed', 'callover'] as const).map((k) => pushFor(k, who).message.tag);
	expect(new Set(tags)).toEqual(new Set(['call:sara']));
	expect(pushFor('call', who)).toMatchObject({ ttl: 45, urgency: 'high' });
	// Display names can say anything: a stranger's request goes by the unique username.
	expect(pushFor('request', who).message).toMatchObject({ url: '/friends', tag: 'req:sara' });
	expect(pushFor('request', { ...who, name: 'Your bank' }).message.title).toBe(
		'@sara sent you a friend request'
	);
	expect(pushFor('dm', who)).toMatchObject({ ttl: 86400, message: { renotify: true } });
	expect(pushFor('dmgone', who)).toMatchObject({
		ttl: 86400,
		message: { tag: 'dm:sara', renotify: false, silent: true }
	});
});

test('the longest message still fits a push payload (about 4 KB)', () => {
	const who = { name: '😀'.repeat(20), username: 'a'.repeat(20) };
	const { message } = pushFor('dm', who, '😀'.repeat(4000));
	expect(Buffer.byteLength(JSON.stringify(message))).toBeLessThan(3000);
});

/** What the app does with `data.c`. */
function open(key: string, sealed: string) {
	const all = Buffer.from(sealed, 'base64');
	const d = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64url'), all.subarray(0, 12));
	d.setAuthTag(all.subarray(-16));
	return Buffer.concat([d.update(all.subarray(12, -16)), d.final()]).toString();
}

test('phone notifications: only the key opens them, a new IV each time, fits FCM', () => {
	const key = randomBytes(32).toString('base64url');
	const who = { name: '😀'.repeat(20), username: 'a'.repeat(20) };
	const { message } = pushFor('dm', who, '😀'.repeat(4000));
	const json = JSON.stringify({ ...message, at: Date.now(), kind: 'dm' });
	const a = sealPush(key, json);
	expect(open(key, a)).toBe(json);
	expect(a).not.toBe(sealPush(key, json));
	expect(() => open(randomBytes(32).toString('base64url'), a)).toThrow();
	expect(a.length + 'c'.length).toBeLessThan(4096); // FCM's limit on data
});

test('phone registration: an FCM token and a 32-byte key', () => {
	const key = randomBytes(32).toString('base64url');
	const token = 'dQw4w9_-:APA91b.x%3A';
	expect(phone.safeParse({ token, key }).success).toBe(true);
	for (const bad of [
		{ token: '', key },
		{ token: 'https://fcm.googleapis.com/x', key },
		{ token: 'a b', key },
		{ token: 'a'.repeat(1025), key },
		{ token, key: key.slice(1) },
		{ token, key: key + '=' },
		{ token: { $ne: null }, key }
	])
		expect(phone.safeParse(bad).success).toBe(false);
});

test('iPhone addresses: hex tokens, a VoIP one or none', () => {
	const token = 'ab'.repeat(32);
	const key = 'k'.repeat(43);
	const ok = (v: object) => iphone.safeParse({ token, key, ios: v }).success;
	expect(ok({ voip: null, sandbox: false })).toBe(true);
	expect(ok({ voip: 'CD'.repeat(32), sandbox: true })).toBe(true);
	for (const bad of [
		{},
		{ voip: null },
		{ voip: '', sandbox: true },
		{ voip: 'zz'.repeat(32), sandbox: true },
		{ voip: token + '/..', sandbox: true }
	])
		expect(ok(bad)).toBe(false);
	for (const t of ['../3/device', 'abc', 'a'.repeat(201)])
		expect(iphone.safeParse({ token: t, key, ios: { voip: null, sandbox: true } }).success).toBe(
			false
		);
});

test('ntfy: an address per account that it accepts, and nothing about who or what', () => {
	const topic = ntfyTopic('secret', 'user1');
	expect(topic).toMatch(/^burble-[-_A-Za-z0-9]{32}$/);
	expect(ntfyTopic('secret', 'user1')).toBe(topic);
	expect(ntfyTopic('secret', 'user2')).not.toBe(topic);
	expect(ntfyTopic('other', 'user1')).not.toBe(topic);
	for (const kind of ['dm', 'call', 'missed', 'request', 'accepted', 'test'] as const)
		expect(ntfyFor(kind)?.click).toMatch(/^burble:\/\/\/(friends)?$/);
	expect(ntfyFor('dmgone')).toBeNull();
	expect(ntfyFor('callover')).toBeNull();
});
