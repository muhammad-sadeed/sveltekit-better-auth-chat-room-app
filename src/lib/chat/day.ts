/** Local calendar day as a number, so days compare and subtract across DST and month ends. */
const dayOf = (ts: number) => {
	const d = new Date(ts);
	return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
};

/**
 * Separator to show above a message: "Yesterday", "Monday", "Dec 12". Null while the day hasn't
 * changed since the previous message, and above the first message when it's from today.
 */
export function dayLabel(ts: number, prev: number | undefined, now = Date.now()): string | null {
	const day = dayOf(ts);
	const ago = dayOf(now) - day;
	if (prev === undefined ? ago === 0 : dayOf(prev) === day) return null;
	if (ago === 0) return 'Today';
	if (ago === 1) return 'Yesterday';
	const sameYear = new Date(ts).getFullYear() === new Date(now).getFullYear();
	return new Intl.DateTimeFormat(
		undefined,
		ago > 1 && ago < 7
			? { weekday: 'long' }
			: { month: 'short', day: 'numeric', year: sameYear ? undefined : 'numeric' }
	).format(ts);
}
