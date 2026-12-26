import { ChevronDown } from 'lucide-react-native';
import {
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
	type ReactElement,
	type Ref
} from 'react';
import {
	ActivityIndicator,
	FlatList,
	View,
	type NativeScrollEvent,
	type NativeSyntheticEvent
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { Button, IconButton } from '../button.tsx';
import { Text } from '../text.tsx';
import { useTheme } from '../theme.tsx';

export type MessageListHandle = {
	/** Scrolls to a loaded message and flashes it; false if it isn't in `items`. */
	jumpTo: (key: string) => boolean;
	toBottom: () => void;
};

const NEAR = 80;

/**
 * A chat's messages, newest at the bottom. It follows new ones only while at the bottom, and stays
 * put when older ones load above. `keyOf` must give keys the app made (never a peer's id), and
 * `renderItem` a memoized row.
 */
export function MessageList<T>({
	items,
	keyOf,
	renderItem,
	isMine,
	onOlder,
	older = 'none',
	startText,
	empty,
	ref
}: {
	/** Oldest first. */
	items: T[];
	keyOf: (item: T) => string;
	renderItem: (item: T, flashed: boolean) => ReactElement;
	/** My own don't count as new messages. */
	isMine: (item: T) => boolean;
	/** Near the top. */
	onOlder?: () => void;
	/** What's above the oldest one: more to load (or loading, or failed), or `startText`. */
	older?: 'more' | 'loading' | 'failed' | 'none';
	startText?: string;
	empty?: ReactElement;
	ref?: Ref<MessageListHandle>;
}) {
	const { c } = useTheme();
	const still = useReducedMotion();
	const list = useRef<FlatList<T>>(null);
	const data = useMemo(() => [...items].reverse(), [items]);
	const [away, setAway] = useState(false);
	const [fresh, setFresh] = useState(false);
	const [flash, setFlash] = useState<string | null>(null);
	const awayNow = useRef(false);
	const tries = useRef(0);

	const toBottom = useCallback(() => {
		list.current?.scrollToOffset({ offset: 0, animated: !still });
		setFresh(false);
	}, [still]);

	const jumpTo = useCallback(
		(key: string) => {
			const index = data.findIndex((m) => keyOf(m) === key);
			if (index < 0) return false;
			tries.current = 0;
			list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
			setFlash(key);
			return true;
		},
		[data, keyOf]
	);
	useImperativeHandle(ref, () => ({ jumpTo, toBottom }), [jumpTo, toBottom]);
	useEffect(() => {
		if (!flash) return;
		const timer = setTimeout(() => setFlash(null), 1600);
		return () => clearTimeout(timer);
	}, [flash]);

	const newest = data.length ? keyOf(data[0]) : null;
	const mine = data.length ? isMine(data[0]) : true;
	useEffect(() => {
		if (awayNow.current && !mine) setFresh(true);
	}, [newest, mine]);

	function scrolled(e: NativeSyntheticEvent<NativeScrollEvent>) {
		const now = e.nativeEvent.contentOffset.y > NEAR;
		if (now === awayNow.current) return;
		awayNow.current = now;
		setAway(now);
		if (!now) setFresh(false);
	}

	const render = useCallback(
		({ item }: { item: T }) => renderItem(item, keyOf(item) === flash),
		[renderItem, keyOf, flash]
	);

	if (!data.length) return <View style={{ flex: 1, justifyContent: 'center' }}>{empty}</View>;
	return (
		<View style={{ flex: 1 }}>
			<FlatList
				ref={list}
				inverted
				data={data}
				keyExtractor={keyOf}
				renderItem={render}
				onScroll={scrolled}
				scrollEventThrottle={32}
				maintainVisibleContentPosition={{ minIndexForVisible: 1, autoscrollToTopThreshold: NEAR }}
				keyboardShouldPersistTaps="handled"
				keyboardDismissMode="on-drag"
				initialNumToRender={16}
				maxToRenderPerBatch={8}
				windowSize={9}
				onEndReached={older === 'more' ? onOlder : undefined}
				onEndReachedThreshold={1}
				onScrollToIndexFailed={({ index, averageItemLength }) => {
					// Not measured yet: get close, then try again.
					list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
					if (++tries.current < 5)
						setTimeout(
							() => list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false }),
							80
						);
				}}
				contentContainerStyle={{ paddingVertical: 8 }}
				// Inverted: the footer is above the oldest message.
				ListFooterComponent={
					<View style={{ minHeight: 40, alignItems: 'center', justifyContent: 'center' }}>
						{older === 'loading' ? (
							<ActivityIndicator color={c.mutedText} accessibilityLabel="Loading older messages" />
						) : older === 'failed' ? (
							<Button
								small
								variant="ghost"
								title="Couldn't load older messages. Try again"
								onPress={onOlder}
							/>
						) : older === 'none' && startText ? (
							<Text size="small" tone="mutedText" style={{ paddingHorizontal: 24 }}>
								{startText}
							</Text>
						) : null}
					</View>
				}
			/>
			{away && (
				<View
					pointerEvents="box-none"
					style={{ position: 'absolute', bottom: 8, left: 0, right: 0, alignItems: 'center' }}
				>
					{fresh ? (
						<Button
							small
							variant="secondary"
							icon={ChevronDown}
							title="New messages"
							onPress={toBottom}
						/>
					) : (
						<IconButton
							icon={ChevronDown}
							label="Scroll to newest"
							variant="secondary"
							onPress={toBottom}
						/>
					)}
				</View>
			)}
		</View>
	);
}
