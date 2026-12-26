import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { selfId } from 'trystero';
import { parseRoomCode } from '#src/room-code.ts';
import { ApiError, call } from './api.ts';
import { startRoomVoice } from './call.ts';
import { peek, useQuery } from './query.ts';
import { Room } from './room.ts';
import { onLeave } from './session.tsx';

type Entry = { users: number; room: Promise<Room> };
/** One live room per code, however many screens show it. */
const entries = new Map<string, Entry>();

function join(code: string) {
	let entry = entries.get(code);
	if (!entry) {
		const room = call('openRoom', { code, peerId: selfId }).then(
			(data) =>
				new Room(data, {
					blocked: data.blocked,
					ticket: () => call('roomTicket', { code: data.code, peerId: selfId }),
					checkIn: () => call('roomCheckIn', { code: data.code }),
					keepAlive: (voice) =>
						startRoomVoice({ title: `Room ${data.code}`, url: `/room/${data.code}`, ...voice })
				})
		);
		entry = { users: 0, room };
		entries.set(code, entry);
	}
	const mine = entry;
	mine.users++;
	const release = () => {
		if (--mine.users) return;
		if (entries.get(code) === mine) entries.delete(code);
		void mine.room.then(
			(room) => room.close(),
			() => {}
		);
	};
	return { room: mine.room, release };
}

// Signing out: gone from the room before the token goes.
onLeave(() =>
	Promise.all([...entries.values()].map((e) => e.room.then((r) => void r.close()).catch(() => {})))
);

/** The room behind a code or an invite link, for as long as the screen exists. */
export function useRoom(input: string): {
	room: Room | null;
	error: ApiError | null;
	retry: () => void;
} {
	const code = parseRoomCode(input) ?? input;
	const [turn, again] = useReducer((n: number) => n + 1, 0);
	const [state, setState] = useState<{ room: Room | null; error: ApiError | null }>({
		room: null,
		error: null
	});
	useEffect(() => {
		let on = true;
		const { room, release } = join(code);
		room.then(
			(room) => on && setState({ room, error: null }),
			(e) =>
				on &&
				setState({
					room: null,
					error: e instanceof ApiError ? e : new ApiError(0, "Couldn't join this room")
				})
		);
		return () => {
			on = false;
			release();
			setState({ room: null, error: null });
		};
	}, [code, turn]);

	const { room, error } = state;
	const focused = useIsFocused();
	useEffect(() => room?.setWatched(focused), [room, focused]);

	// I may have blocked someone on another device. What was known before is older than the room's own list.
	const old = useRef(peek('blockedPeople'));
	const { data: blocked, error: failed } = useQuery('blockedPeople', undefined, {
		every: 60_000,
		on: !!room
	});
	useEffect(() => {
		if (blocked && blocked !== old.current) room?.setBlocked(blocked);
	}, [room, blocked]);
	useEffect(() => {
		if (failed?.status === 0) room?.checkNetwork();
	}, [room, failed]);

	const retry = useCallback(() => (room ? room.retry() : again()), [room]);
	return { room, error, retry };
}
