import { useEffect, useRef, useState } from 'react';
import { AppState, Button, Image, ScrollView, Text, TextInput, View } from 'react-native';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { toByteArray } from 'react-native-quick-base64';
import { resumeRelayReconnection, selfId } from 'trystero';
import { REACTIONS, typingLabel } from '../src/lib/chat/protocol.ts';
import { peopleHere } from '../src/lib/chat/people.ts';
import { dropRelays, Room } from './room.ts';
import { openRoom, signIn, type RoomData } from './server.ts';

const field = { borderWidth: 1, padding: 8, marginBottom: 4 };

export default function App() {
	const [email, setEmail] = useState('');
	const [password, setPassword] = useState('');
	const [code, setCode] = useState('');
	const [text, setText] = useState('');
	const [replyTo, setReplyTo] = useState<string>();
	const [lines, setLines] = useState<string[]>([]);
	const [me, setMe] = useState('');
	const [, render] = useState(0);
	const room = useRef<Room>(null);
	const r = room.current;

	const log = (line: string) => {
		console.log(line);
		setLines((l) => [`${new Date().toISOString().slice(11, 23)} ${line}`, ...l].slice(0, 50));
	};
	const run = (what: Promise<unknown> | undefined) => {
		what?.catch((e) => log(`error: ${e instanceof Error ? e.message : e}`));
	};

	async function join() {
		const { token } = await signIn(email.trim(), password);
		const data = await openRoom(token, code.trim().toUpperCase(), selfId);
		setMe(data.me.name);
		log(`joining as ${data.me.name}`);
		enter(data);
	}

	function enter(data: RoomData) {
		room.current = new Room(data, () => render((n) => n + 1), log, room.current?.messages);
		// For the end-to-end test, which drives the app through the debugger.
		if (__DEV__) Object.assign(globalThis, { room: room.current });
		render((n) => n + 1);
	}

	// Android drops a background app's packets after about 5 s, and React Native stops its timers. Left
	// alone, both sides hang on half-made connections and coming back takes up to a minute. So say goodbye
	// while there's still network, and drop the relays so no offer gets answered from the background.
	useEffect(() => {
		let left: Promise<unknown> | undefined;
		const sub = AppState.addEventListener('change', async (state) => {
			const old = room.current;
			if (!old) return;
			if (state === 'background' && !left) {
				left = old.close();
				dropRelays();
			}
			if (state !== 'active' || !left) return;
			const leaving = left;
			await leaving;
			// Gone again meanwhile, or another return got here first.
			if (AppState.currentState !== 'active' || left !== leaving) return;
			left = undefined;
			log('back: joining again');
			resumeRelayReconnection();
			enter(old.data);
		});
		return () => sub.remove();
	}, []);

	/** Re-encoded before sending: smaller, and the file's EXIF (GPS position) stays here. */
	async function sendImage() {
		const picked = await launchImageLibraryAsync({ mediaTypes: ['images'] });
		const file = picked.assets?.[0];
		if (!file) return;
		const edit = ImageManipulator.manipulate(file.uri);
		if (Math.max(file.width, file.height) > 2048)
			edit.resize(file.width > file.height ? { width: 2048 } : { height: 2048 });
		const ref = await edit.renderAsync();
		const out = await ref.saveAsync({ format: SaveFormat.WEBP, compress: 0.85, base64: true });
		await room.current?.sendImage(toByteArray(out.base64 ?? ''), out.width, out.height);
	}

	function send() {
		if (!text.trim()) return;
		run(r?.send(text, replyTo));
		r?.setTyping(false);
		setText('');
		setReplyTo(undefined);
	}

	if (!r)
		return (
			<View style={{ padding: 16, paddingTop: 60 }}>
				<TextInput
					style={field}
					placeholder="Email"
					autoCapitalize="none"
					value={email}
					onChangeText={setEmail}
				/>
				<TextInput
					style={field}
					placeholder="Password"
					secureTextEntry
					value={password}
					onChangeText={setPassword}
				/>
				<TextInput style={field} placeholder="Room code" value={code} onChangeText={setCode} />
				<Button title="Join room" onPress={() => run(join())} />
				<Text>{lines.join('\n')}</Text>
			</View>
		);

	const people = peopleHere(r.peers, me);
	const inVoice = Object.keys(r.voices).filter((id) => r.peers[id]?.verified);
	return (
		<View style={{ flex: 1, padding: 12, paddingTop: 50, paddingBottom: 30 }}>
			<Text>
				{me} · {people.length ? 'connected' : 'waiting for others'} · here:{' '}
				{people.map((p) => p.name).join(', ')}
			</Text>
			<Text>
				In voice:{' '}
				{inVoice.map((id) => r.peers[id].name + (r.voices[id] ? ' (muted)' : '')).join(', ')}
			</Text>
			<ScrollView style={{ flex: 3, borderWidth: 1, marginVertical: 4 }}>
				{r.messages.map((m) => (
					<View key={m.key} style={{ padding: 4 }}>
						<Text onPress={() => setReplyTo(m.id)}>
							{m.name}
							{m.relayed && ' · earlier'}: {m.re && `[reply to ${m.re.slice(0, 4)}] `}
							{m.text}
						</Text>
						{m.image && (
							<Image
								source={{ uri: m.image.url }}
								style={{ width: 160, aspectRatio: m.image.w / m.image.h }}
							/>
						)}
						<Text>
							{REACTIONS.map((e) => (
								<Text key={e} onPress={() => r.react(m.id, e)}>
									{e}
									{m.reactions?.[e]?.length ?? ''}{' '}
								</Text>
							))}
						</Text>
					</View>
				))}
			</ScrollView>
			<Text>{typingLabel(Object.keys(r.typing).map((id) => r.peers[id].name))}</Text>
			<TextInput
				style={field}
				placeholder={replyTo ? 'Reply' : 'Message'}
				multiline
				value={text}
				onChangeText={(t) => {
					setText(t);
					r.setTyping(!!t);
				}}
			/>
			<View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
				<Button title="Send" onPress={send} />
				<Button title="Image" onPress={() => run(sendImage())} />
				<Button
					title={r.inVoice ? 'Leave voice' : 'Mic'}
					onPress={() => (r.inVoice ? r.leaveVoice() : run(r.joinVoice()))}
				/>
				{r.inVoice && <Button title={r.muted ? 'Unmute' : 'Mute'} onPress={() => r.toggleMute()} />}
			</View>
			<ScrollView style={{ flex: 1, borderWidth: 1 }}>
				<Text>{lines.join('\n')}</Text>
			</ScrollView>
		</View>
	);
}
