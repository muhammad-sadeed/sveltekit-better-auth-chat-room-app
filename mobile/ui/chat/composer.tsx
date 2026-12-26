import { ImagePlus, SendHorizontal, X } from 'lucide-react-native';
import {
	useImperativeHandle,
	useRef,
	useState,
	type ComponentRef,
	type ReactNode,
	type Ref
} from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { KeyboardAvoidingView, useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MAX_TEXT, mentionAt } from '#src/chat/protocol.ts';
import { IconButton } from '../button.tsx';
import { Text } from '../text.tsx';
import { font, radius, useTheme } from '../theme.tsx';
import { drafts } from './drafts.ts';

/** Around the list and the composer, so that both stay above the keyboard. */
export function ChatBody({ children }: { children: ReactNode }) {
	return (
		<KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
			{children}
		</KeyboardAvoidingView>
	);
}

export type ComposerHandle = { focus: () => void };
type Props = {
	/** Whose draft this is, e.g. `dm:sara`. Kept until sign-out. */
	draftKey: string;
	placeholder: string;
	/** Trimmed, not empty. Return false to keep the text in the box. */
	onSend: (text: string) => boolean | void;
	reply?: { title: string; text: string } | null;
	onCancelReply?: () => void;
	/** Shows the picture button. */
	onPhoto?: () => void;
	/** Rooms: usernames (no @) matching what follows the "@" being typed. */
	suggest?: (query: string) => string[];
	/** Rooms: for "is typing". */
	onType?: (text: string) => void;
	disabled?: boolean;
	ref?: Ref<ComposerHandle>;
};

/** The message box. Holds its own text, so typing renders nothing else. */
export function Composer(props: Props) {
	return <Input key={props.draftKey} {...props} />;
}

function Input({
	draftKey,
	placeholder,
	onSend,
	reply,
	onCancelReply,
	onPhoto,
	suggest,
	onType,
	disabled,
	ref
}: Props) {
	const { c, dark } = useTheme();
	const { bottom } = useSafeAreaInsets();
	const keyboard = useKeyboardState((s) => s.isVisible);
	const [text, setText] = useState(() => drafts.get(draftKey) ?? '');
	const [caret, setCaret] = useState(text.length);
	const input = useRef<ComponentRef<typeof TextInput>>(null);
	useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }), []);

	function change(next: string) {
		setText(next);
		drafts.set(draftKey, next);
		onType?.(next);
	}
	const mention = suggest ? mentionAt(text, caret) : null;
	const names = mention ? suggest!(mention.query).slice(0, 8) : [];
	function pick(name: string) {
		const head = `${text.slice(0, mention!.start)}@${name} `;
		change(head + text.slice(caret));
		setCaret(head.length);
		input.current?.setSelection(head.length, head.length);
	}
	function send() {
		const t = text.trim();
		if (t && onSend(t) !== false) change('');
	}

	return (
		<View
			style={{
				borderTopWidth: 1,
				borderTopColor: c.border,
				backgroundColor: c.background,
				paddingBottom: keyboard ? 0 : bottom
			}}
		>
			{reply && (
				<View
					style={{
						flexDirection: 'row',
						alignItems: 'center',
						gap: 8,
						paddingLeft: 16,
						paddingRight: 8,
						paddingTop: 8
					}}
				>
					<View style={{ flex: 1, borderLeftWidth: 2, borderLeftColor: c.mention, paddingLeft: 8 }}>
						<Text size="small" numberOfLines={1}>
							{reply.title}
						</Text>
						<Text size="small" tone="mutedText" numberOfLines={1}>
							{reply.text.slice(0, 200)}
						</Text>
					</View>
					<IconButton icon={X} label="Cancel reply" onPress={onCancelReply} />
				</View>
			)}
			{names.length > 0 && (
				<ScrollView
					horizontal
					keyboardShouldPersistTaps="always"
					showsHorizontalScrollIndicator={false}
					contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingTop: 8 }}
				>
					{names.map((name) => (
						<Pressable
							key={name}
							accessibilityRole="button"
							accessibilityLabel={`Mention @${name}`}
							onPress={() => pick(name)}
							style={{
								justifyContent: 'center',
								minHeight: 36,
								paddingHorizontal: 12,
								borderRadius: radius.full,
								borderWidth: 1,
								borderColor: c.border,
								backgroundColor: c.card
							}}
						>
							<Text size="small">@{name}</Text>
						</Pressable>
					))}
				</ScrollView>
			)}
			<View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, padding: 8 }}>
				{onPhoto && (
					<IconButton icon={ImagePlus} label="Attach photo" onPress={onPhoto} disabled={disabled} />
				)}
				<TextInput
					ref={input}
					accessibilityLabel="Message"
					placeholder={placeholder}
					placeholderTextColor={c.mutedText}
					keyboardAppearance={dark ? 'dark' : 'light'}
					value={text}
					onChangeText={change}
					onSelectionChange={suggest ? (e) => setCaret(e.nativeEvent.selection.end) : undefined}
					multiline
					maxLength={MAX_TEXT}
					maxFontSizeMultiplier={1.6}
					editable={!disabled}
					style={{
						flex: 1,
						minHeight: 44,
						maxHeight: 140,
						paddingHorizontal: 16,
						paddingVertical: 10,
						borderRadius: 22,
						backgroundColor: c.muted,
						color: c.foreground,
						fontFamily: font.regular,
						fontSize: 16
					}}
				/>
				<IconButton
					icon={SendHorizontal}
					label="Send"
					variant="primary"
					onPress={send}
					disabled={disabled || !text.trim()}
				/>
			</View>
		</View>
	);
}
