<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { fly } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { prefersReducedMotion } from 'svelte/motion';
	import { toast } from '@yusufceng1z/ding-svelte';
	import {
		Check,
		Copy,
		LogOut,
		Mic,
		MicOff,
		PhoneOff,
		Maximize2,
		MessagesSquare,
		PictureInPicture2,
		Reply,
		RotateCw,
		SmilePlus,
		ImagePlus,
		SendHorizontal,
		Share2,
		X
	} from '@lucide/svelte';
	import { fade } from 'svelte/transition';
	import {
		IMAGE_TYPES,
		REACTIONS,
		mentionAt,
		mentions,
		typingLabel,
		type Reaction
	} from '#lib/chat/protocol.ts';
	import PersonMenu from '#lib/components/person-menu.svelte';
	import PeopleList from '#lib/components/people-list.svelte';
	import { peopleHere, voiceByName } from '#lib/chat/people.ts';
	import { forgetRoom, saveLastRoom } from '#lib/last-room.ts';
	import MessageQuote from '#lib/components/message-quote.svelte';
	import { play } from '#lib/sounds.ts';
	import { dayLabel } from '#lib/chat/day.ts';
	import { today } from '#lib/chat/today.svelte.ts';
	import ScrollOnSend from '#lib/components/scroll-on-send.svelte';
	import ReactionPicker from '#lib/components/reaction-picker.svelte';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import { page } from '$app/state';
	import { Button } from '#lib/components/ui/button/index.js';
	import ComposerInput from '#lib/components/composer-input.svelte';
	import MessageText from '#lib/components/message-text.svelte';
	import MessageMenu from '#lib/components/message-menu.svelte';
	import { longpress } from '#lib/longpress.ts';
	import { composerHeight } from '#lib/composer-height.ts';
	import * as Bubble from '#lib/components/ui/bubble/index.js';
	import * as Message from '#lib/components/ui/message/index.js';
	import * as MessageScroller from '#lib/components/ui/message-scroller/index.js';
	import { selfId } from 'trystero';
	import { Room, MAX_TEXT, type ChatMessage } from '#lib/chat/room.svelte.ts';
	import { mintHandoff, roomCheckIn, roomTicket } from '#lib/rooms.remote.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { isAndroidApp } from '#lib/android.ts';
	import ChatBackdrop from '#lib/components/chat-backdrop.svelte';
	import AlwaysOnTopToggle from '#lib/components/always-on-top-toggle.svelte';

	let { data } = $props();

	let room: Room | undefined = $state.raw();
	let text = $state('');
	let failed = $state(false);
	let roomGone = $state(false);
	let online = $state(true);
	let hadPeers = $state(false);
	let copied = $state(false);
	let canPopOut = $state(false);
	let canBubble = $state(false);
	let canExpand = $state(false);

	// Desktop pop-out window: see-through, chat only (see electron/main.mjs `overlay:open`).
	const overlay = page.url.searchParams.has('overlay');

	/** Messages to carry into the other desktop window (images as bytes, last 20 only). */
	async function snapshot() {
		const list = room?.messages ?? [];
		const images = new Set(list.filter((m) => m.image).slice(-20));
		return Promise.all(
			list
				.filter((m) => !m.image || images.has(m))
				.map(async ({ id, name, text, ts, mine, re, image }) => ({
					id,
					re,
					name,
					text,
					ts,
					mine,
					...(image && {
						w: image.w,
						h: image.h,
						image: new Uint8Array(await (await fetch(image.url)).arrayBuffer())
					})
				}))
		);
	}

	async function popOut() {
		await window.desktop?.overlay?.open(data.code, await snapshot());
	}

	/** Android: hand the room to the native floating bubble, signed in via a one-time token. */
	let handedOff = false;
	async function bubble() {
		try {
			const token = await mintHandoff();
			location.href = `intent://bubble?room=${data.code}&handoff=${encodeURIComponent(token)}#Intent;scheme=p2pchat;package=com.muhammadsadeed.p2pchat;end`;
			// Leave the room here, or this tab and the bubble show up as two peers.
			setTimeout(() => {
				handedOff = true;
				forgetRoom(data.code); // still in it, over there: home shouldn't offer Rejoin
				void goto(resolve('/'));
			}, 800);
		} catch {
			toast.error("Couldn't open the chat bubble. Try again.");
		}
	}

	let joiningVoice = $state(false);
	async function joinVoice() {
		if (!room || joiningVoice) return;
		joiningVoice = true;
		try {
			await room.joinVoice();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't start the microphone.");
		} finally {
			joiningVoice = false;
		}
	}

	async function expand() {
		await window.desktop?.overlay?.close(await snapshot());
	}

	// Images: picked, pasted or dropped.
	let fileInput: HTMLInputElement | undefined = $state();
	let dragging = $state(false);
	let viewer: string | null = $state(null);

	/** Messages I sent from here: each one scrolls the list to the end. */
	let sends = $state(0);
	async function sendFiles(files: Iterable<File>) {
		const images = [...files].filter((f) => f.type.startsWith('image/'));
		if (!images.length) return;
		sends++;
		// Taken once for the batch, so a reply picked during an upload is left alone.
		const target = replyTo;
		replyTo = undefined;
		for (const [i, file] of images.entries()) {
			try {
				await room?.sendImage(file, i ? undefined : target?.id);
			} catch (err) {
				if (!i) replyTo ??= target;
				toast.error(err instanceof Error ? err.message : "Couldn't send that image");
			}
		}
	}

	function onPaste(e: ClipboardEvent) {
		const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
		if (!files.length || !room) return;
		e.preventDefault();
		sendFiles(files);
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		dragging = false;
		if (room && e.dataTransfer?.files.length) sendFiles(e.dataTransfer.files);
	}

	/** Fits an image inside 320×320 (at least 64 wide) keeping its shape, so the layout doesn't jump. */
	const fit = (w: number, h: number) => Math.round(Math.max(64, Math.min(320, w, (320 * w) / h)));

	onMount(() => {
		let closed = false;
		canPopOut = !overlay && !!window.desktop?.overlay;
		canBubble = !overlay && !window.desktop && isAndroidApp();
		canExpand = !!window.desktop?.overlay;
		if (overlay) document.documentElement.classList.add('overlay');
		const getTicket = () => roomTicket({ code: data.code, peerId: selfId });
		getTicket()
			.then((ticket) => {
				if (closed) return;
				room = new Room({ ...data, ticket });
				room.onMessage = (m) => {
					play('message');
					notice(m);
				};
				return window.desktop?.overlay?.takeHandoff(data.code).then((m) => room?.seed(m));
			})
			.catch((err) => {
				console.error('Failed to join room:', err);
				failed = true;
			});
		// Tickets live 24h; refresh so peers joining a long-open tab can still verify us.
		const refresh = setInterval(
			() =>
				getTicket()
					.then((t) => room?.setTicket(t))
					.catch(() => {}),
			12 * 3600 * 1000
		);
		// The room is deleted after 30 minutes without a check-in from an open page.
		const code = data.code;
		let checkedAt = Date.now(); // last success; loading the page counted as one
		let checking = false;
		const checkIn = () => {
			if (checking) return;
			checking = true;
			roomCheckIn({ code })
				.then((exists) => {
					checkedAt = Date.now();
					if (exists) return;
					roomGone = true;
					forgetRoom(code);
					stopCheckIns();
				})
				.catch(() => {}) // the next one retries
				.finally(() => (checking = false));
		};
		// Timers stall while a device sleeps, so also check in on return (at most once a minute).
		const onReturn = () => {
			if (document.visibilityState === 'visible' && Date.now() - checkedAt >= 60_000) checkIn();
		};
		const checkInTimer = setInterval(checkIn, 5 * 60 * 1000);
		document.addEventListener('visibilitychange', onReturn);
		addEventListener('online', onReturn);
		const stopCheckIns = () => {
			clearInterval(checkInTimer);
			document.removeEventListener('visibilitychange', onReturn);
			removeEventListener('online', onReturn);
		};
		online = navigator.onLine;
		const setOnline = () => (online = navigator.onLine);
		addEventListener('online', setOnline);
		addEventListener('offline', setOnline);
		const seen = () => document.visibilityState === 'visible' && (titleAlert = '');
		document.addEventListener('visibilitychange', seen);
		// Home offers "Rejoin" from this: note that I was here, up to the moment I go.
		const userId = data.me.id;
		const remember = () => {
			if (!roomGone && !handedOff) saveLastRoom(userId, code);
		};
		remember();
		const rememberTimer = setInterval(remember, 30_000);
		document.addEventListener('visibilitychange', remember);
		addEventListener('pagehide', remember);
		return () => {
			remember();
			clearInterval(rememberTimer);
			document.removeEventListener('visibilitychange', remember);
			removeEventListener('pagehide', remember);
			document.removeEventListener('visibilitychange', seen);
			clearTimeout(flashTimer);
			closed = true;
			clearInterval(refresh);
			stopCheckIns();
			removeEventListener('online', setOnline);
			removeEventListener('offline', setOnline);
			document.documentElement.classList.remove('overlay');
			room?.close();
		};
	});

	function send(e: SubmitEvent) {
		e.preventDefault();
		const t = text.trim();
		if (!t || !room) return;
		room.send(t, replyTo?.id);
		sends++;
		room.setTyping(false);
		replyTo = undefined;
		mention = null;
		dismissed = null;
		text = '';
	}

	// Replies: only the target's id is sent; every quote is looked up in my own list.
	const byId = $derived(new Map((room?.messages ?? []).map((m) => [m.id, m])));
	const target = (m: ChatMessage) => (m.re ? byId.get(m.re) : undefined);
	/** Someone else's message that mentions me or answers mine. */
	const forMe = (m: ChatMessage) =>
		!m.mine && (!!target(m)?.mine || mentions(m.text, data.me.name));

	let replyTo: ChatMessage | undefined = $state.raw();
	let composer: HTMLTextAreaElement | null = $state(null);
	function reply(m: ChatMessage) {
		replyTo = m;
		composer?.focus();
	}
	// The target can be trimmed off the list while the bar is open.
	$effect(() => {
		if (replyTo && !byId.has(replyTo.id)) replyTo = undefined;
	});

	let flash = $state('');
	let flashTimer: ReturnType<typeof setTimeout> | undefined;
	function highlight(key: string) {
		clearTimeout(flashTimer);
		flash = key;
		flashTimer = setTimeout(() => (flash = ''), 1600);
	}

	/** Shown as the page title while the tab is hidden. */
	let titleAlert = $state('');
	function notice(m: ChatMessage) {
		if (document.visibilityState === 'visible' || !forMe(m)) return;
		titleAlert = `${m.name} ${mentions(m.text, data.me.name) ? 'mentioned you' : 'replied to you'}`;
	}

	// @mention suggestions: verified people here, not me.
	let mention: { start: number; query: string } | null = $state(null);
	let dismissed: number | null = $state(null);
	let active = $state(0);
	const matches = $derived.by(() => {
		if (!mention || mention.start === dismissed) return [];
		const { query } = mention;
		const names = Object.values(room?.peers ?? {})
			.filter((p) => p.verified && p.name !== data.me.name)
			.map((p) => p.name);
		const found = [...new Set(names)].filter((n) => n.slice(1).startsWith(query)).sort();
		// Already typed in full: close, so Enter sends.
		return found.length === 1 && found[0].slice(1) === query ? [] : found;
	});
	const chosen = $derived(Math.min(active, matches.length - 1));

	function trackMention() {
		if (!composer) return;
		const { value, selectionStart, selectionEnd } = composer;
		const next =
			selectionStart === selectionEnd ? mentionAt(value, selectionStart ?? value.length) : null;
		if (next?.start !== mention?.start || next?.query !== mention?.query) active = 0;
		if (next?.start !== dismissed) dismissed = null;
		mention = next;
	}

	function pick(name: string) {
		if (!mention || !composer) return;
		const rest = composer.value.slice(composer.selectionStart ?? text.length).replace(/^ /, '');
		const before = `${composer.value.slice(0, mention.start)}${name} `;
		// Set the field and caret right away: waiting for a render would move the caret under fast typing.
		text = composer.value = before + rest;
		composer.focus();
		composer.setSelectionRange(before.length, before.length);
		mention = null;
		room?.setTyping(true);
	}

	async function onComposerKey(e: KeyboardEvent) {
		if (e.isComposing) return;
		if (mention) trackMention(); // the caret may have moved without telling us
		if (matches.length) {
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				const step = e.key === 'ArrowDown' ? 1 : -1;
				active = (chosen + step + matches.length) % matches.length;
				e.preventDefault();
				await tick();
				document.getElementById(`mention-${active}`)?.scrollIntoView({ block: 'nearest' });
			} else if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
				e.preventDefault(); // Enter must not send while the list is open
				pick(matches[chosen]);
			} else if (e.key === 'Escape') {
				e.preventDefault();
				dismissed = mention?.start ?? null;
			}
		} else if (e.key === 'Escape' && replyTo) {
			e.preventDefault();
			replyTo = undefined;
		}
	}

	async function copyCode() {
		try {
			await navigator.clipboard.writeText(data.code);
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			toast.error(`Couldn't copy. Code is ${data.code}`);
		}
	}

	/** Share sheet on touch devices, otherwise the link goes to the clipboard. */
	async function invite() {
		const url = `${location.origin}/room/${data.code}`;
		if (navigator.share && matchMedia('(pointer: coarse)').matches) {
			try {
				return await navigator.share({ title: 'Burble', url });
			} catch (e) {
				if (e instanceof Error && e.name === 'AbortError') return; // closed the share sheet
			}
		}
		try {
			await navigator.clipboard.writeText(url);
			toast.success('Invite link copied');
		} catch {
			toast.error(`Couldn't copy. Link is ${url}`);
		}
	}

	// People, not connections: two tabs are one person, and my own other tab is nobody new.
	const people = $derived(peopleHere(room?.peers ?? {}, data.me.name));
	const peerCount = $derived(people.length);
	$effect(() => {
		if (peerCount > 0) hadPeers = true;
	});
	// Join/leave sounds for others, only while I'm in voice (who's already there when I join is silent).
	let heard: string[] | null = null;
	$effect(() => {
		const ids = room?.inVoice ? room.voiceList.map((v) => v.id) : null;
		if (ids && heard) {
			if (ids.some((id) => !heard?.includes(id))) play('join');
			if (heard.some((id) => !ids.includes(id))) play('leave');
		}
		heard = ids;
	});

	const typing = $derived(typingLabel(room?.typingNames ?? []));

	let picker: ReactionPicker | undefined = $state();
	let personMenu: PersonMenu | undefined = $state();
	const addReaction = (m: ChatMessage, button: HTMLElement) =>
		picker?.open(button, (emoji) => room?.react(m.key, emoji));
	/** "You, Ali" for a chip's tooltip. */
	const who = (ids: string[]) =>
		ids.map((id) => (id ? (room?.peers[id]?.name ?? 'Someone') : 'You')).join(', ');

	// Me (if in voice) plus verified people in voice. My other tab shows only while this one is out.
	const voiceList = $derived([
		...(room?.inVoice ? [{ name: 'You', muted: room.muted, speaking: room.selfSpeaking }] : []),
		...voiceByName(room?.voiceList ?? []).filter((v) => !(room?.inVoice && v.name === data.me.name))
	]);
	const peerNames = $derived(people.map((p) => p.name).join(', '));
	const micByName = $derived(
		// Not my own other tab: "You" is this one.
		new Map(voiceList.filter((v) => v.name !== data.me.name).map((v) => [v.name, v.muted]))
	);
	let peopleList: PeopleList | undefined = $state();

	// Two halves read like a phone number: JJQKX DP79T
	const prettyCode = $derived(
		`${data.code.slice(0, Math.ceil(data.code.length / 2))} ${data.code.slice(Math.ceil(data.code.length / 2))}`
	);

	type Status = { tone: 'live' | 'pending' | 'idle' | 'error'; label: string };
	const status: Status = $derived.by(() => {
		if (failed) return { tone: 'error', label: "Couldn't join this room" };
		if (!room) return { tone: 'pending', label: 'Connecting' };
		if (!online) return { tone: 'error', label: 'Offline, waiting for the network' };
		if (peerCount > 0)
			return { tone: 'live', label: `${peerCount} ${peerCount === 1 ? 'person' : 'people'} here` };
		if (roomGone) return { tone: 'idle', label: 'Room closed' };
		if (hadPeers) return { tone: 'idle', label: 'Everyone left. Waiting for peers' };
		return { tone: 'idle', label: 'Waiting for others to join' };
	});

	const GROUP_MS = 2 * 60 * 1000;
	/** Consecutive messages from the same sender within 2 minutes share one header. */
	function startsGroup(list: ChatMessage[], i: number) {
		const m = list[i];
		const prev = list[i - 1];
		return (
			!prev ||
			!!m.re || // a reply always says who wrote it
			prev.mine !== m.mine ||
			prev.name !== m.name ||
			prev.relayed !== m.relayed ||
			m.ts - prev.ts > GROUP_MS
		);
	}

	const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

	/** The small buttons beside a message: shown on hover or focus. On touch they're only for
	keyboards and screen readers (press and hold opens the menu instead). */
	const action =
		'flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-[opacity,background-color] group-focus-within/msg:opacity-100 group-hover/msg:opacity-100 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none [@media(hover:none)]:[&:not(:focus-visible)]:sr-only';

	let menu: MessageMenu | undefined = $state();
	/** Takes a getter: reading the message here would re-attach, and cancel a press, on every change. */
	function openMenu(get: () => ChatMessage) {
		return longpress((node) => {
			const m = get();
			if (m.pending) return;
			menu?.open(node, {
				react: (emoji) => room?.react(m.key, emoji),
				items: [{ label: 'Reply', icon: Reply, run: () => reply(m) }],
				copy: m.image ? undefined : m.text
			});
		});
	}

	const enter = $derived({
		y: 6,
		duration: prefersReducedMotion.current ? 0 : 180,
		easing: cubicOut
	});
</script>

<svelte:head>
	<title>{titleAlert || `Room ${data.code} · Burble`}</title>
</svelte:head>

<!-- Someone else's @username opens their menu. Plain text: "You", "Unverified peer", and relayed
names (hearsay, that person may never have been here). -->
{#snippet person(name: string, cls = '', relayed = false)}
	{#if !relayed && name.startsWith('@') && name !== data.me.name}
		<button
			type="button"
			class="rounded-sm hover:underline focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none {cls}"
			aria-haspopup="dialog"
			onclick={(e) => personMenu?.open(e.currentTarget, name)}
		>
			{name}
		</button>
	{:else}
		<span class={cls}>{name}</span>
	{/if}
{/snippet}

{#snippet statusDot()}
	<span
		class={[
			'size-2 shrink-0 rounded-full transition-colors duration-300',
			status.tone === 'live' && 'bg-emerald-500',
			status.tone === 'pending' && 'animate-pulse bg-amber-500 motion-reduce:animate-none',
			status.tone === 'idle' && 'bg-muted-foreground/40',
			status.tone === 'error' && 'bg-destructive'
		]}
		aria-hidden="true"
	></span>
{/snippet}

{#if !overlay}
	<ChatBackdrop class="absolute inset-0 -z-10" />
{/if}

<svelte:window onkeydown={(e) => e.key === 'Escape' && (viewer = null)} />

<div
	class={[
		'mx-auto flex h-[calc(100dvh-var(--call-bar-h,0px)-var(--banner-h,0px))] flex-col md:h-[calc(100dvh-var(--banner-h,0px))]',
		overlay ? 'p-1' : 'max-w-3xl sm:p-4'
	]}
>
	<section
		aria-label="Chat"
		ondragover={(e) => {
			if (!room || !e.dataTransfer?.types.includes('Files')) return;
			e.preventDefault();
			dragging = true;
		}}
		ondragleave={(e) => {
			if (!e.currentTarget.contains(e.relatedTarget as Node)) dragging = false;
		}}
		ondrop={onDrop}
		class={[
			'relative flex min-h-0 flex-1 animate-in flex-col overflow-hidden border-border duration-300 fade-in motion-reduce:animate-none',
			overlay
				? 'rounded-2xl border bg-background/75 shadow-lg'
				: 'bg-card slide-in-from-bottom-1 sm:rounded-2xl sm:border sm:shadow-sm'
		]}
	>
		{#if overlay}
			<!-- Frameless window: this bar is the drag handle. -->
			<header
				class="flex h-8 shrink-0 items-center justify-between gap-2 pr-1 pl-3 [-webkit-app-region:drag]"
			>
				<span class="flex items-center" title="{status.label}{peerNames ? ` · ${peerNames}` : ''}">
					{@render statusDot()}
					<span class="sr-only" role="status">{status.label}</span>
				</span>
				<!-- The Android bubble has its own native controls. -->
				{#if canExpand && roomGone}
					<Button
						variant="ghost"
						size="icon-xs"
						class="text-muted-foreground [-webkit-app-region:no-drag]"
						onclick={() => window.desktop?.overlay?.close([])}
						title="Close chat"
						aria-label="Close chat"
					>
						<X />
					</Button>
				{:else if canExpand}
					<Button
						variant="ghost"
						size="icon-xs"
						class="text-muted-foreground [-webkit-app-region:no-drag]"
						onclick={expand}
						title="Back to full window"
						aria-label="Back to full window"
					>
						<Maximize2 />
					</Button>
				{/if}
			</header>
		{:else}
			<header class="flex items-center justify-between gap-3 border-b px-4 py-3">
				<div class="flex min-w-0 flex-col gap-1">
					{#if roomGone}
						<span
							class="font-mono text-base font-medium tracking-wider whitespace-nowrap tabular-nums"
						>
							{prettyCode}
						</span>
					{:else}
						<button
							type="button"
							onclick={copyCode}
							title="Copy room code"
							class="group -mx-2 flex w-fit items-center gap-2 rounded-lg px-2 py-0.5 transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none"
						>
							<span
								class="font-mono text-base font-medium tracking-wider whitespace-nowrap tabular-nums"
							>
								{prettyCode}
							</span>
							<span class="relative size-4 text-muted-foreground group-hover:text-foreground">
								{#if copied}
									<Check class="absolute inset-0 size-4" />
								{:else}
									<Copy class="absolute inset-0 size-4" />
								{/if}
							</span>
							<span class="sr-only">{copied ? 'Copied' : 'Copy room code'}</span>
						</button>
					{/if}
					<p class="flex min-w-0 items-center gap-2 text-sm text-muted-foreground" role="status">
						{@render statusDot()}
						{#if status.tone === 'live' && !roomGone}
							<button
								type="button"
								class="truncate rounded-sm underline decoration-dotted underline-offset-4 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none"
								aria-haspopup="dialog"
								title="See who's here"
								onclick={(e) => peopleList?.open(e.currentTarget)}
							>
								{status.label}
							</button>
						{:else}
							<span class="truncate">{status.label}</span>
						{/if}
					</p>
				</div>
				<div class="flex shrink-0 items-center gap-1">
					<!-- Voice is hidden in the pop-out and Android bubble (both use ?overlay=1). -->
					{#if room?.inVoice}
						<Button
							variant={room.muted ? 'secondary' : 'ghost'}
							size="icon-sm"
							class="text-muted-foreground"
							onclick={() => room?.toggleMute()}
							aria-pressed={room.muted}
							title={room.muted ? 'Unmute' : 'Mute'}
							aria-label="Mute microphone"
						>
							{#if room.muted}<MicOff />{:else}<Mic />{/if}
						</Button>
						<Button
							variant="ghost"
							size="icon-sm"
							class="text-destructive"
							onclick={() => room?.leaveVoice()}
							title="Leave voice"
							aria-label="Leave voice"
						>
							<PhoneOff />
						</Button>
					{:else}
						<Button
							variant="ghost"
							size="sm"
							class="text-muted-foreground max-sm:size-8 max-sm:p-0"
							onclick={joinVoice}
							disabled={!room || joiningVoice}
							loading={joiningVoice}
							title="Talk with everyone in this room"
						>
							<Mic />
							<span class="max-sm:sr-only">Join voice</span>
						</Button>
					{/if}
					{#if !roomGone}
						<Button
							variant="ghost"
							size="sm"
							class="text-muted-foreground max-sm:size-8 max-sm:p-0"
							onclick={invite}
							title="Invite with a link"
						>
							<Share2 />
							<span class="max-sm:sr-only">Invite</span>
						</Button>
					{/if}
					{#if (canPopOut || canBubble) && !roomGone}
						<Button
							variant="ghost"
							size="icon-sm"
							class="text-muted-foreground"
							onclick={canPopOut ? popOut : bubble}
							disabled={!room}
							title="Pop out chat"
							aria-label="Pop out chat"
						>
							<PictureInPicture2 />
						</Button>
					{/if}
					<AlwaysOnTopToggle variant="ghost" size="icon-sm" />
					<Button
						variant="ghost"
						size="sm"
						href="/"
						class="text-muted-foreground max-sm:size-8 max-sm:p-0"
						title="Leave"
					>
						<LogOut />
						<span class="max-sm:sr-only">Leave</span>
					</Button>
				</div>
			</header>
			{#if voiceList.length}
				<p
					class="flex flex-wrap items-center gap-x-5 gap-y-2 border-b px-4 py-2 text-sm text-muted-foreground"
					aria-label="{voiceList.length} in voice"
				>
					<span class="font-medium text-foreground">{voiceList.length} in voice</span>
					{#each voiceList as v, i (i)}
						<span
							class={[
								'-mx-1.5 -my-0.5 flex items-center gap-1 rounded-full px-1.5 py-0.5 transition-shadow',
								v.speaking && 'shadow-[0_0_8px] ring-2 shadow-emerald-500/60 ring-emerald-500'
							]}
							data-speaking={v.speaking || undefined}
						>
							{#if v.muted}<MicOff class="size-3.5" />{:else}<Mic
									class="size-3.5 text-emerald-500"
								/>{/if}
							{@render person(v.name)}<span class="sr-only"
								>{v.muted ? ' (muted)' : v.speaking ? ' (speaking)' : ' (in voice)'}</span
							>
						</span>
					{/each}
				</p>
			{/if}
		{/if}

		{#if roomGone}
			<p class="border-b bg-muted px-4 py-2 text-sm text-muted-foreground" role="alert">
				This room has closed. You can keep chatting, but nobody new can join, and you can't come
				back if you leave.
			</p>
		{/if}

		<MessageScroller.Provider autoScroll>
			<ScrollOnSend {sends} />
			<MessageScroller.Root class="min-h-0 flex-1">
				<MessageScroller.Viewport>
					<MessageScroller.Content
						class={['gap-1', overlay ? 'px-3 py-2' : 'px-4 py-6']}
						role="log"
						aria-live="polite"
					>
						{#if failed}
							<div class="m-auto flex max-w-xs flex-col items-center gap-3 text-center">
								<p class="text-sm text-muted-foreground">
									Something went wrong while joining. Check your connection and try again.
								</p>
								<Button variant="outline" size="sm" onclick={() => location.reload()}>
									<RotateCw />
									Try again
								</Button>
							</div>
						{:else}
							{@const list = room?.messages ?? []}
							{#each list as m, i (m.key)}
								{@const day = dayLabel(m.ts, list[i - 1]?.ts, today())}
								{@const first = !!day || startsGroup(list, i)}
								<div in:fly={enter} class={['flex flex-col', first && i > 0 && 'pt-4']}>
									{#if day}
										<p
											aria-live="off"
											class="self-center pb-3 text-xs font-medium text-muted-foreground"
										>
											{day}
										</p>
									{/if}
									<MessageScroller.Item messageId={m.key}>
										{@const marked = forMe(m)}
										<Message.Root
											align={m.mine ? 'end' : 'start'}
											class={[
												'rounded-xl transition-colors duration-500 motion-reduce:transition-none',
												flash === m.key && 'bg-emerald-500/20'
											]}
											data-mentions-me={marked || undefined}
											data-flash={flash === m.key || undefined}
										>
											<Message.Content class="gap-1">
												{#if first}
													<Message.Header class="gap-2">
														{#if !m.mine}
															{@render person(m.name, 'text-foreground/80', m.relayed)}
														{/if}
														<time
															class="font-normal tabular-nums"
															datetime={new Date(m.ts).toISOString()}
														>
															{timeFmt.format(m.ts)}
														</time>
														{#if m.relayed}<span>· earlier</span>{/if}
													</Message.Header>
												{/if}
												{#if m.re}
													<MessageQuote target={target(m)} onjump={highlight} />
												{/if}
												{#if marked}<span class="sr-only">For you:</span>{/if}
												<div
													class={[
														'group/msg relative flex items-center gap-1',
														m.mine && 'flex-row-reverse'
													]}
												>
													{#if m.image}
														<button
															type="button"
															{@attach openMenu(() => m)}
															onclick={() => (viewer = m.image?.url ?? null)}
															class={[
																'relative max-w-full overflow-hidden rounded-2xl bg-muted transition-opacity focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none [@media(hover:none)]:select-none [@media(hover:none)]:[-webkit-touch-callout:none]',
																marked && 'border-2 border-emerald-500'
															]}
															style:width="{fit(m.image.w, m.image.h)}px"
															style:aspect-ratio="{m.image.w} / {m.image.h}"
															aria-label="Open image{m.mine ? '' : ` from ${m.name}`}"
														>
															<img
																src={m.image.url}
																alt=""
																class={['size-full object-cover', m.pending && 'opacity-60']}
															/>
															{#if m.pending}
																<span
																	class="absolute right-2 bottom-2 flex size-6 items-center justify-center rounded-full bg-background/80"
																	title="Sending"
																>
																	<Spinner class="size-3.5" />
																</span>
															{/if}
														</button>
													{:else}
														<Bubble.Root
															variant={m.mine ? 'default' : 'muted'}
															class="[@media(hover:none)]:select-none [@media(hover:none)]:[-webkit-touch-callout:none]"
															{@attach openMenu(() => m)}
														>
															<Bubble.Content
																class={[
																	'rounded-2xl px-3.5 py-2 break-words whitespace-pre-wrap',
																	m.mine ? 'rounded-br-md' : 'rounded-bl-md',
																	marked && 'border-emerald-500'
																]}
															>
																<MessageText text={m.text} mentions />
															</Bubble.Content>
														</Bubble.Root>
													{/if}
													{#if !m.pending}
														<button
															type="button"
															onclick={() => reply(m)}
															class={action}
															aria-label="Reply to {m.mine
																? 'your message'
																: `message from ${m.name}`}"
															aria-live="off"
															title="Reply"
														>
															<Reply class="size-4" />
														</button>
														<button
															type="button"
															onclick={(e) => addReaction(m, e.currentTarget)}
															class={action}
															aria-label="Add reaction to {m.mine
																? 'your message'
																: `message from ${m.name}`}"
															aria-live="off"
															aria-haspopup="true"
															title="Add reaction"
														>
															<SmilePlus class="size-4" />
														</button>
													{/if}
												</div>
												{#if m.reactions}
													<!-- data-slot: Message.Content right-aligns it under my messages. -->
													<!-- aria-live off: don't read chips out as new log entries. -->
													<div
														data-slot="reactions"
														class="flex max-w-full flex-wrap gap-1"
														aria-live="off"
													>
														{#each REACTIONS as emoji (emoji)}
															{@const ids = m.reactions[emoji]}
															{#if ids}
																{@const mine = ids.includes('')}
																{@const label = `${emoji} reaction, ${ids.length}: ${who(ids)}`}
																<button
																	type="button"
																	onclick={() => room?.react(m.key, emoji as Reaction)}
																	class={[
																		'flex h-6 animate-in items-center gap-1 rounded-full border px-2 text-xs tabular-nums duration-200 zoom-in-50 focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none motion-reduce:animate-none',
																		mine ? 'border-primary/60 bg-primary/10 font-medium' : 'bg-card'
																	]}
																	aria-pressed={mine}
																	aria-label={label}
																	title={label}
																>
																	<span>{emoji}</span>{ids.length}
																</button>
															{/if}
														{/each}
													</div>
												{/if}
											</Message.Content>
										</Message.Root>
									</MessageScroller.Item>
								</div>
							{:else}
								<div
									class="m-auto flex max-w-xs flex-col items-center gap-3 text-center"
									in:fly={enter}
								>
									<span
										class="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground"
									>
										<MessagesSquare class="size-5" />
									</span>
									<div class="flex flex-col gap-1">
										<p class="font-medium">{roomGone ? 'No messages' : 'No messages yet'}</p>
										{#if !overlay && !roomGone}
											<p class="text-sm text-muted-foreground">
												Share <span class="font-mono text-foreground">{prettyCode}</span> so others can
												join. Messages go straight between browsers and aren't stored.
											</p>
										{/if}
									</div>
									{#if !overlay && !roomGone}
										<div class="flex flex-wrap justify-center gap-2">
											<Button size="sm" onclick={invite}>
												<Share2 />
												Invite
											</Button>
											<Button variant="outline" size="sm" onclick={copyCode}>
												{#if copied}<Check />{:else}<Copy />{/if}
												{copied ? 'Copied' : 'Copy code'}
											</Button>
										</div>
									{/if}
								</div>
							{/each}
						{/if}
					</MessageScroller.Content>
				</MessageScroller.Viewport>
				<MessageScroller.Button />
			</MessageScroller.Root>
		</MessageScroller.Provider>

		<!-- Always takes its line, so the messages don't move when someone starts typing. -->
		<p class="flex h-5 shrink-0 items-center gap-1.5 px-4 text-xs text-muted-foreground">
			{#if typing}
				<span class="flex gap-0.5" aria-hidden="true">
					{#each [0, 150, 300] as delay (delay)}
						<span
							class="size-1 animate-bounce rounded-full bg-muted-foreground motion-reduce:animate-none"
							style:animation-delay="{delay}ms"
						></span>
					{/each}
				</span>
				<span class="truncate">{typing}</span>
			{/if}
		</p>

		<div class="relative" data-composer {@attach composerHeight}>
			<!-- Floats over the messages, so opening it moves nothing. -->
			<div
				id="mention-list"
				role="listbox"
				aria-label="People to mention"
				class={[
					'absolute bottom-full left-3 z-10 mb-1 max-h-40 w-56 max-w-[calc(100%-1.5rem)] flex-col overflow-y-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-md',
					matches.length ? 'flex' : 'hidden'
				]}
			>
				{#each matches as name, i (i)}
					<button
						type="button"
						id="mention-{i}"
						role="option"
						tabindex="-1"
						aria-selected={i === chosen}
						class={[
							'shrink-0 truncate rounded-lg px-3 py-1.5 text-left text-sm',
							i === chosen && 'bg-muted font-medium'
						]}
						onpointerdown={(e) => e.preventDefault()}
						onclick={() => pick(name)}
					>
						{name}
					</button>
				{/each}
			</div>

			{#if replyTo}
				<div
					class={['flex items-center gap-2 pr-2 pl-4', overlay ? 'pt-1' : 'border-t pt-2']}
					data-reply-bar
				>
					<div class="min-w-0 flex-1 border-l-2 border-emerald-500 pl-2 text-xs">
						<p class="truncate font-medium">
							Replying to {replyTo.mine ? 'yourself' : replyTo.name}
							{#if replyTo.relayed}<span class="font-normal text-muted-foreground">· earlier</span
								>{/if}
						</p>
						<p class="truncate text-muted-foreground">
							{replyTo.image ? 'Photo' : replyTo.text.slice(0, 200)}
						</p>
					</div>
					<Button
						variant="ghost"
						size="icon-sm"
						class="shrink-0 rounded-full text-muted-foreground"
						onclick={() => {
							replyTo = undefined;
							composer?.focus();
						}}
						onkeydown={(e) => e.key === 'Escape' && (replyTo = undefined)}
						aria-label="Cancel reply"
						title="Cancel reply"
					>
						<X />
					</Button>
				</div>
			{/if}

			<form
				onsubmit={send}
				class={[
					'flex items-end gap-2',
					overlay ? 'p-2' : 'px-3 py-3',
					!overlay && !replyTo && 'border-t'
				]}
			>
				<input
					bind:this={fileInput}
					type="file"
					accept={IMAGE_TYPES.join(',')}
					multiple
					hidden
					onchange={(e) => {
						sendFiles([...(e.currentTarget.files ?? [])]);
						e.currentTarget.value = '';
					}}
				/>
				<Button
					variant="ghost"
					size="icon"
					class="size-10 shrink-0 rounded-full text-muted-foreground"
					disabled={!room}
					onclick={() => fileInput?.click()}
					aria-label="Attach image"
					title="Send an image or GIF"
				>
					<ImagePlus />
				</Button>
				<ComposerInput
					bind:ref={composer}
					bind:value={text}
					oninput={(e) => {
						room?.setTyping(!!e.currentTarget.value.trim());
						trackMention();
					}}
					onkeydown={onComposerKey}
					onkeyup={(e) => /^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(e.key) && trackMention()}
					onclick={trackMention}
					onblur={() => (mention = null)}
					role="combobox"
					aria-autocomplete="list"
					aria-expanded={matches.length > 0}
					aria-controls="mention-list"
					aria-activedescendant={matches.length ? `mention-${chosen}` : undefined}
					placeholder={room ? 'Message' : 'Connecting…'}
					aria-label="Message"
					autocomplete="off"
					maxlength={MAX_TEXT}
					disabled={!room}
					onpaste={onPaste}
				/>
				<Button
					type="submit"
					size="icon"
					class="size-10 rounded-full"
					onmousedown={(e) => e.preventDefault()}
					disabled={!room || !text.trim()}
					aria-label="Send"
					title="Send"
				>
					<SendHorizontal />
				</Button>
			</form>
		</div>

		{#if dragging}
			<div
				class="pointer-events-none absolute inset-2 flex items-center justify-center rounded-xl border-2 border-dashed border-foreground/20 bg-background/80 text-sm text-muted-foreground"
				transition:fade={{ duration: 120 }}
			>
				Drop an image to send it
			</div>
		{/if}
	</section>
</div>

<ReactionPicker bind:this={picker} />
<MessageMenu bind:this={menu} />
<PersonMenu bind:this={personMenu} />
<PeopleList bind:this={peopleList} {people} voices={micByName} />

{#if viewer}
	<!-- Full-size image viewer: click anywhere or press Escape to close. -->
	<button
		type="button"
		class="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/80 p-4"
		onclick={() => (viewer = null)}
		aria-label="Close image"
		transition:fade={{ duration: prefersReducedMotion.current ? 0 : 150 }}
	>
		<img src={viewer} alt="" class="max-h-full max-w-full rounded-lg object-contain" />
	</button>
{/if}
