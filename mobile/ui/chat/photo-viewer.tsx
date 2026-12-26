import { Image, type ImageSource } from 'expo-image';
import { X } from 'lucide-react-native';
import { Modal, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from '../button.tsx';

/** A photo full screen: pinch or double tap to zoom, drag to move, back or X to close. */
export function PhotoViewer({
	source,
	onClose
}: {
	source: ImageSource | null;
	onClose: () => void;
}) {
	return (
		<Modal
			visible={!!source}
			transparent
			animationType="fade"
			statusBarTranslucent
			navigationBarTranslucent
			onRequestClose={onClose}
		>
			{source && <Zoom source={source} onClose={onClose} />}
		</Modal>
	);
}

function Zoom({ source, onClose }: { source: ImageSource; onClose: () => void }) {
	const { width, height } = useWindowDimensions();
	const { top } = useSafeAreaInsets();
	const scale = useSharedValue(1);
	const x = useSharedValue(0);
	const y = useSharedValue(0);
	const from = useSharedValue({ scale: 1, x: 0, y: 0 });

	const clamp = (v: number, max: number) => {
		'worklet';
		return Math.min(max, Math.max(-max, v));
	};
	const start = () => {
		'worklet';
		from.value = { scale: scale.value, x: x.value, y: y.value };
	};
	const settle = () => {
		'worklet';
		x.value = withTiming(clamp(x.value, (width * (scale.value - 1)) / 2));
		y.value = withTiming(clamp(y.value, (height * (scale.value - 1)) / 2));
	};
	const pinch = Gesture.Pinch()
		.onStart(start)
		.onUpdate((e) => {
			scale.value = Math.min(6, Math.max(1, from.value.scale * e.scale));
		})
		.onEnd(settle);
	const pan = Gesture.Pan()
		.averageTouches(true)
		.onStart(start)
		.onUpdate((e) => {
			if (scale.value === 1) return;
			x.value = from.value.x + e.translationX;
			y.value = from.value.y + e.translationY;
		})
		.onEnd(settle);
	const doubleTap = Gesture.Tap()
		.numberOfTaps(2)
		.onEnd(() => {
			scale.value = withTiming(scale.value > 1 ? 1 : 2.5);
			x.value = withTiming(0);
			y.value = withTiming(0);
		});
	const style = useAnimatedStyle(() => ({
		transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }]
	}));
	return (
		// A modal is its own window: gestures need a root inside it.
		<GestureHandlerRootView style={{ flex: 1, backgroundColor: 'black' }}>
			<GestureDetector gesture={Gesture.Simultaneous(pinch, pan, doubleTap)}>
				<Animated.View style={[{ flex: 1 }, style]}>
					<Image
						source={source}
						contentFit="contain"
						accessibilityLabel="Photo"
						style={{ flex: 1 }}
					/>
				</Animated.View>
			</GestureDetector>
			<View style={{ position: 'absolute', top: top + 8, right: 12 }}>
				<IconButton icon={X} label="Close photo" variant="secondary" onPress={onClose} />
			</View>
		</GestureHandlerRootView>
	);
}
