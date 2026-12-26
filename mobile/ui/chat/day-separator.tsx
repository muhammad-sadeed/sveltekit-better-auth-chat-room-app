import { Text } from '../text.tsx';

export function DaySeparator({ label }: { label: string }) {
	return (
		<Text
			size="small"
			tone="mutedText"
			accessibilityRole="header"
			style={{ alignSelf: 'center', paddingTop: 16 }}
		>
			{label}
		</Text>
	);
}
