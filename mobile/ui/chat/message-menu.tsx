import * as Clipboard from 'expo-clipboard';
import { Copy, Flag, Reply, Trash2, X } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { REACTIONS, type Reaction } from '#src/chat/protocol.ts';
import { Row } from '../card.tsx';
import { Sheet } from '../sheet.tsx';
import { Text } from '../text.tsx';
import { useTheme } from '../theme.tsx';
import { toast } from '../toast.tsx';
import { later } from './later.ts';

/** What can be done with one message; each entry shows only if given. */
export type MessageMenuOptions = {
	/** A line of the message, so it's clear which one. */
	preview?: string;
	/** Shows the row of emoji; `reacted` are mine already. */
	onReact?: (emoji: Reaction, on: boolean) => void;
	reacted?: Reaction[];
	onReply?: () => void;
	copy?: string;
	/** Asks first, with `deleteLabel`. */
	onDelete?: () => void;
	deleteLabel?: string;
	onReport?: () => void;
};

/** The press-and-hold menu. Set `menu` to open it; it calls `onClose` before any action. */
export function MessageMenu({
	menu,
	onClose
}: {
	menu: MessageMenuOptions | null;
	onClose: () => void;
}) {
	const { c } = useTheme();
	const [confirming, setConfirming] = useState(false);
	if (!menu && confirming) setConfirming(false);
	function close(then?: () => void) {
		setConfirming(false);
		onClose();
		if (then) later(then);
	}
	async function copy(text: string) {
		try {
			await Clipboard.setStringAsync(text);
			toast('Copied');
		} catch {
			toast("Couldn't copy", { tone: 'error' });
		}
	}
	return (
		<Sheet
			open={!!menu}
			onClose={() => close()}
			title={confirming ? 'Delete this message?' : undefined}
			description={menu?.preview?.slice(0, 120)}
		>
			{menu && confirming ? (
				<>
					<Row
						icon={Trash2}
						title={menu.deleteLabel ?? 'Delete'}
						destructive
						onPress={() => close(menu.onDelete)}
					/>
					<Row icon={X} title="Keep" right={null} onPress={() => close()} />
				</>
			) : (
				menu && (
					<>
						{menu.onReact && (
							<View
								style={{
									flexDirection: 'row',
									justifyContent: 'space-between',
									paddingHorizontal: 16,
									paddingBottom: 8
								}}
							>
								{REACTIONS.map((emoji) => {
									const on = !menu.reacted?.includes(emoji);
									return (
										<Pressable
											key={emoji}
											accessibilityRole="button"
											accessibilityLabel={`React ${emoji}`}
											accessibilityState={{ selected: !on }}
											onPress={() => close(() => menu.onReact?.(emoji, on))}
											style={{
												width: 44,
												height: 44,
												alignItems: 'center',
												justifyContent: 'center',
												borderRadius: 22,
												backgroundColor: on ? 'transparent' : c.muted
											}}
										>
											<Text size="title" allowFontScaling={false}>
												{emoji}
											</Text>
										</Pressable>
									);
								})}
							</View>
						)}
						{menu.onReply && (
							<Row icon={Reply} title="Reply" right={null} onPress={() => close(menu.onReply)} />
						)}
						{!!menu.copy && (
							<Row
								icon={Copy}
								title="Copy"
								right={null}
								onPress={() => {
									const text = menu.copy!;
									close();
									void copy(text);
								}}
							/>
						)}
						{menu.onDelete && (
							<Row icon={Trash2} title="Delete" right={null} onPress={() => setConfirming(true)} />
						)}
						{menu.onReport && (
							<Row icon={Flag} title="Report" right={null} onPress={() => close(menu.onReport)} />
						)}
					</>
				)
			)}
		</Sheet>
	);
}
