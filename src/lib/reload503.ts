import { call } from '#lib/chat/call.svelte.ts';

/**
 * A 503 in an open page is usually maintenance (a poll hit it) or a blip: reload so the server answers
 * with the real page. At most once per 30 s, and never without storage, so a lasting 503 can't loop.
 * Never during a call (the reload would end it) or while `busy`. Run it in an effect: it reruns when
 * the call ends.
 */
export function reloadOn503(status: number | undefined, busy = false) {
	if (status !== 503 || call.friend || busy) return;
	try {
		if (Date.now() - Number(sessionStorage.getItem('reload503')) < 30_000) return;
		sessionStorage.setItem('reload503', String(Date.now()));
	} catch {
		return;
	}
	location.reload();
}
