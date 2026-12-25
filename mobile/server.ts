import { Platform } from 'react-native';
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
	/** People I blocked. shortcut: this test app doesn't hide them. */
	blocked: { id: string; username: string }[];
};

/** The app API (src/lib/server/app-api.ts). */
async function call<T>(name: string, arg: unknown, token?: string): Promise<T> {
	const res = await fetch(`${SERVER}/api/app/${name}`, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'user-agent': `Burble/0.0.1 (${Platform.OS === 'ios' ? 'iPhone; iOS' : 'Android'} ${Platform.Version})`,
			...(token && { authorization: `Bearer ${token}` })
		},
		body: JSON.stringify(arg)
	});
	const { data, error } = (await res.json()) as { data?: T; error?: { message: string } };
	if (!res.ok) throw new Error(`${name}: ${error?.message ?? res.status}`);
	return data as T;
}

export async function signIn(email: string, password: string) {
	const res = await call<{ token?: string }>('signIn', { email, password });
	if (!res.token) throw new Error('Verify your email on the website first');
	return res.token;
}

export const openRoom = (token: string, code: string, peerId: string) =>
	call<RoomData>('openRoom', { code, peerId }, token);
