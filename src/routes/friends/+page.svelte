<script lang="ts">
	import { errorMessage } from '#lib/errors.ts';
	import { ENDED_DAYS, badge } from '#lib/chat/dm.ts';
	import SsrBoundary from '#lib/components/ssr-boundary.svelte';
	import {
		ArrowLeft,
		Ban,
		Check,
		EllipsisVertical,
		Flag,
		MessageSquare,
		UserMinus,
		UserPlus,
		X
	} from '@lucide/svelte';
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { inbox } from '#lib/chat/inbox.svelte.ts';
	import { toast } from '@yusufceng1z/ding-svelte';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import Avatar from '#lib/components/avatar.svelte';
	import MessageMenu from '#lib/components/message-menu.svelte';
	import ReportDialog from '#lib/components/report-dialog.svelte';
	import ChatBackdrop from '#lib/components/chat-backdrop.svelte';
	import AlwaysOnTopToggle from '#lib/components/always-on-top-toggle.svelte';
	import {
		myUsername,
		setUsername,
		friends,
		recentlyEnded,
		addFriend,
		respondFriend,
		removeFriend
	} from '#lib/social.remote.ts';

	type Person = { username: string; name: string };
	const accept = (p: Person) =>
		run(respondFriend({ username: p.username, accept: true }), (r) => {
			void inbox.poke(r?.inbox, 'friend'); // the requester's tab shows "accepted" at once
			toast.success(`You're now friends with ${p.name}`, {
				duration: 8000,
				action: {
					label: 'Message',
					onClick: () => void goto(resolve('/dm/[username]', { username: p.username }))
				}
			});
		});
	const decline = (p: Person) =>
		run(respondFriend({ username: p.username, accept: false }), () =>
			toast.success('Request declined', {
				duration: 8000,
				action: {
					label: 'Block',
					onClick: () => void report?.show({ kind: 'block', username: p.username })
				}
			})
		);
	const cancel = (p: Person) =>
		run(respondFriend({ username: p.username, accept: false }), () =>
			toast.success('Request cancelled')
		);
	const remove = (p: Person) =>
		run(removeFriend(p.username), () => toast.success(`Removed ${p.name} from friends`));

	let report: ReportDialog | undefined = $state();
	let menu: MessageMenu | undefined = $state();
	const more = (button: HTMLElement, { username, name }: Person) =>
		menu?.open(button, {
			label: `Options for @${username}`,
			items: [
				{
					label: 'Remove friend',
					icon: UserMinus,
					run: () =>
						confirm(
							`Remove @${username}? Your chat disappears for both of you. We keep it hidden for up to ${ENDED_DAYS} days in case one of you reports it.`
						) && remove({ username, name })
				},
				{ label: 'Report', icon: Flag, run: () => report?.show({ kind: 'user', username }) },
				{ label: 'Block', icon: Ban, run: () => report?.show({ kind: 'block', username }) }
			],
			focus: true
		});

	// New messages and requests show up without a reload (no push channel; poll while visible).
	onMount(() => {
		const poll = () => {
			if (document.visibilityState === 'visible')
				for (const q of [friends(), recentlyEnded()]) q.refresh().catch(() => {});
		};
		const timer = setInterval(poll, 10_000);
		document.addEventListener('visibilitychange', poll);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', poll);
		};
	});

	/** Runs a command, showing its error as a toast instead of the error page. `done` runs on success. */
	async function run<T>(p: Promise<T>, done?: (r: T) => void) {
		try {
			done?.(await p);
		} catch (e) {
			toast.error(errorMessage(e));
		}
	}
</script>

<svelte:head><title>Friends · Burble</title></svelte:head>

<ChatBackdrop class="absolute inset-0 -z-10" />

{#snippet person(p: { username: string; name: string; image?: string | null; online?: boolean })}
	<Avatar name={p.name} image={p.image} online={p.online} />
	<span class="flex min-w-0 flex-1 flex-col">
		<span class="truncate text-sm font-medium">{p.name}</span>
		<span class="truncate text-xs text-muted-foreground">@{p.username}</span>
	</span>
{/snippet}

<main
	class="mx-auto flex w-full max-w-xl animate-in flex-col gap-6 px-6 py-10 duration-300 fill-mode-both fade-in slide-in-from-bottom-1 motion-reduce:animate-none max-md:pb-[calc(var(--nav-h)+2.5rem+env(safe-area-inset-bottom))]"
>
	<div class="flex items-center gap-3">
		<Button
			variant="ghost"
			size="icon-sm"
			class="max-md:hidden"
			href="/"
			aria-label="Back"
			title="Back"
		>
			<ArrowLeft />
		</Button>
		<h1 class="text-2xl font-semibold tracking-tight">Friends</h1>
		<div class="ml-auto"><AlwaysOnTopToggle variant="ghost" size="icon-sm" /></div>
	</div>

	<SsrBoundary>
		{#snippet pending()}
			<Skeleton class="h-40 w-full rounded-xl" />
		{/snippet}

		{@const me = await myUsername()}

		{#if !me}
			<Card.Root>
				<form {...setUsername} class="flex flex-col gap-6">
					<Card.Header>
						<Card.Title>Pick a username</Card.Title>
						<Card.Description>Friends add you by it. 3–20 letters, numbers or _</Card.Description>
					</Card.Header>
					<Card.Content class="grid gap-2">
						<Label for="username">Username</Label>
						<Input
							{...setUsername.fields.username.as('text')}
							id="username"
							autocomplete="off"
							maxlength={21}
							required
						/>
						{#each setUsername.fields.username.issues() ?? [] as issue (issue.message)}
							<p class="text-sm text-destructive">{issue.message}</p>
						{/each}
					</Card.Content>
					<Card.Footer>
						<Button type="submit" class="w-full" loading={setUsername.pending > 0}>Save</Button>
					</Card.Footer>
				</form>
			</Card.Root>
		{:else}
			{@const list = await friends()}
			{@const ended = await recentlyEnded()}
			<p class="-mt-4 text-sm text-muted-foreground">
				You're <span class="font-medium text-foreground">@{me}</span>
			</p>

			<Card.Root>
				<form
					{...addFriend.enhance(async ({ element, submit }) => {
						const to = addFriend.fields.username.value();
						let ok = false;
						try {
							ok = await submit();
						} catch (e) {
							toast.error(errorMessage(e));
						}
						if (!ok) return;
						toast.success(
							addFriend.result?.ok === 'Request sent'
								? `Friend request sent to @${to}`
								: `You're now friends with @${to}`
						);
						await tick(); // the default enhance behavior: clear the input
						if (element.isConnected) HTMLFormElement.prototype.reset.call(element);
					})}
					class="flex flex-col gap-3 px-6"
				>
					<Label for="add">Add a friend</Label>
					<div class="flex gap-2">
						<Input
							{...addFriend.fields.username.as('text')}
							id="add"
							placeholder="username"
							autocomplete="off"
							maxlength={21}
							required
						/>
						<Button type="submit" loading={addFriend.pending > 0}>
							<UserPlus />
							Add
						</Button>
					</div>
					{#each addFriend.fields.username.issues() ?? [] as issue (issue.message)}
						<p class="text-sm text-destructive">{issue.message}</p>
					{/each}
				</form>
			</Card.Root>

			{#if list.incoming.length}
				<section class="flex flex-col gap-2">
					<h2 class="text-sm font-medium text-muted-foreground">Requests</h2>
					{#each list.incoming as p (p.username)}
						<div class="flex items-center gap-3 rounded-xl border bg-card px-4 py-3">
							{@render person(p)}
							<Button size="sm" onclick={() => accept(p)}>
								<Check />
								Accept
							</Button>
							<Button
								size="icon-sm"
								variant="ghost"
								aria-label="Decline"
								title="Decline"
								onclick={() => decline(p)}
							>
								<X />
							</Button>
						</div>
					{/each}
				</section>
			{/if}

			<section class="flex flex-col gap-2">
				<h2 class="text-sm font-medium text-muted-foreground">Friends</h2>
				{#each list.friends as p (p.username)}
					<div
						class={[
							'flex items-center gap-3 rounded-xl border px-4 py-3 transition-colors',
							p.unread ? 'border-primary/40 bg-card' : 'bg-card'
						]}
					>
						{@render person(p)}
						{#if p.unread}
							<span
								class="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground tabular-nums"
								title="{p.unread} unread"
							>
								{badge(p.unread)}
								<span class="sr-only">unread messages</span>
							</span>
						{/if}
						<Button
							size="sm"
							variant={p.unread ? 'default' : 'outline'}
							class="max-md:size-8 max-md:p-0"
							href="/dm/{p.username}"
							title="Message"
						>
							<MessageSquare />
							<span class="max-md:sr-only">Message</span>
						</Button>
						<Button
							size="icon-sm"
							variant="ghost"
							class="text-muted-foreground"
							aria-label="More for @{p.username}"
							aria-haspopup="true"
							title="More"
							onclick={(e) => more(e.currentTarget, p)}
						>
							<EllipsisVertical />
						</Button>
					</div>
				{:else}
					<p class="text-sm text-muted-foreground">
						No friends yet. Add someone by their username.
					</p>
				{/each}
			</section>

			{#if list.outgoing.length}
				<section class="flex flex-col gap-2">
					<h2 class="text-sm font-medium text-muted-foreground">Sent</h2>
					{#each list.outgoing as p (p.username)}
						<div class="flex items-center gap-3 rounded-xl border bg-card px-4 py-3">
							{@render person(p)}
							<Button
								size="sm"
								variant="ghost"
								class="text-muted-foreground"
								onclick={() => cancel(p)}
							>
								Cancel
							</Button>
						</div>
					{/each}
				</section>
			{/if}

			{#if ended.length}
				<section class="flex flex-col gap-2">
					<h2 class="text-sm font-medium text-muted-foreground">Recently ended chats</h2>
					{#each ended as p (p.id)}
						<div class="flex items-center gap-3 rounded-xl border bg-card px-4 py-3">
							{@render person(p)}
							<Button
								size="sm"
								variant="ghost"
								class="text-muted-foreground"
								aria-label="Report @{p.username}"
								onclick={() => report?.show({ kind: 'user', username: p.username, id: p.id })}
							>
								<Flag />
								Report
							</Button>
						</div>
					{/each}
					<p class="text-xs text-muted-foreground">
						Listed for {ENDED_DAYS} days, so you can still report someone
					</p>
				</section>
			{/if}
		{/if}
	</SsrBoundary>
</main>

<ReportDialog bind:this={report} />
<MessageMenu bind:this={menu} />
