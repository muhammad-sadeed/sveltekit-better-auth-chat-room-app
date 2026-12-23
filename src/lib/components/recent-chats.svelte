<script lang="ts">
	import * as Card from '#lib/components/ui/card/index.js';
	import Avatar from '#lib/components/avatar.svelte';
	import { ChevronRight } from '@lucide/svelte';
	import { badge } from '#lib/chat/dm.ts';
	import { friends } from '#lib/social.remote.ts';
	import { resolve } from '$app/paths';

	// Newest conversations first; friends with no messages yet aren't listed.
	const recent = $derived(
		(await friends()).friends
			.filter((f) => f.last)
			.sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0))
			.slice(0, 5)
	);

	function ago(ts: number) {
		const min = Math.floor((Date.now() - ts) / 60_000);
		if (min < 1) return 'now';
		if (min < 60) return `${min}m`;
		if (min < 24 * 60) return `${Math.floor(min / 60)}h`;
		return `${Math.floor(min / (24 * 60))}d`;
	}
</script>

<Card.Root class="gap-0 py-0">
	<div class="flex items-center justify-between border-b px-5 py-3">
		<h2 class="text-sm font-medium">Recent chats</h2>
		<a
			href={resolve('/friends')}
			class="flex items-center gap-0.5 rounded text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30"
		>
			All friends <ChevronRight class="size-3.5" />
		</a>
	</div>
	{#each recent as f (f.username)}
		<a
			href={resolve('/dm/[username]', { username: f.username })}
			class="flex items-center gap-3 border-b px-5 py-3 transition-colors outline-none last:border-b-0 hover:bg-muted/50 focus-visible:bg-muted/50"
		>
			<Avatar name={f.name} image={f.image} online={f.online} class="size-9 text-sm" />
			<div class="min-w-0 flex-1">
				<div class="flex items-baseline justify-between gap-2">
					<span class="truncate text-sm font-medium">{f.name}</span>
					<span class="shrink-0 text-xs text-muted-foreground tabular-nums">
						{ago(f.last?.ts ?? 0)}
					</span>
				</div>
				<div class="flex items-center justify-between gap-2">
					<p
						class={[
							'truncate text-sm',
							f.unread ? 'font-medium text-foreground' : 'text-muted-foreground'
						]}
					>
						{f.last?.mine ? 'You: ' : ''}{f.last?.text}
					</p>
					{#if f.unread}
						<span
							class="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground tabular-nums"
						>
							{badge(f.unread)}
						</span>
						<span class="sr-only">{f.unread} unread</span>
					{/if}
				</div>
			</div>
		</a>
	{:else}
		<div class="flex flex-col items-center gap-1 px-5 py-8 text-center">
			<p class="text-sm font-medium">No chats yet</p>
			<p class="text-sm text-muted-foreground">
				Messages with your friends show up here.
				<a href={resolve('/friends')} class="underline underline-offset-4 hover:text-foreground"
					>Find friends</a
				>
			</p>
		</div>
	{/each}
</Card.Root>
