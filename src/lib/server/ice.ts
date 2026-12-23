import { createHmac, randomBytes } from 'node:crypto';
import { BETTER_AUTH_SECRET, TURN_URL, TURN_SECRET } from '$app/env/private';

/** P2P key for a room/call code: only someone the server hands it to can join. */
export const roomKeyOf = (code: string) =>
	createHmac('sha256', BETTER_AUTH_SECRET).update(code).digest('hex');

/** STUN, plus 24h TURN credentials when TURN is configured. */
export function iceServersFor(): RTCIceServer[] {
	const iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
	if (TURN_URL && TURN_SECRET) {
		// coturn's "username" is an expiry timestamp plus any label (random: whoever runs
		// the TURN server must not learn which account it is); the password is an HMAC of it
		const username = `${Math.floor(Date.now() / 1000) + 24 * 3600}:${randomBytes(8).toString('hex')}`;
		const credential = createHmac('sha1', TURN_SECRET).update(username).digest('base64');
		iceServers.push({ urls: TURN_URL.split(','), username, credential });
	}
	return iceServers;
}
