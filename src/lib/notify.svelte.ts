import { toast } from '@yusufceng1z/ding-svelte';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { page } from '$app/state';
import { friends } from '#lib/social.remote.ts';
import { call } from '#lib/chat/call.svelte.ts';
import { inbox } from '#lib/chat/inbox.svelte.ts';
import { diffFriends, type FriendsSnapshot } from '#lib/notify-pure.ts';
import { play } from '#lib/sounds.ts';

const NOTIFY_MS = 8000;
const POLL_MS = 30_000;
/** Pages that already poll friends() (home, /friends; DM page through the desktop sidebar). */
const SELF_POLLING = ['/', '/friends'];
const POKE_OWNED = ['/', '/friends', '/dm/[username]'];
const SIDEBAR = '(min-width: 768px)';

const polled = () => {
	const id = page.route.id ?? '';
	return SELF_POLLING.includes(id) || (id === '/dm/[username]' && matchMedia(SIDEBAR).matches);
};

/**
 * Root layout: toasts for what happens while I'm elsewhere in the app (friend requests, accepted
 * requests, new DMs, missed calls). It diffs successive friends() results, never the first one, so
 * a page load stays quiet. Pages that poll friends() feed the same cached query; on other pages
 * this polls it every 30 s (visible only) and on `dm`/`friend` pokes.
 *
 * Incoming friend requests arrive by polling only: a non-friend never gets my inbox topic, so
 * nobody can poke me before we're friends. Being unfriended is never announced.
 * Returns the cleanup.
 */
export function watchNotifications(skip: () => boolean) {
	const q = friends();
	let prev: FriendsSnapshot | null = null;
	/**
	 * A baseline is only taken from a fetch started after the watcher became active, never from a
	 * result cached earlier (another account's, or from before I left a quiet page): otherwise the
	 * first diff would toast everything pending.
	 */
	let ready = false;
	let wasSkipped = true;

	const refresh = () => {
		if (skip() || document.visibilityState !== 'visible') return;
		q.refresh()
			.then(() => {
				if (ready || skip()) return;
				prev = q.current ?? null;
				ready = prev !== null;
			})
			.catch(() => {});
	};

	const stopEffect = $effect.root(() => {
		$effect(() => {
			const off = skip();
			const cur = q.current;
			if (off) {
				prev = null;
				ready = false;
				wasSkipped = true;
				return;
			}
			if (wasSkipped) {
				wasSkipped = false;
				refresh();
			}
			if (!cur || !ready) return;
			const old = prev;
			prev = cur;
			if (!old) return;
			const route = page.route.id;
			const here = route === '/dm/[username]' ? page.params.username : null;
			for (const n of diffFriends(old, cur, {
				visible: document.visibilityState === 'visible',
				openDm: here ?? null
			})) {
				if (n.kind !== 'accepted') play('message');
				if (n.kind === 'request')
					toast.info(`${n.name} sent you a friend request`, {
						id: `req:${n.username}`,
						duration: NOTIFY_MS,
						action: { label: 'View', onClick: () => void goto(resolve('/friends')) }
					});
				else if (n.kind === 'accepted')
					toast.success(`${n.name} accepted your friend request`, {
						id: `acc:${n.username}`,
						duration: NOTIFY_MS,
						action: {
							label: 'Message',
							onClick: () => void goto(resolve('/dm/[username]', { username: n.username }))
						}
					});
				else
					toast.info(n.name, {
						id: `dm:${n.username}`, // a burst updates one toast instead of stacking
						description: n.text,
						duration: NOTIFY_MS,
						action: {
							label: 'Reply',
							onClick: () => void goto(resolve('/dm/[username]', { username: n.username }))
						}
					});
			}
		});
	});

	call.onMissed = (from) => {
		if (skip()) return;
		toast.warning(`Missed call from ${from.name}`, {
			id: `missed:${from.username}`,
			duration: NOTIFY_MS,
			action: {
				label: 'Call back',
				onClick: () => void goto(resolve('/dm/[username]', { username: from.username }))
			}
		});
	};

	// The call module's poke handler already refreshes friends() on home, /friends and DM pages.
	const offDm = inbox.on('dm', () => POKE_OWNED.includes(page.route.id ?? '') || refresh());
	const offFriend = inbox.on('friend', refresh);
	const timer = setInterval(() => polled() || refresh(), POLL_MS);
	const onVisible = () => (!ready || !polled()) && refresh();
	document.addEventListener('visibilitychange', onVisible);

	return () => {
		stopEffect();
		call.onMissed = null;
		offDm();
		offFriend();
		clearInterval(timer);
		document.removeEventListener('visibilitychange', onVisible);
	};
}
