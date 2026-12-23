/** Accepts old 6-char and new 10-char codes. */
export const ROOM_CODE = /^[A-Z2-9]{6,10}$/;

/**
 * The room code in what someone typed or pasted: a code (any case, with or without the space) or an
 * invite link. Only the code is taken from a link, so its origin doesn't matter. Null if neither.
 */
export function parseRoomCode(input: string): string | null {
	const link = /\/room\/([^/?#\s]*)/i.exec(input);
	const code = (link ? link[1] : input.replace(/\s/g, '')).toUpperCase();
	return ROOM_CODE.test(code) ? code : null;
}
