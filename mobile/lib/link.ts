import { router, usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Linking } from 'react-native';
import { returnPath } from '#src/server/after-login.ts';
import { onLeave } from './session.tsx';

/** The page in a link: `https://…/room/ABC`, `burble://room/ABC` or `burble:///friends`. */
const pathOf = (url: string | null | undefined) =>
	returnPath(
		url
			?.replace(/^https:\/\/[^/]+/, '')
			.replace(/^burble:\/*/, '/')
			.replace(/[?#].*$/, '')
	);

/**
 * Once, in the root layout. The router can't open a link while someone is signed out or has no username
 * yet: it's opened once they're in, as on the website.
 */
export function useKeptLink(ready: boolean) {
	const wanted = useRef<string | null>(null);
	const path = usePathname();
	const now = useRef({ ready, path });
	now.current = { ready, path };

	useEffect(() => {
		const keep = (url: string | null | undefined) => {
			if (!now.current.ready) wanted.current = pathOf(url) ?? wanted.current;
		};
		void Linking.getInitialURL().then(keep);
		const links = Linking.addEventListener('url', ({ url }) => keep(url));
		const leave = onLeave(() => (wanted.current = null)); // not for the next account
		return () => {
			links.remove();
			leave();
		};
	}, []);
	useEffect(() => {
		const to = wanted.current;
		if (!ready || !to) return;
		wanted.current = null;
		if (now.current.path !== to) router.push(to as never);
	}, [ready]);
}
