import { expect, test } from 'bun:test';
import { REJOIN_MS, parseLastRoom } from './last-room.ts';

test('a room is offered for 25 minutes after it was last seen', () => {
	const raw = JSON.stringify({ code: 'PFA9479MJ6', seen: 1000 });
	expect(parseLastRoom(raw, 1000 + REJOIN_MS - 1)).toBe('PFA9479MJ6');
	expect(parseLastRoom(raw, 1000 + REJOIN_MS)).toBeNull();
});

test('junk in storage is ignored', () => {
	for (const raw of [null, '', 'x', 'null', '{}', '{"code":"../x","seen":1}', '{"code":"ABC234"}'])
		expect(parseLastRoom(raw, 1)).toBeNull();
});
