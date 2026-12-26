import { StyleSheet } from 'react-native';
import Svg, { Defs, G, Path, Pattern, Rect } from 'react-native-svg';
import { useTheme } from './theme.tsx';

/** The website's curtain of speech bubbles (chat-backdrop.svelte). Behind everything on a screen. */
export function Backdrop() {
	const { c } = useTheme();
	return (
		<Svg style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false}>
			<Defs>
				<Pattern
					id="bubbles"
					width="200"
					height="200"
					patternUnits="userSpaceOnUse"
					patternTransform="rotate(-4)"
				>
					<G fill={c.pattern}>
						<Rect x="12" y="14" width="78" height="28" rx="14" />
						<Path d="M26 41 l-4 16 l20 -15 z" />
						<Rect x="98" y="146" width="86" height="28" rx="14" />
						<Path d="M164 173 l4 16 l-20 -15 z" />
					</G>
					<G fill={c.pattern} fillOpacity={0.6}>
						<Rect x="124" y="52" width="64" height="28" rx="14" />
						<Path d="M172 79 l4 16 l-20 -15 z" />
						<Rect x="24" y="108" width="54" height="28" rx="14" />
						<Path d="M38 135 l-4 16 l20 -15 z" />
					</G>
				</Pattern>
			</Defs>
			<Rect width="100%" height="100%" fill="url(#bubbles)" />
		</Svg>
	);
}
