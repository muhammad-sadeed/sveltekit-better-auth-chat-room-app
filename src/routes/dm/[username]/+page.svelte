<script lang="ts">
	import { onMount } from 'svelte';
	import { fly } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { prefersReducedMotion } from 'svelte/motion';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { ArrowLeft, MessagesSquare, Flag, SendHorizontal, UserX } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import * as Bubble from '#lib/components/ui/bubble/index.js';
	import * as Message from '#lib/components/ui/message/index.js';
	import * as MessageScroller from '#lib/components/ui/message-scroller/index.js';
	import Avatar from '#lib/components/avatar.svelte';
	import ReportDialog from '#lib/components/report-dialog.svelte';
	import ChatBackdrop from '#lib/components/chat-backdrop.svelte';
	import { dmThread, sendDm } from '#lib/social.remote.ts';

	let { data } = $props();

	const MAX_TEXT = 4000;
	let text = $state('');
	let pendingSeq = 0;
	let report: ReportDialog | undefined = $state();

	// No push channel: poll while the tab is visible, and catch up right away when it comes back.
	onMount(() => {
		const poll = () => {
			const thread = dmThread(data.username);
			const status = (thread.error as { status?: number } | undefined)?.status;
			// Not friends (404) or signed out (401) won't fix itself; other errors (network) might.
			if (document.visibilityState === 'visible' && status !== 404 && status !== 401)
				thread.refresh().catch(() => {});
		};
		const timer = setInterval(poll, 3000);
		document.addEventListener('visibilitychange', poll);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', poll);
		};
	});

	async function send(e: SubmitEvent) {
		e.preventDefault();
		const t = text.trim();
		if (!t) return;
		// Show it right away; the server's refreshed thread replaces the placeholder when it lands.
		text = '';
		const optimistic = { id: `pending-${++pendingSeq}`, mine: true, text: t, ts: Date.now() };
		try {
			await sendDm({ username: data.username, text: t }).updates(
				dmThread(data.username).withOverride((cur) => ({
					...cur,
					messages: [...cur.messages, optimistic]
				}))
			);
		} catch (err) {
			if (!text) text = t; // give the text back so it isn't lost
			toast.error(
				(err as { body?: { message?: string } })?.body?.message ?? "Couldn't send that message"
			);
		}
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
	<title>{dmThread(data.username).current?.friend.name ?? `@${data.username}`} · P2P Chat</title>
</svelte:head>

<ChatBackdrop class="absolute inset-0 -z-10" />

<div class="mx-auto flex h-dvh max-w-3xl flex-col sm:p-4">
	<section
		aria-label="Direct messages"
		class="relative flex min-h-0 flex-1 animate-in flex-col overflow-hidden border-border bg-card duration-300 fade-in slide-in-from-bottom-1 motion-reduce:animate-none sm:rounded-2xl sm:border sm:shadow-sm"
	>
		<svelte:boundary>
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
				{@const notFriends = (error as { status?: number })?.status === 404}
				<div class="m-auto flex max-w-xs flex-col items-center gap-3 px-6 text-center">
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
					</div>
					<Button variant="outline" size="sm" href="/friends">
						<ArrowLeft />
						Back to friends
					</Button>
				</div>
			{/snippet}

			{@const thread = await dmThread(data.username)}

			<header class="flex items-center gap-3 border-b px-4 py-3">
				<Button
					variant="ghost"
					size="icon-sm"
					href="/friends"
					class="text-muted-foreground"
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
				<Button
					variant="ghost"
					size="icon-sm"
					class="ml-auto text-muted-foreground"
					aria-label="Report @{thread.friend.username}"
					title="Report user"
					onclick={() => report?.show({ kind: 'user', username: thread.friend.username })}
				>
					<Flag />
				</Button>
			</header>

			<MessageScroller.Provider autoScroll>
				<MessageScroller.Root class="min-h-0 flex-1">
					<MessageScroller.Viewport>
						<MessageScroller.Content class="gap-1 px-4 py-6" role="log" aria-live="polite">
							{@const list = thread.messages}
							{#each list as m, i (m.id)}
								{@const first = startsGroup(list, i)}
								<div in:fly={enter} class={first && i > 0 ? 'pt-4' : ''}>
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
												<div class="group/msg flex items-center gap-1">
													<Bubble.Root variant={m.mine ? 'default' : 'muted'}>
														<Bubble.Content
															class="rounded-2xl px-3.5 py-2 break-words whitespace-pre-wrap"
														>
															{m.text}
														</Bubble.Content>
													</Bubble.Root>
													{#if !m.mine && !m.id.startsWith('pending-')}
														<button
															type="button"
															aria-label="Report message"
															title="Report message"
															class="rounded p-1 text-muted-foreground/60 transition-opacity outline-none hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 sm:opacity-0 sm:group-hover/msg:opacity-100"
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

			<form onsubmit={send} class="flex items-center gap-2 border-t px-3 py-3">
				<Input
					bind:value={text}
					placeholder="Message @{thread.friend.username}"
					aria-label="Message"
					autocomplete="off"
					maxlength={MAX_TEXT}
					class="h-10"
				/>
				<Button
					type="submit"
					size="icon"
					class="size-10 rounded-full"
					disabled={!text.trim()}
					aria-label="Send"
					title="Send"
				>
					<SendHorizontal />
				</Button>
			</form>
		</svelte:boundary>
	</section>
</div>

<ReportDialog bind:this={report} />
