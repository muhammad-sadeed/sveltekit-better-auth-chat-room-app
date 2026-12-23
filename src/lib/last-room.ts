import { ROOM_CODE } from './room-code.ts';

/**
 * The last room each account had open on this browser, so home can offer a way back after leaving
 * by accident. Storage can be unavailable (blocked, full): then there's simply nothing to offer.
 */
const PREFIX = 'burble:last-room:';

/** Rooms are deleted 25–31 minutes after the last person leaves. */
export const REJOIN_MS = 25 * 60 * 1000;

export function parseLastRoom(raw: string | null, now = Date.now()): string | null {
	try {
		const { code, seen } = JSON.parse(raw ?? '');
		return ROOM_CODE.test(code) && now - seen < REJOIN_MS ? code : null;
	} catch {
		return null;
	}
}

export function saveLastRoom(userId: string, code: string) {
	try {
		localStorage.setItem(PREFIX + userId, JSON.stringify({ code, seen: Date.now() }));
	} catch {
		// nothing to offer later
	}
}

export function readLastRoom(userId: string) {
	try {
		return parseLastRoom(localStorage.getItem(PREFIX + userId));
	} catch {
		return null;
	}
}

/** Drops this room for whichever account remembered it (it's gone, or was dismissed). */
export function forgetRoom(code: string) {
	try {
		for (const key of Object.keys(localStorage))
			if (key.startsWith(PREFIX) && localStorage.getItem(key)?.includes(`"${code}"`))
				localStorage.removeItem(key);
	} catch {
		// storage blocked: nothing was saved
	}
}
