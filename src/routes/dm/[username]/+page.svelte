<script lang="ts">
	import { errorMessage } from '#lib/errors.ts';
	import SsrBoundary from '#lib/components/ssr-boundary.svelte';
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { fly } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { prefersReducedMotion } from 'svelte/motion';
	import { toast } from '@yusufceng1z/ding-svelte';
	import {
		ArrowLeft,
		MessagesSquare,
		Flag,
		Maximize2,
		PictureInPicture2,
		SendHorizontal,
		UserX,
		Phone,
		PhoneOff
	} from '@lucide/svelte';
	import { page } from '$app/state';
	import { Button } from '#lib/components/ui/button/index.js';
	import ComposerInput from '#lib/components/composer-input.svelte';
	import MessageText from '#lib/components/message-text.svelte';
	import MessageMenu from '#lib/components/message-menu.svelte';
	import { longpress } from '#lib/longpress.ts';
	import { composerHeight } from '#lib/composer-height.ts';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import * as Bubble from '#lib/components/ui/bubble/index.js';
	import * as Message from '#lib/components/ui/message/index.js';
	import * as MessageScroller from '#lib/components/ui/message-scroller/index.js';
	import Avatar from '#lib/components/avatar.svelte';
	import ReportDialog from '#lib/components/report-dialog.svelte';
	import ChatBackdrop from '#lib/components/chat-backdrop.svelte';
	import AlwaysOnTopToggle from '#lib/components/always-on-top-toggle.svelte';
	import { dmThread, sendDm } from '#lib/social.remote.ts';
	import { call } from '#lib/chat/call.svelte.ts';
	import { inbox, pollEvery } from '#lib/chat/inbox.svelte.ts';
	import { reloadOn503 } from '#lib/reload503.ts';
	import { play } from '#lib/sounds.ts';
	import { friendArrival } from '#lib/notify-pure.ts';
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
		const next = friendArrival(heard, data.username, messages);
		heard = next.seen;
		if (next.fresh) play('message');
	});

	async function send(e: SubmitEvent) {
		e.preventDefault();
		const to = data.username;
		const t = text.trim();
		if (!t) return;
		// Show it right away; the server's refreshed thread replaces the placeholder when it lands.
		drafts.set(to, '');
		sending++;
		const optimistic = { id: `pending-${++pendingSeq}`, mine: true, text: t, ts: Date.now() };
		try {
			const sent = await sendDm({ username: to, text: t }).updates(
				dmThread(to).withOverride((cur) => ({
					...cur,
					messages: [...cur.messages, optimistic]
				}))
			);
			void inbox.poke(sent.inbox, 'dm');
		} catch (err) {
			if (!drafts.get(to)) drafts.set(to, t); // give the text back so it isn't lost
			toast.error(errorMessage(err, "Couldn't send that message"));
		} finally {
			sending--;
		}
	}

	let menu: MessageMenu | undefined = $state();
	/** Takes a getter: reading the message here would re-attach, and cancel a press, on every poll. */
	function openMenu(get: () => { id: string; mine: boolean; text: string }) {
		return longpress((node) => {
			const m = get();
			const username = data.username;
			if (m.id.startsWith('pending-')) return;
			const flag = () => report?.show({ kind: 'message', messageId: m.id, username });
			menu?.open(node, {
				copy: m.text,
				items: m.mine ? [] : [{ label: 'Report', icon: Flag, run: flag }]
			});
		});
	}

	type Msg = { mine: boolean; ts: number };
	const GROUP_MS = 2 * 60 * 1000;
	/** Consecutive messages from the same sender within 2 minutes share one header. */
	function startsGroup(list: Msg[], i: number) {
		const prev = list[i - 1];
		return !prev || prev.mine !== list[i].mine || list[i].ts - prev.ts > GROUP_MS;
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
							aria-label="Report @{thread.friend.username}"
							title="Report user"
							onclick={() => report?.show({ kind: 'user', username: thread.friend.username })}
						>
							<Flag />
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

			<MessageScroller.Provider autoScroll>
				<ScrollOnSend sends={pendingSeq} />
				<MessageScroller.Root class="min-h-0 flex-1">
					<MessageScroller.Viewport>
						<MessageScroller.Content
							class={['gap-1', overlay ? 'px-3 py-2' : 'px-4 py-6']}
							role="log"
							aria-live="polite"
						>
							{@const list = thread.messages}
							{#each list as m, i (m.id)}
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
									<MessageScroller.Item messageId={m.id}>
										<Message.Root align={m.mine ? 'end' : 'start'}>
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
												<div
													class={[
														'group/msg relative flex max-w-[80%] items-center gap-1',
														m.mine && 'self-end'
													]}
												>
													<Bubble.Root
														variant={m.mine ? 'default' : 'muted'}
														class="max-w-full min-w-0 [@media(hover:none)]:select-none [@media(hover:none)]:[-webkit-touch-callout:none]"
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
													{#if !m.mine && !m.id.startsWith('pending-')}
														<button
															type="button"
															aria-label="Report message"
															title="Report message"
															class="rounded p-1 text-muted-foreground/60 transition-opacity outline-none hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 sm:opacity-0 sm:group-hover/msg:opacity-100 [@media(hover:none)]:[&:not(:focus-visible)]:sr-only"
															onclick={() =>
																report?.show({
																	kind: 'message',
																	messageId: m.id,
																	username: thread.friend.username
																})}
														>
															<Flag class="size-3.5" />
														</button>
													{/if}
												</div>
												{#if m.mine && i === list.length - 1}
													<span class="self-end text-xs text-muted-foreground">
														{m.ts <= thread.seenUpTo ? 'Seen' : 'Sent'}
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
										<p class="text-sm text-muted-foreground">Only the last 20 messages are kept.</p>
									</div>
								</div>
							{/each}
						</MessageScroller.Content>
					</MessageScroller.Viewport>
					<MessageScroller.Button />
				</MessageScroller.Root>
			</MessageScroller.Provider>

			<form
				onsubmit={send}
				data-composer
				{@attach composerHeight}
				class={['flex items-end gap-2', overlay ? 'p-2' : 'border-t px-3 py-3']}
			>
				<ComposerInput
					bind:value={() => text, (v) => drafts.set(data.username, v)}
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
			<!-- The scroller hides its viewport until hydration scrolls it to the end. In the server HTML
			     (after the composer, so the layout is final), scroll to the newest message and show it right
			     away. Inline scripts don't run on client navigation, which keeps the hide. -->
			<!-- eslint-disable-next-line svelte/no-at-html-tags -- static string, no user data -->
			{@html '<script>(function(v){if(v){v.scrollTop=v.scrollHeight;v.style.visibility="visible"}})(document.querySelector("[data-slot=message-scroller-viewport]"))</' +
				'script>'}
		</SsrBoundary>
	</section>
</div>

<ReportDialog bind:this={report} />
<MessageMenu bind:this={menu} />
