import type { Ticket } from '../src/lib/chat/protocol.ts';

/** On the emulator, `adb reverse` points this at the Mac. */
export const SERVER = process.env.EXPO_PUBLIC_SERVER ?? 'http://localhost:5210';

export type RoomData = {
	code: string;
	roomKey: string;
	iceServers: RTCIceServer[];
	ticketKey: JsonWebKey;
	me: { id: string; name: string };
	ticket: Ticket;
};

async function call<T>(path: string, body: object, token?: string): Promise<T> {
	const res = await fetch(`${SERVER}/api/native/${path}`, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			...(token && { authorization: `Bearer ${token}` })
		},
		body: JSON.stringify(body)
	});
	if (!res.ok) throw new Error(`${path}: ${res.status} ${(await res.text()).slice(0, 200)}`);
	return (await res.json()) as T;
}

export const signIn = (email: string, password: string) =>
	call<{ token: string }>('sign-in', { email, password });

export const openRoom = (token: string, code: string, peerId: string) =>
	call<RoomData>('room', { code, peerId }, token);
