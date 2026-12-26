import { Mic, MicOff, PhoneOff, Volume1, Volume2 } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { voiceByName } from '#src/chat/people.ts';
import type { Room } from '~/lib/room.ts';
import { play } from '~/lib/sounds.ts';
import { setSpeaker } from '~/modules/burble-native/index.ts';
import { IconButton } from '../button.tsx';
import { Text } from '../text.tsx';
import { radius, useTheme } from '../theme.tsx';
import { useRoomValue } from './use-room-value.ts';

/** Who is in voice, and mine to control while I am. */
export function VoiceStrip({ room, onPerson }: { room: Room; onPerson: (name: string) => void }) {
	const { c } = useTheme();
	useRoomValue(room, () => room.version);
	const { inVoice, muted } = room;
	const me = room.data.me.name;
	// A room starts on the loudspeaker (a headset wins, which the app isn't told).
	const [speaker, set] = useState(true);
	const [was, setWas] = useState(inVoice);
	if (was !== inVoice) {
		setWas(inVoice);
		set(true);
	}

	// Join and leave sounds for others, only while I'm in voice (who's there when I join is silent).
	const ids = inVoice
		? room.voiceList
				.map((v) => v.id)
				.sort()
				.join(' ')
		: null;
	const heard = useRef<string | null>(null);
	useEffect(() => {
		const before = heard.current?.split(' ').filter(Boolean);
		const now = ids?.split(' ').filter(Boolean);
		if (before && now) {
			if (now.some((id) => !before.includes(id))) play('join');
			if (before.some((id) => !now.includes(id))) play('leave');
		}
		heard.current = ids;
	}, [ids]);

	// My other devices show only while this phone is out of voice.
	const list = [
		...(inVoice ? [{ name: 'You', muted, speaking: room.selfSpeaking }] : []),
		...voiceByName(room.voiceList).filter((v) => !(inVoice && v.name === me))
	];
	if (!list.length) return null;
	return (
		<View
			style={{
				borderBottomWidth: 1,
				borderBottomColor: c.border,
				backgroundColor: c.background,
				paddingHorizontal: 8,
				paddingVertical: 4,
				gap: 4
			}}
		>
			<View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
				<Text size="label" style={{ flex: 1, paddingLeft: 8, paddingVertical: 8 }}>
					{list.length} in voice
				</Text>
				{inVoice && (
					<>
						<IconButton
							icon={muted ? MicOff : Mic}
							label={muted ? 'Unmute microphone' : 'Mute microphone'}
							variant={muted ? 'secondary' : 'ghost'}
							onPress={() => room.toggleMute()}
						/>
						<IconButton
							icon={speaker ? Volume2 : Volume1}
							label={speaker ? 'Turn speaker off' : 'Turn speaker on'}
							accessibilityState={{ selected: speaker }}
							onPress={() => {
								setSpeaker(!speaker);
								set(!speaker);
							}}
						/>
						<IconButton
							icon={PhoneOff}
							label="Leave voice"
							variant="destructive"
							onPress={() => room.leaveVoice()}
						/>
					</>
				)}
			</View>
			<ScrollView
				style={{ maxHeight: 112 }}
				contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 4 }}
			>
				{list.map((v, i) => {
					const Icon = v.muted ? MicOff : Mic;
					const other = v.name.startsWith('@') && v.name !== me;
					return (
						<Pressable
							// Names are unique here; the position keeps a peer's text out of the keys.
							key={i}
							accessible
							accessibilityRole={other ? 'button' : 'text'}
							accessibilityLabel={`${v.name}, ${v.muted ? 'muted' : v.speaking ? 'speaking' : 'in voice'}`}
							disabled={!other}
							hitSlop={6}
							onPress={() => onPerson(v.name)}
							style={{
								flexDirection: 'row',
								alignItems: 'center',
								gap: 6,
								maxWidth: '100%',
								minHeight: 32,
								paddingHorizontal: 10,
								borderRadius: radius.full,
								borderWidth: 2,
								borderColor: v.speaking ? c.online : c.border,
								backgroundColor: c.card
							}}
						>
							<Icon size={14} color={v.muted ? c.mutedText : c.online} />
							<Text size="small" numberOfLines={1} style={{ flexShrink: 1 }}>
								{v.name}
							</Text>
						</Pressable>
					);
				})}
			</ScrollView>
		</View>
	);
}
