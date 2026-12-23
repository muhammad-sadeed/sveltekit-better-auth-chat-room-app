<script lang="ts">
	import SsrBoundary from '#lib/components/ssr-boundary.svelte';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { getUser } from '#lib/auth.remote.ts';
	import { createRoom, joinRoom } from '#lib/rooms.remote.ts';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import Avatar from '#lib/components/avatar.svelte';
	import AlwaysOnTopToggle from '#lib/components/always-on-top-toggle.svelte';
	import { LogOut, Plus, LogIn, Shield, Users } from '@lucide/svelte';
	import Logo from '#lib/components/logo.svelte';
	import SignOut from '#lib/components/sign-out.svelte';
	import { friends } from '#lib/social.remote.ts';
	import RecentChats from '#lib/components/recent-chats.svelte';
	import RejoinRoom from '#lib/components/rejoin-room.svelte';
	import PushPrompt from '#lib/components/push-prompt.svelte';
	import ChatBackdrop from '#lib/components/chat-backdrop.svelte';
	import ToggleTheme from '#lib/components/ui/theme-toggle/Toggle.svelte';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { MediaQuery } from 'svelte/reactivity';

	let { data } = $props();

	// Keep unread counts and previews fresh while the tab is visible. On desktop the sidebar polls instead.
	const desktop = new MediaQuery('(min-width: 768px)');
	$effect(() => {
		if (desktop.current) return;
		const poll = () => {
			if (document.visibilityState === 'visible')
				friends()
					.refresh()
					.catch(() => {});
		};
		const timer = setInterval(poll, 10_000);
		document.addEventListener('visibilitychange', poll);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', poll);
		};
	});

	// Android widget deep links: /?action=create | /?action=join. Handled once, then dropped from the URL.
	let createForm: HTMLFormElement | undefined = $state();
	let codeInput: HTMLInputElement | null = $state(null);
	let action = page.url.searchParams.get('action');
	$effect(() => {
		const el = action === 'create' ? createForm : action === 'join' ? codeInput : undefined;
		if (!el) return;
		action = null;
		replaceState(resolve('/'), page.state);
		if (el instanceof HTMLFormElement) el.requestSubmit();
		else el.focus();
	});
</script>

<svelte:head><title>Burble</title></svelte:head>

<ChatBackdrop class="absolute inset-0 -z-10" />

<SsrBoundary>
	{#snippet pending()}
		<div
			class="flex min-h-screen flex-col max-md:pb-[calc(var(--nav-h)+1px+env(safe-area-inset-bottom))]"
		>
			<header class="flex items-center justify-between border-b px-6 py-3 max-md:border-b-0">
				<div class="flex items-center gap-2 max-md:h-10">
					<Skeleton class="size-5 rounded-md" />
					<Skeleton class="h-4 w-20" />
				</div>
				<div class="flex items-center gap-3 max-md:hidden">
					<Skeleton class="size-8 rounded-full" />
					<Skeleton class="hidden h-4 w-16 sm:block" />
					<Skeleton class="h-8 w-24 rounded-full" />
				</div>
			</header>

			<main class="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-8 px-6 py-12">
				<div class="space-y-3">
					<Skeleton class="h-8 w-72 max-w-full" />
					<Skeleton class="h-5 w-96 max-w-full" />
				</div>

				<div class="grid gap-4 md:grid-cols-2">
					<Card.Root>
						<Card.Header>
							<Skeleton class="h-5 w-32" />
							<Skeleton class="h-4 w-56 max-w-full" />
						</Card.Header>
						<Card.Footer class="mt-auto">
							<Skeleton class="h-9 w-full rounded-full" />
						</Card.Footer>
					</Card.Root>

					<Card.Root>
						<Card.Header>
							<Skeleton class="h-5 w-28" />
							<Skeleton class="h-4 w-48 max-w-full" />
						</Card.Header>
						<Card.Content class="grid gap-2">
							<Skeleton class="h-4 w-20" />
							<Skeleton class="h-9 w-full rounded-full" />
						</Card.Content>
						<Card.Footer class="mt-auto">
							<Skeleton class="h-9 w-full rounded-full" />
						</Card.Footer>
					</Card.Root>
				</div>
			</main>
		</div>
	{/snippet}

	<div
		class="flex min-h-screen flex-col max-md:pb-[calc(var(--nav-h)+1px+env(safe-area-inset-bottom))]"
	>
		<header class="flex items-center justify-center gap-2 px-6 py-3">
			<!-- Phones navigate with the bottom bar, so just the brand (and Admin) up here. -->
			<a
				href={resolve('/')}
				aria-label="burble home"
				class="mr-auto flex h-10 items-center rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/30 md:hidden"
				><Logo wordmark /></a
			>
			<div class="md:hidden"><AlwaysOnTopToggle /></div>
			<nav
				class="flex h-14 w-96 min-w-0 items-center justify-between gap-2 rounded-2xl border bg-background px-5 shadow-sm max-md:hidden"
			>
				<a
					href={resolve('/')}
					aria-label="burble home"
					class="flex size-9 items-center justify-center rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
					><Logo class="block size-5" /></a
				>

				<a
					href={resolve('/settings')}
					aria-label="Settings"
					title="Settings"
					class="flex min-w-0 items-center gap-2.5 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
				>
					<Avatar name={(await getUser()).name} image={(await getUser()).image} class="size-7" />
					<span class="truncate text-sm font-medium">{(await getUser()).name}</span>
				</a>

				<div class="flex items-center gap-2">
					<ToggleTheme />
					<AlwaysOnTopToggle />
					<Button
						href="/friends"
						aria-label="Friends"
						title="Friends"
						variant="ghost"
						size="icon"
						class="relative size-9 rounded-lg"
					>
						<Users class="size-5" />
						{@const list = await friends()}
						{@const unread = list.friends.reduce((n, f) => n + f.unread, 0)}
						{#if unread > 0}
							<span
								class="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground tabular-nums"
							>
								{unread > 99 ? '99+' : unread}
							</span>
							<span class="sr-only">{unread} unread messages</span>
						{:else if list.incoming.length > 0}
							<span class="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary"></span>
							<span class="sr-only">New friend requests</span>
						{/if}
					</Button>
					<SignOut
						aria-label="Sign out"
						title="Sign out"
						variant="ghost"
						size="icon"
						class="size-9 rounded-lg"
					>
						<LogOut class="size-5" />
					</SignOut>
				</div>
			</nav>
			{#if data.admin}
				<Button
					href="/admin"
					aria-label="Admin"
					title="Admin"
					variant="outline"
					size="icon"
					class="size-14 shrink-0 rounded-2xl bg-background shadow-sm max-md:size-10 max-md:rounded-xl"
				>
					<Shield class="size-5" />
				</Button>
			{/if}
		</header>

		<main
			class="mx-auto flex w-full max-w-3xl flex-1 animate-in flex-col justify-center gap-8 px-6 py-12 duration-300 fill-mode-both fade-in slide-in-from-bottom-1 motion-reduce:animate-none"
		>
			<div class="space-y-2">
				<h1 class="text-3xl font-semibold tracking-tight">Start a conversation</h1>
				<p class="text-muted-foreground">
					Create a room and share its code, or join one you've been given.
				</p>
			</div>

			{#if (await friends()).friends.length > 0}
				<PushPrompt userId={data.userId} />
			{/if}

			<div class="relative grid gap-4 md:grid-cols-2">
				<RejoinRoom userId={data.userId} />
				<!-- Side by side, both cards share their rows, so the code boxes line up however the text wraps. -->
				<Card.Root class="md:row-span-3 md:grid md:grid-rows-subgrid">
					<Card.Header class="content-start">
						<Card.Title>Create a room</Card.Title>
						<Card.Description
							>Get a code to share. Rooms delete themselves after 30 minutes empty</Card.Description
						>
					</Card.Header>
					<Card.Content class="grid content-start gap-2">
						<span class="text-sm leading-none text-muted-foreground">Your code will look like</span>
						<span
							class="rounded-full bg-muted py-2 text-center font-mono text-lg tracking-wider text-muted-foreground tabular-nums select-none"
							aria-hidden="true">PFA94 79MJ6</span
						>
					</Card.Content>
					<Card.Footer class="mt-auto">
						<form {...createRoom} bind:this={createForm} class="w-full">
							<Button type="submit" class="w-full" loading={createRoom.pending > 0}>
								<Plus class="size-4" />
								Create room
							</Button>
							{#if createRoom.result?.error}
								<p class="mt-2 text-sm text-destructive">{createRoom.result.error}</p>
							{/if}
						</form>
					</Card.Footer>
				</Card.Root>

				<Card.Root class="md:row-span-3 md:grid md:grid-rows-subgrid">
					<form
						{...joinRoom}
						class="flex h-full flex-col gap-6 md:row-span-3 md:grid md:grid-rows-subgrid"
					>
						<Card.Header class="content-start">
							<Card.Title>Join a room</Card.Title>
							<Card.Description>Enter the code or paste the invite link</Card.Description>
						</Card.Header>

						<Card.Content class="grid gap-2">
							<Label for="code">Room code</Label>
							<Input
								{...joinRoom.fields.code.as('text')}
								id="code"
								bind:ref={codeInput}
								placeholder="PFA94 79MJ6"
								maxlength={300}
								aria-describedby="code-error"
								autocomplete="off"
								required
								class={[
									'h-11 text-center font-mono text-lg tracking-wider md:text-lg',
									!joinRoom.fields.code.value()?.includes('/') && 'uppercase'
								]}
							/>
							<div id="code-error" role="alert" class="empty:hidden">
								{#each joinRoom.fields.code.issues() ?? [] as issue (issue.message)}
									<p class="text-sm text-destructive">{issue.message}</p>
								{/each}
							</div>
							{#if joinRoom.result?.error}
								<p class="text-sm text-destructive">{joinRoom.result.error}</p>
							{/if}
						</Card.Content>

						<Card.Footer class="mt-auto">
							<Button type="submit" variant="outline" class="w-full" loading={joinRoom.pending > 0}>
								<LogIn class="size-4" />
								Join room
							</Button>
						</Card.Footer>
					</form>
				</Card.Root>
			</div>

			<div class="md:hidden"><RecentChats /></div>

			<p class="text-center text-xs text-muted-foreground">
				Room messages travel directly between browsers. Direct messages are kept on the server (the
				last 1,000 messages and 30 photos per friend).
			</p>
		</main>
	</div>
</SsrBoundary>
