import { Eye, EyeOff } from 'lucide-react-native';
import { useState, type ComponentRef, type Ref } from 'react';
import { TextInput, View, type TextInputProps } from 'react-native';
import { IconButton } from './button.tsx';
import { Text } from './text.tsx';
import { font, radius, useTheme } from './theme.tsx';

/** A labelled text field with its error under it. `password` adds the show/hide button. */
export function Field({
	label,
	error,
	hint,
	password,
	style,
	ref,
	...rest
}: TextInputProps & {
	label: string;
	error?: string | null;
	hint?: string;
	password?: boolean;
	ref?: Ref<ComponentRef<typeof TextInput>>;
}) {
	const { c, dark } = useTheme();
	const [focused, setFocused] = useState(false);
	const [shown, setShown] = useState(false);
	const line = error ? c.destructive : focused ? c.ring : c.input;
	return (
		<View style={{ gap: 6 }}>
			<Text size="label">{label}</Text>
			<View>
				<TextInput
					ref={ref}
					accessibilityLabel={label}
					accessibilityHint={error ?? hint}
					placeholderTextColor={c.mutedText}
					keyboardAppearance={dark ? 'dark' : 'light'}
					secureTextEntry={password && !shown}
					{...(password && { autoCapitalize: 'none', autoCorrect: false })}
					maxFontSizeMultiplier={1.6}
					{...rest}
					onFocus={(e) => {
						setFocused(true);
						rest.onFocus?.(e);
					}}
					onBlur={(e) => {
						setFocused(false);
						rest.onBlur?.(e);
					}}
					style={[
						{
							minHeight: 48,
							paddingHorizontal: 14,
							paddingRight: password ? 52 : 14,
							borderRadius: radius.md,
							borderWidth: 1,
							borderColor: line,
							backgroundColor: c.card,
							color: c.foreground,
							fontFamily: font.regular,
							fontSize: 16
						},
						style
					]}
				/>
				{password && (
					<View style={{ position: 'absolute', right: 2, top: 2 }}>
						<IconButton
							icon={shown ? EyeOff : Eye}
							label={shown ? 'Hide password' : 'Show password'}
							onPress={() => setShown(!shown)}
						/>
					</View>
				)}
			</View>
			{(error || hint) && (
				<Text
					size="small"
					tone={error ? 'destructive' : 'mutedText'}
					accessibilityLiveRegion={error ? 'polite' : 'none'}
				>
					{error ?? hint}
				</Text>
			)}
		</View>
	);
}
