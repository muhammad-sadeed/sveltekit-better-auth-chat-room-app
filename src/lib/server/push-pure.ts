import { createCipheriv, createECDH, createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { preview } from '#lib/notify-pure.ts';

// Dependency-free parts of push.ts (unit testable without the SvelteKit env).

/**
 * VAPID key pair (P-256, base64url) derived from the app secret, so no extra env var is needed and
 * every server instance agrees on it. Rotating the secret makes browsers re-subscribe on next load.
 */
export function vapidKeys(secret: string) {
	const ecdh = createECDH('prime256v1');
	for (let i = 0; ; i++) {
		const key = createHmac('sha256', secret).update(`burble/vapid-p256/v1:${i}`).digest();
		try {
			ecdh.setPrivateKey(key);
		} catch {
			continue; // not a valid scalar (about 1 in 2^32)
		}
		return {
			publicKey: ecdh.getPublicKey('base64url'),
			privateKey: key.toString('base64url')
		};
	}
}

const HOSTS =
	/^(fcm\.googleapis\.com|[a-z0-9.-]+\.(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))$/;

/** Clients choose the endpoint we POST to: only the browsers' own push services (no SSRF). */
export function isPushEndpoint(s: string) {
	if (!URL.canParse(s)) return false;
	const u = new URL(s);
	return u.protocol === 'https:' && !u.port && !u.username && !u.password && HOSTS.test(u.hostname);
}

/** What the Android app registers: FCM's registration token, and 32 random bytes it made (base64url). */
export const phone = z.object({
	token: z
		.string()
		.max(1024)
		.regex(/^[A-Za-z0-9_:%.-]+$/),
	key: z.string().regex(/^[\w-]{43}$/)
});

const hex = z.string().regex(/^[0-9a-fA-F]{64,200}$/);

/** The iPhone app: APNs device token and VoIP token (hex), and which of Apple's two hosts takes them. */
export const iphone = phone.extend({
	token: hex,
	ios: z.object({ voip: hex.nullable(), sandbox: z.boolean() })
});

/** A notification only the phone can read (Google or Apple carries it): base64 of iv(12), AES-256-GCM, tag(16). */
export function sealPush(key: string, payload: string) {
	const iv = randomBytes(12); // never twice with the same key
	const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64url'), iv);
	const body = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
	return Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64');
}

/** Someone's address at ntfy.sh: whoever knows it can read and send there, so it can't be guessed. */
export const ntfyTopic = (secret: string, userId: string) =>
	`burble-${createHmac('sha256', secret).update(`burble/ntfy/v1:${userId}`).digest('base64url').slice(0, 32)}`;

/**
 * What ntfy.sh is told: never who or what, since it can read it. The links open the app
 * (mobile/lib/link.ts). null: nothing to tell.
 */
export function ntfyFor(kind: PushKind | 'test') {
	const friends = 'burble:///friends';
	switch (kind) {
		case 'dm':
			return {
				title: 'New message',
				message: 'Open Burble to read it',
				priority: 4,
				click: friends
			};
		case 'call':
			return {
				title: 'Incoming call',
				message: 'Open Burble to answer',
				priority: 5,
				click: 'burble:///'
			};
		case 'missed':
			return {
				title: 'Missed call',
				message: 'Open Burble to call back',
				priority: 3,
				click: friends
			};
		case 'request':
			return {
				title: 'New friend request',
				message: 'Open Burble to see it',
				priority: 3,
				click: friends
			};
		case 'accepted':
			return {
				title: 'Friend request accepted',
				message: 'Open Burble to say hi',
				priority: 3,
				click: friends
			};
		case 'test':
			return { title: 'It works', message: 'Tap to open Burble', priority: 4, click: 'burble:///' };
		default:
			return null; // corrections to a notification: these name nobody, so there's nothing to correct
	}
}

export type PushKind = 'dm' | 'dmgone' | 'call' | 'missed' | 'callover' | 'request' | 'accepted';

/** What the service worker gets (src/service-worker.ts). `tag`: a newer one replaces the shown one. */
export type PushMessage = {
	title: string;
	body?: string;
	tag: string;
	url: string;
	/** Sound/vibrate again when it replaces one with the same tag. */
	renotify?: boolean;
	silent?: boolean;
	/** A ring. Stays on screen until answered or dismissed (where supported). */
	sticky?: boolean;
	/** The ring was answered or declined on another device: take it down. */
	close?: boolean;
	/** When it happened (ms), set by push.ts. The end of a ring counts as 1 ms after its start. */
	at?: number;
};

const DAY = 24 * 3600;

/** Message, TTL (seconds a push service keeps it for an offline device) and urgency for one event. */
export function pushFor(
	kind: PushKind,
	who: { name: string; username: string },
	text = ''
): { message: PushMessage; ttl: number; urgency: 'normal' | 'high' } {
	const { name, username } = who;
	const dm = `/dm/${username}`;
	const call = { tag: `call:${username}`, url: dm };
	switch (kind) {
		case 'dm':
		case 'dmgone': // the last one was deleted: corrects what's on screen, without a sound
			return {
				message: {
					title: name,
					body: preview(text, 120),
					tag: `dm:${username}`,
					url: dm,
					renotify: kind === 'dm',
					silent: kind === 'dmgone'
				},
				ttl: DAY,
				urgency: 'high'
			};
		case 'call':
			return {
				message: {
					title: `${name} is calling`,
					body: 'Open Burble to answer',
					...call,
					renotify: true,
					sticky: true
				},
				ttl: 45,
				urgency: 'high'
			};
		case 'missed':
			return {
				message: { title: `Missed call from ${name}`, ...call },
				ttl: 3 * DAY,
				urgency: 'normal'
			};
		case 'callover':
			return { message: { title: 'Call ended', ...call, close: true }, ttl: 45, urgency: 'high' };
		case 'request':
			return {
				message: {
					title: `@${username} sent you a friend request`, // a stranger: display names can say anything
					tag: `req:${username}`,
					url: '/friends'
				},
				ttl: 3 * DAY,
				urgency: 'normal'
			};
		case 'accepted':
			return {
				message: {
					title: `${name} accepted your friend request`,
					tag: `acc:${username}`,
					url: dm
				},
				ttl: 3 * DAY,
				urgency: 'normal'
			};
	}
}
