import { expect, test } from 'bun:test';
import { createECDH } from 'node:crypto';
import { isPushEndpoint, pushFor, vapidKeys } from './push-pure.ts';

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
