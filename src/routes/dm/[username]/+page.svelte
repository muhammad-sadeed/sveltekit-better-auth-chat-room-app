<script lang="ts">
	import { errorMessage } from '#lib/errors.ts';
	import SsrBoundary from '#lib/components/ssr-boundary.svelte';
	import { onMount, tick } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { fade, fly } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { prefersReducedMotion } from 'svelte/motion';
	import { toast } from '@yusufceng1z/ding-svelte';
	import {
		ArrowLeft,
		Ban,
		EllipsisVertical,
		ImageOff,
		ImagePlus,
		MessagesSquare,
		Flag,
		Maximize2,
		PictureInPicture2,
		Reply,
		SendHorizontal,
		SmilePlus,
		Trash2,
		UserX,
		Phone,
		PhoneOff,
		X
	} from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { Button } from '#lib/components/ui/button/index.js';
	import ComposerInput from '#lib/components/composer-input.svelte';
	import MessageText from '#lib/components/message-text.svelte';
	import MessageAction from '#lib/components/message-action.svelte';
	import MessageMenu from '#lib/components/message-menu.svelte';
	import MessageQuote from '#lib/components/message-quote.svelte';
	import PhotoViewer from '#lib/components/photo-viewer.svelte';
	import ReactionChips from '#lib/components/reaction-chips.svelte';
	import ReactionPicker from '#lib/components/reaction-picker.svelte';
	import { longpress } from '#lib/longpress.ts';
	import { composerHeight } from '#lib/composer-height.ts';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import * as Bubble from '#lib/components/ui/bubble/index.js';
	import * as Message from '#lib/components/ui/message/index.js';
	import * as MessageScroller from '#lib/components/ui/message-scroller/index.js';
	import Avatar from '#lib/components/avatar.svelte';
	import ReportDialog from '#lib/components/report-dialog.svelte';
	import ChatBackdrop from '#lib/components/chat-backdrop.svelte';
	import AlwaysOnTopToggle from '#lib/components/always-on-top-toggle.svelte';
	import { deleteDm, dmOlder, dmThread, reactDm, sendDm } from '#lib/social.remote.ts';
	import { call } from '#lib/chat/call.svelte.ts';
	import { inbox, pollEvery } from '#lib/chat/inbox.svelte.ts';
	import { reloadOn503 } from '#lib/reload503.ts';
	import { play } from '#lib/sounds.ts';
	import { friendArrival } from '#lib/notify-pure.ts';
	import {
		DM_KEEP,
		PHOTO_KEEP,
		MAX_GIF,
		MAX_STILL,
		addOlder,
		joinThread,
		type DmHistory,
		type DmMessage
	} from '#lib/chat/dm.ts';
	import { fitWidth, prepareImage } from '#lib/chat/image.ts';
	import { IMAGE_TYPES, setReaction, type Reaction } from '#lib/chat/protocol.ts';
	import { dayLabel } from '#lib/chat/day.ts';
	import { today } from '#lib/chat/today.svelte.ts';
	import ScrollOnSend from '#lib/components/scroll-on-send.svelte';

	let { data } = $props();

	const MAX_TEXT = 4000;
	/** Unsent text per friend: this page is reused when switching between DMs. (Not an object: @constructor is a valid username.) */
	const drafts = new SvelteMap<string, string>();
	const text = $derived(drafts.get(data.username) ?? '');
	const unsent = $derived([...drafts].filter(([, t]) => t.trim()));
	let pendingSeq = $state(0);
	let sending = $state(0); // a failed send restores its draft: don't reload before it does
	let report: ReportDialog | undefined = $state();
	let canPopOut = $state(false);
	let canExpand = $state(false);

	// Desktop pop-out window: see-through, chat only (see electron/main.mjs `overlay:open-dm`).
	const overlay = page.url.searchParams.has('overlay');

	async function popOut() {
		await window.desktop?.overlay?.openDm?.(data.username);
	}

	async function expand() {
		await window.desktop?.overlay?.close([]);
	}

	// Poll while the tab is visible, and catch up right away when it comes back. Slow while the poke
	// inbox is connected (the friend's tab pokes on send; the root layout refreshes on that).
	onMount(() => {
		canPopOut = !overlay && !!window.desktop?.overlay?.openDm;
		canExpand = !!window.desktop?.overlay;
		if (overlay) document.documentElement.classList.add('overlay');
		const poll = () => {
			const thread = dmThread(data.username);
			const status = (thread.error as { status?: number } | undefined)?.status;
			// Not friends (404) or signed out (401) won't fix itself; other errors (network) might.
			if (document.visibilityState === 'visible' && status !== 404 && status !== 401)
				thread.refresh().catch(() => {});
		};
		const stopPoll = pollEvery(poll, 3000, 10_000);
		document.addEventListener('visibilitychange', poll);
		return () => {
			stopPoll();
			document.removeEventListener('visibilitychange', poll);
			document.documentElement.classList.remove('overlay');
		};
	});

	// This tab just marked the friend's messages read: poke them so their "Seen" shows now. Once per
	// marker (an optimistic send copies the field into a new value).
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- reading it must not re-run the effect
	const readPoked = new Map<string, number>(); // per username: the page is reused across DMs
	$effect(() => {
		const r = dmThread(data.username).current?.readPoke;
		if (r && r.at > (readPoked.get(data.username) ?? 0)) {
			readPoked.set(data.username, r.at);
			void inbox.poke(r.inbox, 'dm');
		}
	});

	// Pop when the friend's message lands in the open thread (the toast path skips this DM).
	let heard: { username: string; ts: number } | null = null;
	$effect(() => {
		const messages = dmThread(data.username).current?.messages;
		if (!messages) return;
		const next = friendArrival(
			heard,
			data.username,
			messages.filter((m) => !m.deleted)
		);
		heard = next.seen;
		if (next.fresh) play('message');
	});

	// Older messages. A poll only brings the newest page; it's joined with what scrolling up loaded.
	// Not state: written while rendering a fetched page. `pages` re-renders it after loadOlder.
	let history: DmHistory | null = null;
	let pages = $state(0);
	let loadingOlder = $state(false);
	let olderFailed = $state('');
	function join(thread: Awaited<ReturnType<typeof dmThread>>) {
		void pages;
		return (history = joinThread(history, thread.friend.username, thread));
	}

	async function loadOlder() {
		const first = history?.list[0];
		if (!history?.more || !first || loadingOlder) return;
		const { username } = history;
		loadingOlder = true;
		olderFailed = '';
		try {
			const page = await dmOlder({ username, before: { ts: first.ts, id: first.id } });
			history = addOlder(history, username, first.id, page);
		} catch {
			olderFailed = username;
		}
		pages++;
		await tick();
		await new Promise((r) => setTimeout(r, 100)); // still "loading" while screen readers see the rows
		loadingOlder = false;
	}

	/** Loads the next page a bit before the top of the list scrolls into view. */
	function nearTop(node: HTMLElement) {
		if (loadingOlder) return; // attached again once that's done
		const io = new IntersectionObserver(([e]) => e.isIntersecting && void loadOlder(), {
			root: node.closest('[data-slot=message-scroller-viewport]'),
			rootMargin: '600px 0px 0px'
		});
		io.observe(node);
		return () => io.disconnect();
	}

	/** Brings an answered message into the list, loading pages up to it. */
	async function loadUpTo(id: string) {
		const username = history?.username;
		const loaded = () => history?.list.some((m) => m.id === id);
		while (!loaded() && history?.more && history.username === username && !olderFailed) {
			await loadOlder();
			await new Promise((r) => setTimeout(r, 20));
		}
		return history?.username === username && !!loaded();
	}

	// Replies: only the id is sent; the quote is looked up here (or in what the server sent along).
	let replyTo: { username: string; id: string } | undefined = $state.raw();
	const find = (h: DmHistory, id?: string) => {
		const m = id ? (h.list.find((x) => x.id === id) ?? h.quoted.get(id)) : undefined;
		return m?.deleted ? undefined : m;
	};
	/** The message being answered, unless it was deleted meanwhile or belongs to another chat. */
	const replying = (h: DmHistory) =>
		replyTo?.username === h.username ? find(h, replyTo.id) : undefined;
	let composer: HTMLTextAreaElement | null = $state(null);
	function reply(m: DmMessage) {
		replyTo = { username: data.username, id: m.id };
		composer?.focus();
	}

	let flash = $state('');
	let flashTimer: ReturnType<typeof setTimeout> | undefined;
	function highlight(id: string) {
		clearTimeout(flashTimer);
		flash = id;
		flashTimer = setTimeout(() => (flash = ''), 1600);
	}

	/** Shows it right away; the server's refreshed thread replaces the placeholder when it lands. */
	async function deliver(
		to: string,
		body: { text: string } | { photo: { file: File; w: number; h: number } },
		re?: string,
		url?: string
	) {
		sending++;
		const optimistic: DmMessage = {
			id: `pending-${++pendingSeq}`,
			mine: true,
			ts: Date.now(),
			text: 'text' in body ? body.text : 'Photo',
			re,
			...('photo' in body && { photo: { id: null, w: body.photo.w, h: body.photo.h, url } })
		};
		try {
			const sent = await sendDm({ username: to, re, ...body }).updates(
				dmThread(to).withOverride((cur) => ({
					...cur,
					messages: [...cur.messages, optimistic]
				}))
			);
			if (sent.photo && url) previews.set(sent.photo, url);
			void inbox.poke(sent.inbox, 'dm');
		} finally {
			sending--;
		}
	}

	async function send(e: SubmitEvent) {
		e.preventDefault();
		const to = data.username;
		const t = text.trim();
		if (!t) return;
		const target = replyTo?.username === to ? replyTo : undefined;
		drafts.set(to, '');
		replyTo = undefined;
		try {
			await deliver(to, { text: t }, target?.id);
		} catch (err) {
			// Give the text back so it isn't lost.
			if (!drafts.get(to)) {
				drafts.set(to, t);
				replyTo ??= target;
			}
			toast.error(errorMessage(err, "Couldn't send that message"));
		}
	}

	// Photos: picked, pasted or dropped. Re-encoded here, stored by the server.
	let fileInput: HTMLInputElement | undefined = $state();
	let dragging = $state(false);
	let viewer: string | null = $state(null);
	/** Photo id → my own copy, so a photo I just sent isn't downloaded again. */
	const previews = new SvelteMap<string, string>();
	/** Messages whose photo didn't load; a tap tries again. */
	const broken = new SvelteSet<string>();
	const srcOf = (p: NonNullable<DmMessage['photo']>) =>
		p.url ?? (p.id ? (previews.get(p.id) ?? `/api/dm-photo/${p.id}`) : null);

	async function sendFiles(files: Iterable<File>) {
		const images = [...files].filter((f) => f.type.startsWith('image/'));
		if (!images.length) return;
		const to = data.username;
		// Taken once for the batch, so a reply picked during an upload is left alone.
		const target = replyTo?.username === to ? replyTo : undefined;
		replyTo = undefined;
		for (const [i, image] of images.entries()) {
			let url: string | undefined;
			try {
				const { bytes, type, w, h } = await prepareImage(image, { still: MAX_STILL, gif: MAX_GIF });
				const file = new File([bytes as BlobPart], 'photo', { type });
				url = URL.createObjectURL(file);
				await deliver(to, { photo: { file, w, h } }, i ? undefined : target?.id, url);
			} catch (err) {
				if (url) URL.revokeObjectURL(url);
				if (!i) replyTo ??= target;
				const fallback = err instanceof Error && !url ? err.message : "Couldn't send that photo";
				toast.error(errorMessage(err, fallback));
			}
		}
	}

	function onPaste(e: ClipboardEvent) {
		const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
		if (!files.length) return;
		e.preventDefault();
		void sendFiles(files);
	}

	onMount(() => () => {
		clearTimeout(flashTimer);
		for (const url of previews.values()) URL.revokeObjectURL(url);
	});

	async function react(m: DmMessage, emoji: Reaction, on = !m.reactions?.[emoji]?.includes('')) {
		const username = data.username;
		try {
			const { inbox: theirs } = await reactDm({ username, id: m.id, emoji, on }).updates(
				dmThread(username).withOverride((cur) => ({
					...cur,
					messages: cur.messages.map((x) =>
						x.id === m.id ? { ...x, reactions: setReaction(x.reactions, '', emoji, on) } : x
					)
				}))
			);
			void inbox.poke(theirs, 'dm');
		} catch (err) {
			toast.error(errorMessage(err, "Couldn't react to that message"));
		}
	}

	async function remove(m: DmMessage) {
		const username = data.username;
		try {
			const { inbox: theirs } = await deleteDm({ username, id: m.id }).updates(
				dmThread(username).withOverride((cur) => ({
					...cur,
					messages: cur.messages.map((x) =>
						x.id === m.id ? { id: x.id, mine: true, ts: x.ts, text: '', deleted: true } : x
					)
				}))
			);
			void inbox.poke(theirs, 'dm');
		} catch (err) {
			toast.error(errorMessage(err, "Couldn't delete that message"));
		}
	}

	let picker: ReactionPicker | undefined = $state();
	let menu: MessageMenu | undefined = $state();
	const flag = (m: DmMessage) =>
		report?.show({ kind: 'message', messageId: m.id, username: data.username });
	/** The confirm step: a one-item menu where the message is, not a dialog. */
	const askRemove = (node: HTMLElement, m: DmMessage, focus = false) =>
		menu?.open(node, {
			items: [
				{ label: 'Delete for both', icon: Trash2, run: () => void remove(m) },
				{ label: 'Keep', icon: X, run: () => {} }
			],
			focus
		});
	/** Takes a getter: reading the message here would re-attach, and cancel a press, on every poll. */
	function openMenu(get: () => DmMessage) {
		return longpress((node) => {
			const m = get();
			if (m.id.startsWith('pending-')) return;
			menu?.open(node, {
				react: (emoji) => void react(m, emoji),
				items: [{ label: 'Reply', icon: Reply, run: () => reply(m) }],
				copy: m.photo ? undefined : m.text,
				more: [
					m.mine
						? { label: 'Delete', icon: Trash2, run: () => askRemove(node, m) }
						: { label: 'Report', icon: Flag, run: () => flag(m) }
				]
			});
		});
	}

	type Msg = { mine: boolean; ts: number; re?: string };
	const GROUP_MS = 2 * 60 * 1000;
	/** Consecutive messages from the same sender within 2 minutes share one header. */
	function startsGroup(list: Msg[], i: number) {
		const prev = list[i - 1];
		return (
			!prev ||
			!!list[i].re || // a reply always says who wrote it
			prev.mine !== list[i].mine ||
			list[i].ts - prev.ts > GROUP_MS
		);
	}

	const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

	/** "Online", "Active 5m ago", … from the friend's last heartbeat. */
	function presence(f: { online: boolean; lastSeen: number | null }) {
		if (f.online) return 'Online';
		if (!f.lastSeen) return 'Offline';
		const min = Math.floor((Date.now() - f.lastSeen) / 60_000);
		if (min < 60) return `Active ${Math.max(min, 1)}m ago`;
		if (min < 24 * 60) return `Active ${Math.floor(min / 60)}h ago`;
		return `Active ${Math.floor(min / (24 * 60))}d ago`;
	}

	const enter = $derived({
		y: 6,
		duration: prefersReducedMotion.current ? 0 : 180,
		easing: cubicOut
	});
</script>

<svelte:head>
	<title>{dmThread(data.username).current?.friend.name ?? `@${data.username}`} · Burble</title>
</svelte:head>

{#if !overlay}
	<ChatBackdrop class="absolute inset-0 -z-10" />
{/if}

<div
	class={[
		'mx-auto flex h-[calc(100dvh-var(--call-bar-h,0px)-var(--banner-h,0px))] flex-col',
		overlay ? 'p-1 md:h-dvh' : 'max-w-3xl sm:p-4 md:h-full md:max-w-none md:p-0'
	]}
>
	<section
		aria-label="Direct messages"
		ondragover={(e) => {
			if (!composer || !e.dataTransfer?.types.includes('Files')) return;
			e.preventDefault();
			dragging = true;
		}}
		ondragleave={(e) => {
			if (!e.currentTarget.contains(e.relatedTarget as Node)) dragging = false;
		}}
		ondrop={(e) => {
			if (!dragging) return;
			e.preventDefault();
			dragging = false;
			void sendFiles(e.dataTransfer?.files ?? []);
		}}
		class={[
			'relative flex min-h-0 flex-1 animate-in flex-col overflow-hidden border-border duration-300 fade-in motion-reduce:animate-none',
			overlay
				? 'rounded-2xl border bg-background/75 shadow-lg'
				: 'bg-card slide-in-from-bottom-1 sm:rounded-2xl sm:border sm:shadow-sm md:rounded-none md:border-0 md:shadow-none'
		]}
	>
		<SsrBoundary>
			{#snippet pending()}
				<header class="flex items-center gap-3 border-b px-4 py-3">
					<Skeleton class="size-8 rounded-full" />
					<div class="flex flex-col gap-1.5">
						<Skeleton class="h-4 w-28" />
						<Skeleton class="h-3 w-20" />
					</div>
				</header>
				<div class="flex-1"></div>
			{/snippet}

			{#snippet failed(error)}
				{@const status = (error as { status?: number })?.status}
				{@const notFriends = status === 404}
				<div
					class="m-auto flex max-w-xs flex-col items-center gap-3 px-6 text-center"
					{@attach () => reloadOn503(status, sending > 0 || unsent.length > 0)}
				>
					<span
						class="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground"
					>
						<UserX class="size-5" />
					</span>
					<div class="flex flex-col gap-1">
						<p class="font-medium">
							{notFriends ? `You're not friends with @${data.username}` : "Couldn't load messages"}
						</p>
						<p class="text-sm text-muted-foreground">
							{notFriends
								? 'Add them from your friends list to send messages.'
								: 'Check your connection and try again.'}
						</p>
						<!-- The composer is gone with the thread: keep half-typed messages copyable. -->
						{#each unsent as [to, t] (to)}
							<p class="text-sm break-words whitespace-pre-wrap">Not sent to @{to}: {t}</p>
						{/each}
					</div>
					<Button variant="outline" size="sm" href="/friends">
						<ArrowLeft />
						Back to friends
					</Button>
				</div>
			{/snippet}

			{@const thread = await dmThread(data.username)}
			{@const view = join(thread)}
			{@const answering = replying(view)}

			{#if overlay}
				<!-- Frameless window: this bar is the drag handle. -->
				<header
					class="flex h-8 shrink-0 items-center justify-between gap-2 pr-1 pl-3 [-webkit-app-region:drag]"
				>
					<span class="flex min-w-0 items-center gap-2">
						<Avatar
							name={thread.friend.name}
							image={thread.friend.image}
							online={thread.friend.online}
							class="size-5 text-[10px]"
						/>
						<span class="truncate text-sm font-medium">{thread.friend.name}</span>
						<span class="truncate text-xs text-muted-foreground">{presence(thread.friend)}</span>
					</span>
					{#if canExpand}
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
				<header class="flex items-center gap-3 border-b px-4 py-3">
					<Button
						variant="ghost"
						size="icon-sm"
						href="/friends"
						class="text-muted-foreground md:hidden"
						aria-label="Back to friends"
						title="Back to friends"
					>
						<ArrowLeft />
					</Button>
					<Avatar
						name={thread.friend.name}
						image={thread.friend.image}
						online={thread.friend.online}
					/>
					<div class="flex min-w-0 flex-col">
						<span class="truncate text-base font-medium">{thread.friend.name}</span>
						<span class="truncate text-sm text-muted-foreground">
							@{thread.friend.username} · {presence(thread.friend)}
						</span>
					</div>
					<div class="ml-auto flex shrink-0 items-center gap-1">
						<Button
							variant="ghost"
							size="icon-sm"
							class="text-muted-foreground"
							onclick={() => call.start(thread.friend.username, thread.friend.name)}
							disabled={!!call.friend}
							title={call.friend?.username === thread.friend.username ? 'In call' : 'Call'}
							aria-label="Call {thread.friend.name}"
						>
							<Phone />
						</Button>
						{#if canPopOut}
							<Button
								variant="ghost"
								size="icon-sm"
								class="text-muted-foreground"
								onclick={popOut}
								title="Pop out chat"
								aria-label="Pop out chat"
							>
								<PictureInPicture2 />
							</Button>
						{/if}
						<AlwaysOnTopToggle variant="ghost" size="icon-sm" />
						<Button
							variant="ghost"
							size="icon-sm"
							class="text-muted-foreground"
							aria-label="More for @{thread.friend.username}"
							aria-haspopup="true"
							title="More"
							onclick={(e) => {
								const { username } = thread.friend;
								menu?.open(e.currentTarget, {
									label: `Options for @${username}`,
									items: [
										{
											label: 'Report',
											icon: Flag,
											run: () => report?.show({ kind: 'user', username })
										},
										{
											label: 'Block',
											icon: Ban,
											run: () => report?.show({ kind: 'block', username })
										}
									],
									focus: true
								});
							}}
						>
							<EllipsisVertical />
						</Button>
					</div>
				</header>
			{/if}

			{#if !overlay && thread.call?.incoming && call.friend?.username !== thread.friend.username}
				<div role="alert" class="flex items-center gap-2 border-b bg-muted/50 px-4 py-2 text-sm">
					<Phone class="size-4 shrink-0 animate-pulse text-emerald-600" />
					<span class="min-w-0 flex-1 truncate">{thread.friend.name} is calling</span>
					<Button
						size="sm"
						class="bg-emerald-600 text-white hover:bg-emerald-600/90"
						onclick={() => call.accept(thread.friend.username, thread.friend.name)}
					>
						<Phone />
						Accept
					</Button>
					<Button
						variant="destructive"
						size="sm"
						onclick={() => {
							call.decline(thread.friend.username);
							dmThread(data.username)
								.refresh()
								.catch(() => {});
						}}
					>
						<PhoneOff />
						Decline
					</Button>
				</div>
			{/if}

			<!-- Keyed: another chat opens at its newest message, wherever this one was scrolled to. -->
			{#key view.username}
				<MessageScroller.Provider autoScroll>
					<ScrollOnSend sends={pendingSeq} />
					<MessageScroller.Root class="min-h-0 flex-1">
						<MessageScroller.Viewport>
							{#if view.list.length}
								<!-- Above the list (and always this tall), so rows added under it don't move the page. -->
								<div
									class="flex h-10 items-center justify-center px-4 text-xs text-muted-foreground"
									data-older
								>
									{#if !view.more}
										{view.list.length >= DM_KEEP
											? `Only the last ${DM_KEEP.toLocaleString()} messages are kept`
											: `The start of your chat with ${thread.friend.name}`}
									{:else if olderFailed === view.username}
										<Button variant="ghost" size="sm" onclick={loadOlder}>
											Couldn't load older messages. Try again
										</Button>
									{:else}
										<span {@attach nearTop} class="flex size-4">
											{#if loadingOlder}<Spinner aria-label="Loading older messages" />{/if}
										</span>
									{/if}
								</div>
							{/if}
							<MessageScroller.Content
								class={[
									'gap-1',
									overlay ? 'px-3 py-2' : 'px-4 py-6',
									view.list.length && 'min-h-[calc(100%-2.5rem)] pt-0'
								]}
								role="log"
								aria-live={loadingOlder ? 'off' : 'polite'}
							>
								{@const list = view.list}
								{#each list as m, i (m.id)}
									<!-- The top row changes nothing about itself when older ones load above it. -->
									{@const top = i === 0 && view.more}
									{@const day = top ? null : dayLabel(m.ts, list[i - 1]?.ts, today())}
									{@const first = !!day || startsGroup(list, i)}
									{@const whose = m.mine ? 'your message' : `message from ${thread.friend.name}`}
									<!-- message id: what the scroller holds in place when older ones load above. -->
									<div
										in:fly={loadingOlder ? { duration: 0 } : enter}
										data-message-id={m.id}
										class={['flex flex-col', first && (i > 0 || top) && 'pt-4']}
									>
										{#if day}
											<p
												aria-live="off"
												class="self-center pb-3 text-xs font-medium text-muted-foreground"
											>
												{day}
											</p>
										{/if}
										<!-- Real heights: guessed ones would make a long history jump while scrolling. -->
										<MessageScroller.Item messageId={m.id} class="[content-visibility:visible]">
											<Message.Root
												align={m.mine ? 'end' : 'start'}
												class={[
													'rounded-xl transition-colors duration-500 motion-reduce:transition-none',
													flash === m.id && 'bg-emerald-500/20'
												]}
											>
												<Message.Content class="gap-1">
													{#if first}
														<Message.Header class="gap-2">
															{#if !m.mine}
																<span class="text-foreground/80">{thread.friend.name}</span>
															{/if}
															<time
																class="font-normal tabular-nums"
																datetime={new Date(m.ts).toISOString()}
															>
																{timeFmt.format(m.ts)}
															</time>
														</Message.Header>
													{/if}
													{#if m.re}
														{@const target = find(view, m.re)}
														<MessageQuote
															target={target && {
																key: target.id,
																mine: target.mine,
																name: thread.friend.name,
																text: target.text,
																image: target.photo
															}}
															load={loadUpTo}
															onjump={highlight}
														/>
													{/if}
													{#if m.deleted}
														<p
															data-slot="deleted"
															class="self-start rounded-2xl border border-dashed px-3.5 py-2 text-sm text-muted-foreground"
														>
															Message deleted
														</p>
													{:else}
														<div
															class={[
																'group/msg relative flex max-w-full items-center gap-1',
																m.mine && 'flex-row-reverse'
															]}
														>
															{#if m.photo}
																{@const src = srcOf(m.photo)}
																{@const pending = m.id.startsWith('pending-')}
																{#if src && !broken.has(m.id)}
																	<button
																		type="button"
																		{@attach openMenu(() => m)}
																		onclick={() => (viewer = src)}
																		class="relative max-w-full min-w-0 overflow-hidden rounded-2xl bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none [@media(hover:none)]:select-none [@media(hover:none)]:[-webkit-touch-callout:none]"
																		style:width="{fitWidth(m.photo.w, m.photo.h)}px"
																		style:aspect-ratio="{m.photo.w} / {m.photo.h}"
																		aria-label="Open photo{m.mine
																			? ''
																			: ` from ${thread.friend.name}`}"
																	>
																		<img
																			{src}
																			alt=""
																			loading="lazy"
																			class={['size-full object-cover', pending && 'opacity-60']}
																			onerror={() => broken.add(m.id)}
																		/>
																		{#if pending}
																			<span
																				class="absolute right-2 bottom-2 flex size-6 items-center justify-center rounded-full bg-background/80"
																				title="Sending"
																			>
																				<Spinner class="size-3.5" />
																			</span>
																		{/if}
																	</button>
																{:else if src}
																	<button
																		type="button"
																		{@attach openMenu(() => m)}
																		onclick={() => broken.delete(m.id)}
																		class="flex items-center gap-2 rounded-2xl border border-dashed px-3.5 py-2 text-left text-sm text-muted-foreground hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none"
																	>
																		<ImageOff class="size-4 shrink-0" />
																		Couldn't load this photo. Try again
																	</button>
																{:else}
																	<p
																		{@attach openMenu(() => m)}
																		class="flex items-center gap-2 rounded-2xl border border-dashed px-3.5 py-2 text-sm text-muted-foreground"
																	>
																		<ImageOff class="size-4 shrink-0" />
																		Photo no longer available
																	</p>
																{/if}
															{:else}
																<Bubble.Root
																	variant={m.mine ? 'default' : 'muted'}
																	class="[@media(hover:none)]:select-none [@media(hover:none)]:[-webkit-touch-callout:none]"
																	{@attach openMenu(() => m)}
																>
																	<Bubble.Content
																		class={[
																			'rounded-2xl px-3.5 py-2 break-words whitespace-pre-wrap',
																			m.mine ? 'rounded-br-md' : 'rounded-bl-md'
																		]}
																	>
																		<MessageText text={m.text} />
																	</Bubble.Content>
																</Bubble.Root>
															{/if}
															{#if !m.id.startsWith('pending-')}
																<MessageAction
																	onclick={() => reply(m)}
																	aria-label="Reply to {whose}"
																	title="Reply"
																>
																	<Reply class="size-4" />
																</MessageAction>
																<MessageAction
																	onclick={(e) =>
																		picker?.open(e.currentTarget, (emoji) => void react(m, emoji))}
																	aria-label="Add reaction to {whose}"
																	aria-haspopup="true"
																	title="Add reaction"
																>
																	<SmilePlus class="size-4" />
																</MessageAction>
																{#if m.mine}
																	<MessageAction
																		onclick={(e) => askRemove(e.currentTarget, m, true)}
																		aria-label="Delete message"
																		aria-haspopup="true"
																		title="Delete"
																	>
																		<Trash2 class="size-4" />
																	</MessageAction>
																{:else}
																	<MessageAction
																		onclick={() => flag(m)}
																		aria-label="Report message"
																		title="Report message"
																	>
																		<Flag class="size-4" />
																	</MessageAction>
																{/if}
															{/if}
														</div>
														{#if m.reactions}
															<ReactionChips
																reactions={m.reactions}
																name={() => thread.friend.name}
																onreact={(emoji, on) => void react(m, emoji, on)}
															/>
														{/if}
													{/if}
													{#if m.mine && !m.deleted && i === list.length - 1}
														<span data-slot="receipt" class="text-xs text-muted-foreground">
															{m.ts <= thread.seenUpTo ? 'Seen' : m.photo?.url ? 'Sending' : 'Sent'}
														</span>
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
											<p class="font-medium">No messages yet</p>
											<p class="text-sm text-muted-foreground">
												The last {DM_KEEP.toLocaleString()} messages and {PHOTO_KEEP} photos are kept.
											</p>
										</div>
									</div>
								{/each}
							</MessageScroller.Content>
						</MessageScroller.Viewport>
						<MessageScroller.Button />
					</MessageScroller.Root>
				</MessageScroller.Provider>
			{/key}

			<div data-composer {@attach composerHeight}>
				{#if answering}
					<div
						class={['flex items-center gap-2 pr-2 pl-4', overlay ? 'pt-1' : 'border-t pt-2']}
						data-reply-bar
					>
						<div class="min-w-0 flex-1 border-l-2 border-emerald-500 pl-2 text-xs">
							<p class="truncate font-medium">
								Replying to {answering.mine ? 'yourself' : thread.friend.name}
							</p>
							<p class="truncate text-muted-foreground">{answering.text.slice(0, 200)}</p>
						</div>
						<Button
							variant="ghost"
							size="icon-sm"
							class="shrink-0 rounded-full text-muted-foreground"
							onclick={() => {
								replyTo = undefined;
								composer?.focus();
							}}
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
						!overlay && !answering && 'border-t'
					]}
				>
					<input
						bind:this={fileInput}
						type="file"
						accept={IMAGE_TYPES.join(',')}
						multiple
						hidden
						onchange={(e) => {
							void sendFiles([...(e.currentTarget.files ?? [])]);
							e.currentTarget.value = '';
						}}
					/>
					<Button
						variant="ghost"
						size="icon"
						class="size-10 shrink-0 rounded-full text-muted-foreground"
						onclick={() => fileInput?.click()}
						aria-label="Attach photo"
						title="Send a photo or GIF"
					>
						<ImagePlus />
					</Button>
					<ComposerInput
						bind:ref={composer}
						bind:value={() => text, (v) => drafts.set(data.username, v)}
						onkeydown={(e) => {
							if (e.key !== 'Escape' || !answering) return;
							e.preventDefault();
							replyTo = undefined;
						}}
						onpaste={onPaste}
						placeholder="Message @{thread.friend.username}"
						aria-label="Message"
						autocomplete="off"
						maxlength={MAX_TEXT}
					/>
					<Button
						type="submit"
						size="icon"
						class="size-10 rounded-full"
						onmousedown={(e) => e.preventDefault()}
						disabled={!text.trim()}
						aria-label="Send"
						title="Send"
					>
						<SendHorizontal />
					</Button>
				</form>
			</div>
			<!-- The scroller hides its viewport until hydration scrolls it to the end. In the server HTML
			     (after the composer, so the layout is final), scroll to the newest message and show it right
			     away. Inline scripts don't run on client navigation, which keeps the hide. -->
			<!-- eslint-disable-next-line svelte/no-at-html-tags -- static string, no user data -->
			{@html '<script>(function(v){if(v){v.scrollTop=v.scrollHeight;v.style.visibility="visible"}})(document.querySelector("[data-slot=message-scroller-viewport]"))</' +
				'script>'}
		</SsrBoundary>

		{#if dragging}
			<div
				class="pointer-events-none absolute inset-2 flex items-center justify-center rounded-xl border-2 border-dashed border-foreground/20 bg-background/80 text-sm text-muted-foreground"
				transition:fade={{ duration: 120 }}
			>
				Drop a photo to send it
			</div>
		{/if}
	</section>
</div>

<ReportDialog bind:this={report} onblock={() => void goto(resolve('/friends'))} />
<MessageMenu bind:this={menu} />
<ReactionPicker bind:this={picker} />
<PhotoViewer bind:src={viewer} />
