<script lang="ts">
	import { onMount } from 'svelte';
	import { Search, UserPlus, UserRoundCheck } from '@lucide/svelte';
	import Logo from '#lib/components/logo.svelte';
	import Avatar from '#lib/components/avatar.svelte';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { badge } from '#lib/chat/dm.ts';
	import { friends } from '#lib/social.remote.ts';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';

	const list = friends();
	let q = $state('');

	// Opening a chat marks it read server-side; refresh so the other rows are current too.
	$effect(() => {
		if (page.params.username)
			friends()
				.refresh()
				.catch(() => {});
	});

	// The one friends() poll on desktop (only mounted there; home polls on mobile).
	onMount(() => {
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

	// Newest conversation first; friends with no messages follow by name.
	const rows = $derived(
		(list.current?.friends ?? [])
			.filter(
				(f) => !q.trim() || `${f.name} ${f.username}`.toLowerCase().includes(q.trim().toLowerCase())
			)
			.sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0) || a.name.localeCompare(b.name))
	);
	const incoming = $derived(list.current?.incoming.length ?? 0);

	function ago(ts: number) {
		const min = Math.floor((Date.now() - ts) / 60_000);
		if (min < 1) return 'now';
		if (min < 60) return `${min}m`;
		if (min < 24 * 60) return `${Math.floor(min / 60)}h`;
		return `${Math.floor(min / (24 * 60))}d`;
	}
</script>

<nav aria-label="Chats" class="flex h-full min-h-0 flex-col">
	<div class="flex items-center justify-between px-4 pt-4">
		<a
			href={resolve('/')}
			aria-label="Home"
			class="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
		>
			<Logo wordmark />
		</a>
		<a
			href={resolve('/friends')}
			aria-label="Add friend"
			title="Add friend"
			class="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30"
		>
			<UserPlus class="size-4.5" />
		</a>
	</div>
	<h2 class="px-4 pt-3 pb-2 text-lg font-semibold tracking-tight">Chats</h2>

	{#if incoming > 0}
		<a
			href={resolve('/friends')}
			class="mx-2 mb-1 flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium transition-colors outline-none hover:bg-muted/60 focus-visible:bg-muted/60"
		>
			<UserRoundCheck class="size-4 text-primary" />
			{incoming} friend {incoming === 1 ? 'request' : 'requests'}
		</a>
	{/if}

	<div class="relative px-3 pb-2">
		<Search
			class="pointer-events-none absolute top-1/2 left-5.5 size-3.5 -translate-y-[60%] text-muted-foreground"
		/>
		<input
			type="search"
			bind:value={q}
			placeholder="Search"
			aria-label="Search friends"
			autocomplete="off"
			class="h-8 w-full rounded-full bg-muted/60 pr-3 pl-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/30"
		/>
	</div>

	<div class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
		{#if list.error && !list.current}
			<div class="flex flex-col items-center gap-2 px-4 py-10 text-center">
				<p class="text-sm text-muted-foreground">Couldn't load your chats.</p>
				<button
					type="button"
					onclick={() => list.refresh().catch(() => {})}
					class="rounded text-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
					>Try again</button
				>
			</div>
		{:else if !list.current}
			{#each [0, 1, 2, 3] as i (i)}
				<div class="flex items-center gap-3 px-2 py-2.5">
					<Skeleton class="size-10 rounded-full" />
					<div class="flex flex-1 flex-col gap-1.5">
						<Skeleton class="h-3.5 w-24" />
						<Skeleton class="h-3 w-36" />
					</div>
				</div>
			{/each}
		{:else}
			{#each rows as f (f.username)}
				{@const active = page.params.username === f.username}
				{@const unread = active ? 0 : f.unread}
				<a
					href={resolve('/dm/[username]', { username: f.username })}
					aria-current={active ? 'page' : undefined}
					class={[
						'flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30',
						active ? 'bg-muted' : 'hover:bg-muted/50'
					]}
				>
					<Avatar name={f.name} image={f.image} online={f.online} class="size-10 text-sm" />
					<div class="min-w-0 flex-1">
						<div class="flex items-baseline justify-between gap-2">
							<span class={['truncate text-sm', unread ? 'font-semibold' : 'font-medium']}
								>{f.name}</span
							>
							{#if f.last}
								<span class="shrink-0 text-xs text-muted-foreground tabular-nums">
									{ago(f.last.ts)}
								</span>
							{/if}
						</div>
						<div class="flex items-center justify-between gap-2">
							<p
								class={[
									'truncate text-sm',
									unread ? 'font-medium text-foreground' : 'text-muted-foreground'
								]}
							>
								{#if f.last}{f.last.mine ? 'You: ' : ''}{f.last.text}{:else}@{f.username}{/if}
							</p>
							{#if unread}
								<span
									class="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground tabular-nums"
								>
									{badge(unread)}
								</span>
								<span class="sr-only">{unread} unread</span>
							{/if}
						</div>
					</div>
				</a>
			{:else}
				<div class="flex flex-col items-center gap-1 px-4 py-10 text-center">
					<p class="text-sm font-medium">{q.trim() ? 'No matches' : 'No friends yet'}</p>
					{#if !q.trim()}
						<p class="text-sm text-muted-foreground">
							<a
								href={resolve('/friends')}
								class="underline underline-offset-4 hover:text-foreground">Add a friend</a
							> to start chatting.
						</p>
					{/if}
				</div>
			{/each}
		{/if}
	</div>
</nav>
