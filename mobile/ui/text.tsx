import { Text as RNText, type TextProps } from 'react-native';
import { font, useTheme } from './theme.tsx';

const sizes = {
	title: { fontSize: 24, lineHeight: 30, fontFamily: font.semibold },
	heading: { fontSize: 17, lineHeight: 24, fontFamily: font.semibold },
	body: { fontSize: 16, lineHeight: 22, fontFamily: font.regular },
	label: { fontSize: 15, lineHeight: 20, fontFamily: font.medium },
	small: { fontSize: 13, lineHeight: 18, fontFamily: font.regular }
};

/** All text goes through this: Figtree, the app's sizes and colors, and the phone's own text size. */
export function Text({
	size = 'body',
	tone = 'foreground',
	style,
	...rest
}: TextProps & {
	size?: keyof typeof sizes;
	tone?: 'foreground' | 'mutedText' | 'destructive' | 'onPrimary' | 'mention';
}) {
	const { c } = useTheme();
	return (
		<RNText
			maxFontSizeMultiplier={1.6}
			style={[sizes[size], { color: c[tone] }, style]}
			{...rest}
		/>
	);
}
