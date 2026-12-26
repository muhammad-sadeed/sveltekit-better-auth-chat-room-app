import { router, usePathname } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { diffFriends, type FriendsSnapshot } from '#src/notify-pure.ts';
import { toast } from '~/ui/toast.tsx';
import { call } from './api.ts';
import { openChat, setOpenChat } from './inbox.ts';
import { pushOn } from './push.ts';
import { peek, refresh, reload, useWhileOpen } from './query.ts';
import { play } from './sounds.ts';

const POLL_MS = 30_000;
/** Screens ask for friends too: their answers are looked at this often (nothing is sent). */
const LOOK_MS = 1_000;

/**
 * Once, in the root layout: toasts for what happens elsewhere in the app (friend requests, accepted ones,
 * new messages; call.ts does missed calls), as in the website's `notify.svelte.ts`. It compares each
 * answer of `friends` with the one before, never the first since the app was opened or came back: what
 * happened meanwhile was a notification. Being unfriended is never announced.
 */
export function useNotices(on: boolean) {
	const chat = usePathname().match(/^\/dm\/([^/]+)$/)?.[1] ?? null;
	useEffect(() => setOpenChat(chat), [chat]);
	useEffect(() => {
		if (!on) return;
		let last: FriendsSnapshot | undefined;
		let ready = false;
		let round = 0;

		const look = () => {
			const now = peek('friends');
			if (!ready || !now || now === last) return;
			const old = last;
			last = now;
			if (old)
				for (const n of diffFriends(old, now, { visible: true, openDm: openChat() })) show(n);
		};
		/** From an answer asked for now: an earlier one would make everything since then "new". */
		const start = async () => {
			const mine = ++round;
			ready = false;
			await reload('friends');
			if (mine !== round) return;
			last = peek('friends');
			ready = true;
		};
		const visible = (s = AppState.currentState) => {
			if (s === 'active') return void (ready || start());
			if (s !== 'background') return;
			round++;
			ready = false;
		};
		visible();
		const app = AppState.addEventListener('change', visible);
		const looks = setInterval(look, LOOK_MS);
		const polls = setInterval(() => ready && void refresh('friends').then(look), POLL_MS);
		return () => {
			round++;
			app.remove();
			clearInterval(looks);
			clearInterval(polls);
		};
	}, [on]);
}

function show(n: ReturnType<typeof diffFriends>[number]) {
	if (pushOn()) return;
	const chat = () => router.push(`/dm/${n.username}`);
	if (n.kind !== 'accepted') play('message');
	if (n.kind === 'request')
		toast(`${n.name} sent you a friend request`, {
			action: { label: 'View', onPress: () => router.push('/friends') }
		});
	else if (n.kind === 'accepted')
		toast(`${n.name} accepted your friend request`, {
			action: { label: 'Message', onPress: chat }
		});
	else toast(n.name, { description: n.text, action: { label: 'Reply', onPress: chat } });
}

const beat = () => void call('heartbeat').catch(() => {});
/** Once, in the root layout: friends see me online while the app is open. */
export const useHeartbeat = (on: boolean) => useWhileOpen(beat, 60_000, on);
