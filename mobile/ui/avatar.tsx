import { Image } from 'expo-image';
import { useState } from 'react';
import { View } from 'react-native';
import { absolute } from '~/lib/api.ts';
import { Text } from './text.tsx';
import { useTheme } from './theme.tsx';

/** Picture or initial; `online` adds the green dot. */
export function Avatar({
	name,
	image,
	online,
	size = 40
}: {
	name: string;
	image?: string | null;
	online?: boolean;
	size?: number;
}) {
	const { c } = useTheme();
	const [failed, setFailed] = useState<string | null>(null);
	const src = absolute(image);
	const dot = Math.max(10, size * 0.28);
	return (
		<View style={{ width: size, height: size }}>
			<View
				style={{
					flex: 1,
					alignItems: 'center',
					justifyContent: 'center',
					overflow: 'hidden',
					borderRadius: size / 2,
					backgroundColor: c.muted
				}}
			>
				{src && src !== failed ? (
					<Image
						source={src}
						onError={() => setFailed(src)}
						accessible={false}
						style={{ width: size, height: size }}
					/>
				) : (
					<Text
						size="label"
						allowFontScaling={false}
						style={{ fontSize: size * 0.4, lineHeight: size * 0.52 }}
					>
						{name[0]?.toUpperCase() ?? '?'}
					</Text>
				)}
			</View>
			{online && (
				<View
					accessible
					accessibilityLabel="Online"
					style={{
						position: 'absolute',
						right: -1,
						bottom: -1,
						width: dot,
						height: dot,
						borderRadius: dot / 2,
						borderWidth: 2,
						borderColor: c.background,
						backgroundColor: c.online
					}}
				/>
			)}
		</View>
	);
}
