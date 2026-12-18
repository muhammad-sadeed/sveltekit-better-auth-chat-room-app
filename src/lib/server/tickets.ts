import { createHmac, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import type { Ticket, TicketPayload } from '#lib/chat/protocol.ts';

// PKCS#8 DER header for a raw 32-byte Ed25519 seed.
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

/**
 * Ed25519 signer for peer identity tickets. The key is derived from the app secret,
 * so no extra env var is needed and every server instance agrees on it.
 */
export function makeTicketSigner(secret: string) {
	const seed = createHmac('sha256', secret).update('p2p-chat/ticket-ed25519/v1').digest();
	const privateKey = createPrivateKey({
		key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
		format: 'der',
		type: 'pkcs8'
	});
	const publicKey = createPublicKey(privateKey).export({ format: 'jwk' }) as JsonWebKey;

	return {
		publicKey,
		sign(p: TicketPayload): Ticket {
			const payload = JSON.stringify(p);
			return { payload, sig: sign(null, Buffer.from(payload), privateKey).toString('base64') };
		}
	};
}
