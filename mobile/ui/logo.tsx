import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { Text } from './text.tsx';
import { useTheme } from './theme.tsx';

/** The mark of src/lib/assets/logo.svg; `word` adds the name. */
export function Logo({ size = 28, word }: { size?: number; word?: boolean }) {
	const { c } = useTheme();
	return (
		<View
			accessible
			accessibilityLabel="Burble"
			style={{ flexDirection: 'row', alignItems: 'center', gap: size * 0.3 }}
		>
			<Svg width={size} height={size} viewBox="0 0 32 32" fill={c.foreground}>
				<Rect x="3" y="3" width="17" height="17" rx="4" fillOpacity={0.4} />
				<Rect x="12" y="12" width="17" height="17" rx="4" fillOpacity={0.7} />
				<Path d="M12 16a4 4 0 0 1 4-4h4v4a4 4 0 0 1-4 4h-4z" />
			</Svg>
			{word && (
				<Text
					size="title"
					allowFontScaling={false}
					style={{ fontSize: size * 0.8, lineHeight: size, letterSpacing: -0.4 }}
				>
					burble
				</Text>
			)}
		</View>
	);
}
