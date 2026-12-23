/** A peer whose hello hasn't arrived yet. */
export const PENDING = '…';

/** One entry per name (usernames are unique): muted only if every one of their tabs is. */
export function voiceByName<T extends { name: string; muted: boolean; speaking: boolean }>(
	list: T[]
) {
	const by = new Map<string, { name: string; muted: boolean; speaking: boolean }>();
	for (const { name, muted, speaking } of list) {
		const v = by.get(name);
		by.set(name, {
			name,
			muted: muted && (v?.muted ?? true),
			speaking: speaking || !!v?.speaking
		});
	}
	return [...by.values()];
}

/**
 * The other people in a room: verified peers once per username (not my own other tabs), then
 * unverified ones, which can't be told apart. Peers still connecting aren't people yet.
 */
export function peopleHere(
	peers: Record<string, { name: string; verified: boolean }>,
	me: string
): { key: string; name: string; verified: boolean }[] {
	const names = new Set<string>();
	const unverified: { key: string; name: string; verified: boolean }[] = [];
	for (const [id, p] of Object.entries(peers)) {
		if (p.verified) names.add(p.name);
		else if (p.name !== PENDING)
			unverified.push({ key: 'peer:' + id, name: p.name, verified: false });
	}
	names.delete(me);
	return [...[...names].sort().map((name) => ({ key: name, name, verified: true })), ...unverified];
}
