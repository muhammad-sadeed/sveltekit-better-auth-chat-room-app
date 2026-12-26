import { Check, Circle, CircleDot, Square, SquareCheck } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { ENDED_DAYS } from '#src/chat/dm.ts';
import { call, errorText } from '~/lib/api.ts';
import { useCall } from '~/lib/call.ts';
import { peek, reload } from '~/lib/query.ts';
import type { Reason } from '~/lib/types.ts';
import { Button } from '../button.tsx';
import { Sheet } from '../sheet.tsx';
import { Text } from '../text.tsx';
import { font, radius, useTheme } from '../theme.tsx';
import { toast } from '../toast.tsx';

export type ReportTarget =
	/** `block`: with a report if wanted. `id`: from a verified room ticket. */
	| { kind: 'user' | 'block'; username: string; id?: string }
	| { kind: 'message'; messageId: string; username: string }
	| { kind: 'bug'; page?: string };

const REASONS: [Reason, string][] = [
	['spam', 'Spam'],
	['harassment', 'Harassment'],
	['impersonation', 'Impersonation'],
	['inappropriate', 'Inappropriate content'],
	['other', 'Other']
];

type Props = {
	target: ReportTarget | null;
	onClose: () => void;
	/** When the sheet closes after a block: leave the chat, hang up, hide them in the room. */
	onBlocked?: (username: string, id?: string) => void;
};

/** Report a person, a message or a bug, or block someone. Open by setting `target`. */
export function ReportSheet({ target, onClose, onBlocked }: Props) {
	// Told on closing: a report that failed after the block can still be retried first.
	const blocked = useRef<[string, string?]>(null);
	function close() {
		const who = blocked.current;
		blocked.current = null;
		onClose();
		if (who) onBlocked?.(...who);
	}
	return (
		<Sheet open={!!target} onClose={close}>
			{target && (
				<Form
					key={`${target.kind}:${'username' in target ? target.username : ''}`}
					target={target}
					onClose={close}
					onBlocked={(...who) => (blocked.current = who)}
					onBlockedLate={onBlocked}
				/>
			)}
		</Sheet>
	);
}

export function BlockSheet({
	who,
	onClose,
	onBlocked
}: {
	who: { username: string; id?: string } | null;
	onClose: () => void;
	onBlocked?: Props['onBlocked'];
}) {
	return (
		<ReportSheet
			target={who && { kind: 'block', ...who }}
			onClose={onClose}
			onBlocked={onBlocked}
		/>
	);
}

function Form({
	target: opened,
	onClose,
	onBlocked,
	onBlockedLate
}: Props & { target: ReportTarget; onBlockedLate?: Props['onBlocked'] }) {
	const { c, dark } = useTheme();
	const calls = useCall();
	// The sheet can be closed while a send is still going: it has no place to show a failure then.
	const closed = useRef(false);
	useEffect(() => {
		closed.current = false;
		return () => void (closed.current = true);
	}, []);
	const [target, setTarget] = useState(opened);
	const [reason, setReason] = useState<Reason>('spam');
	const [details, setDetails] = useState('');
	const [alsoReport, setAlsoReport] = useState(false);
	const [messages, setMessages] = useState(false);
	const [sending, setSending] = useState(false);
	// In the sheet, not a toast: those are behind it.
	const [problem, setProblem] = useState('');
	const blocking = target.kind === 'block';
	const bug = target.kind === 'bug';
	const who = target.kind === 'bug' ? '' : `@${target.username}`;
	// Only once the server's list says so: until then, say what happens to the chat.
	const friends = peek('friends')?.friends;
	const stranger =
		target.kind === 'block' &&
		!!friends &&
		!friends.some((f) => f.username === target.username || (target.id && f.id === target.id));

	function done(message: string) {
		// Not twice: by now another sheet may be open.
		if (!closed.current) onClose();
		toast(message);
	}
	function failed(message: string) {
		if (closed.current) toast(message, { tone: 'error' });
		else setProblem(message);
	}

	async function submit() {
		setSending(true);
		setProblem('');
		const d = details.trim();
		try {
			if (target.kind === 'bug') {
				await call('reportBug', { details: d, page: target.page });
				done('Report sent');
			} else if (target.kind === 'message') {
				const { messageId } = target;
				await call('reportMessage', { messageId, reason, details: d });
				done('Report sent');
			} else if (target.kind === 'user') {
				const { username, id } = target;
				await call('reportUser', { username, id, reason, details: d, messages });
				done('Report sent');
			} else {
				await block(target.username, target.id, d);
			}
		} catch (e) {
			failed(errorText(e));
		} finally {
			setSending(false);
		}
	}

	/** Blocks first: nothing about the report may get in the way. */
	async function block(username: string, ticketId: string | undefined, d: string) {
		const answer = await call('blockUser', { username, id: ticketId });
		const id = (answer as { id?: string } | null)?.id;
		// Over for the server already; don't wait for the next poll to stop talking.
		if (calls.active && calls.friend?.username === username) calls.hangup();
		void reload('friends');
		void reload('recentlyEnded');
		void reload('blockedPeople');
		const tell = () => (closed.current ? onBlockedLate : onBlocked)?.(username, id);
		if (alsoReport) {
			try {
				await call('reportUser', { username, id, reason, details: d, messages });
			} catch (e) {
				// It stays open as a plain report, with what was typed, to try again.
				setTarget({ kind: 'user', username, id });
				failed(`Blocked, but the report wasn't sent: ${errorText(e)}`);
				tell();
				return;
			}
		}
		tell();
		done(alsoReport ? `Blocked and reported @${username}` : `Blocked @${username}`);
	}

	const check = (label: string, on: boolean, set: (v: boolean) => void, hint?: string) => (
		<Pressable
			accessibilityRole="checkbox"
			accessibilityState={{ checked: on }}
			accessibilityLabel={label}
			accessibilityHint={hint}
			onPress={() => set(!on)}
			style={{ flexDirection: 'row', gap: 12, minHeight: 44, alignItems: 'center' }}
		>
			{on ? (
				<SquareCheck size={20} color={c.foreground} />
			) : (
				<Square size={20} color={c.mutedText} />
			)}
			<View style={{ flex: 1 }}>
				<Text>{label}</Text>
				{hint && (
					<Text size="small" tone="mutedText">
						{hint}
					</Text>
				)}
			</View>
		</Pressable>
	);

	return (
		<View style={{ gap: 12, paddingHorizontal: 16 }}>
			<Text size="heading" accessibilityRole="header">
				{bug
					? 'Report a problem'
					: blocking
						? `Block ${who}?`
						: target.kind === 'message'
							? 'Report message'
							: 'Report user'}
			</Text>
			{blocking ? (
				<View style={{ gap: 8 }}>
					{!stranger && (
						<Text tone="mutedText">
							You'll stop being friends, and your chat disappears for both of you. We keep it hidden
							for up to {ENDED_DAYS} days in case one of you reports it.
						</Text>
					)}
					<Text tone="mutedText">
						Their messages, calls and friend requests won't reach you. They aren't told.
					</Text>
					<Text tone="mutedText">
						In a room you're both in, you won't see or hear them, but they can still see what you
						write there.
					</Text>
				</View>
			) : (
				<Text tone="mutedText">
					{bug
						? 'What went wrong? Our team will read it.'
						: `${target.kind === 'message' ? 'From ' : ''}${who}. Our team will review it.`}
				</Text>
			)}
			{blocking && check(`Also report ${who}`, alsoReport, setAlsoReport)}
			{(!blocking || alsoReport) && (
				<>
					{!bug && (
						<View accessibilityRole="radiogroup" accessibilityLabel="Reason">
							{REASONS.map(([value, label]) => (
								<Pressable
									key={value}
									accessibilityRole="radio"
									accessibilityState={{ checked: reason === value }}
									accessibilityLabel={label}
									onPress={() => setReason(value)}
									style={{ flexDirection: 'row', gap: 12, minHeight: 44, alignItems: 'center' }}
								>
									{reason === value ? (
										<CircleDot size={20} color={c.foreground} />
									) : (
										<Circle size={20} color={c.mutedText} />
									)}
									<Text>{label}</Text>
								</Pressable>
							))}
						</View>
					)}
					<TextInput
						accessibilityLabel={bug ? 'What happened' : 'Details (optional)'}
						placeholder={bug ? 'What happened' : 'Details (optional)'}
						placeholderTextColor={c.mutedText}
						keyboardAppearance={dark ? 'dark' : 'light'}
						value={details}
						onChangeText={setDetails}
						multiline
						maxLength={bug ? 2000 : 1000}
						maxFontSizeMultiplier={1.6}
						style={{
							minHeight: 88,
							maxHeight: 160,
							padding: 12,
							textAlignVertical: 'top',
							borderRadius: radius.md,
							borderWidth: 1,
							borderColor: c.input,
							color: c.foreground,
							fontFamily: font.regular,
							fontSize: 16
						}}
					/>
					{(target.kind === 'user' || blocking) &&
						check(
							'Include their recent messages',
							messages,
							setMessages,
							'Up to 20 direct messages they sent you. Our team can read them.'
						)}
				</>
			)}
			{!!problem && (
				<Text size="small" tone="destructive" accessibilityRole="alert">
					{problem}
				</Text>
			)}
			<View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
				<Button small variant="ghost" title="Cancel" onPress={onClose} />
				<Button
					small
					icon={blocking ? undefined : Check}
					variant={blocking ? 'destructive' : 'primary'}
					title={blocking ? (alsoReport ? 'Report and block' : 'Block') : 'Send report'}
					loading={sending}
					disabled={bug && details.trim().length < 5}
					onPress={() => void submit()}
				/>
			</View>
		</View>
	);
}
