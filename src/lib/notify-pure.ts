export type FriendEntry = {
	username: string;
	name: string;
	last: { text: string; mine: boolean; ts: number; deleted?: true } | null;
};
export type FriendsSnapshot = {
	friends: FriendEntry[];
	incoming: FriendEntry[];
	outgoing: FriendEntry[];
};

export type Notice =
	| { kind: 'request'; username: string; name: string }
	| { kind: 'accepted'; username: string; name: string }
	| { kind: 'dm'; username: string; name: string; text: string };

const PREVIEW = 80;

/** Plain-text preview: control chars out (they're rendered as text, never HTML), cut at `max`. */
export function preview(text: string, max = PREVIEW) {
	// eslint-disable-next-line no-control-regex
	const t = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
	// Cut by code point: half an emoji would show as "�".
	return t.length > max ? [...t].slice(0, max - 1).join('') + '…' : t;
}

/**
 * What's new between two friends() results: requests that appeared, my requests that became
 * friendships, and friends' messages newer than the old newest (not while their DM is open in a
 * visible tab). People who disappeared (unfriended, declined) are never reported.
 */
export function diffFriends(
	old: FriendsSnapshot,
	cur: FriendsSnapshot,
	ctx: { visible: boolean; openDm: string | null }
): Notice[] {
	const out: Notice[] = [];
	const had = (list: FriendEntry[], u: string) => list.some((p) => p.username === u);
	for (const p of cur.incoming)
		if (!had(old.incoming, p.username) && !had(old.friends, p.username))
			out.push({ kind: 'request', username: p.username, name: p.name });
	for (const p of cur.friends) {
		const before = old.friends.find((o) => o.username === p.username);
		if (!before) {
			if (had(old.outgoing, p.username))
				out.push({ kind: 'accepted', username: p.username, name: p.name });
			continue; // a brand new friendship has no "new message" to announce
		}
		if (!ctx.visible || ctx.openDm === p.username) continue;
		if (p.last && !p.last.mine && !p.last.deleted && p.last.ts > (before.last?.ts ?? 0))
			out.push({ kind: 'dm', username: p.username, name: p.name, text: preview(p.last.text) });
	}
	return out;
}

/**
 * For the open thread: the friend's newest message time, and whether it's newer than at the last
 * look at this same friend (never on the first look, or after switching friends).
 */
export function friendArrival(
	prev: { username: string; ts: number } | null,
	username: string,
	messages: { mine: boolean; ts: number }[]
) {
	const before = prev?.username === username ? prev.ts : null;
	const ts = messages.reduce((max, m) => (m.mine ? max : Math.max(max, m.ts)), before ?? 0);
	return { seen: { username, ts }, fresh: before !== null && ts > before };
}
