import { router } from 'expo-router';
import { memo, useMemo } from 'react';
import { Linking, Text as RNText } from 'react-native';
import { splitMessage } from '#src/chat/links.ts';
import { parseRoomCode } from '#src/room-code.ts';
import { SERVER } from '~/lib/config.ts';
import { Text } from '../text.tsx';
import { font, useTheme } from '../theme.tsx';
import { toast } from '../toast.tsx';

/** Burble's own room links open here; everything else (http(s) only, per links.ts) in the browser. */
export function openLink(url: string) {
	try {
		const u = new URL(url);
		if (u.origin === new URL(SERVER).origin && /^\/room\/[^/]+\/?$/.test(u.pathname)) {
			const code = parseRoomCode(url);
			if (code) return router.push({ pathname: '/room/[code]', params: { code } });
		}
	} catch {
		return;
	}
	Linking.openURL(url).catch(() => toast("Couldn't open that link", { tone: 'error' }));
}

export const linksIn = (text: string) =>
	splitMessage(text).flatMap((s) => (s.link ? [s.text] : []));

/** A message's words: untrusted, so text and safe links only. Put it inside a `Bubble`. */
export const MessageText = memo(function MessageText({
	text,
	mine,
	mentions,
	onLongPress
}: {
	text: string;
	mine?: boolean;
	/** Rooms: show @names in bold. */
	mentions?: boolean;
	/** The bubble's, so that holding a link opens the menu too. */
	onLongPress?: () => void;
}) {
	const { c } = useTheme();
	const parts = useMemo(() => splitMessage(text, mentions), [text, mentions]);
	const color = mine ? c.onPrimary : c.foreground;
	return (
		<Text style={{ color }}>
			{parts.map((s, i) =>
				s.link ? (
					<RNText
						key={i}
						accessibilityRole="link"
						onPress={() => openLink(s.text)}
						onLongPress={onLongPress}
						suppressHighlighting
						style={{ textDecorationLine: 'underline' }}
					>
						{s.text}
					</RNText>
				) : s.mention ? (
					<RNText key={i} style={{ fontFamily: font.semibold }}>
						{s.text}
					</RNText>
				) : (
					s.text
				)
			)}
		</Text>
	);
});
