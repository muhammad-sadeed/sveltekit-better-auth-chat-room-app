/** Pure helpers for showing message text. The text is untrusted (peers, friends). */
import { splitMentions, type Segment } from './protocol.ts';

/** `link` segments are used as both the href and the visible text, so nothing is hidden. */
export type MessageSegment = Segment & { link?: boolean };

/** Per message; any beyond stay plain text. */
const MAX_LINKS = 20;
const MAX_MENTIONS = 20;
// One character class, no nesting: linear. Stops at spaces, quotes, angle brackets and invisible
// (control / bidi) characters.
const URL_RE = /(?<![\p{L}\p{N}])https?:\/\/[^\s<>"`\p{Cc}\p{Cf}]+/giu;
const TRAILING = ".,:;!?'*_~…。、，！？“”‘’«»";
const PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** Cuts punctuation that ends a sentence, and closing brackets the URL didn't open. */
function trimUrl(url: string) {
	const count: Record<string, number> = {};
	for (const c of url) count[c] = (count[c] ?? 0) + 1;
	let end = url.length;
	for (; end; end--) {
		const c = url[end - 1];
		const open = PAIRS[c];
		if (open ? count[c] > (count[open] ?? 0) : TRAILING.includes(c)) count[c]--;
		else break;
	}
	return url.slice(0, end);
}

function isSafeUrl(url: string) {
	try {
		const u = new URL(url);
		// "https://google.com@evil.com" reads like the first site and goes to the second.
		return !u.username && !u.password;
	} catch {
		return false;
	}
}

export function splitLinks(text: string): MessageSegment[] {
	const out: MessageSegment[] = [];
	let end = 0;
	let count = 0;
	for (const m of text.matchAll(URL_RE)) {
		const url = trimUrl(m[0]);
		if (!isSafeUrl(url)) continue;
		if (++count > MAX_LINKS) break;
		if (m.index > end) out.push({ text: text.slice(end, m.index) });
		out.push({ text: url, link: true });
		end = m.index + url.length;
	}
	if (end < text.length) out.push({ text: text.slice(end) });
	return out;
}

/** A message as shown: long runs of blank lines cut to two, then links and (in rooms) @mentions. */
export function splitMessage(text: string, withMentions = false): MessageSegment[] {
	const segments = splitLinks(text.replace(/(\r?\n[^\S\n]*){4,}/g, '\n\n\n'));
	if (!withMentions) return segments;
	let count = 0;
	return segments.flatMap((s) =>
		s.link
			? [s]
			: splitMentions(s.text).map((p) =>
					p.mention && ++count > MAX_MENTIONS ? { text: p.text } : p
				)
	);
}
