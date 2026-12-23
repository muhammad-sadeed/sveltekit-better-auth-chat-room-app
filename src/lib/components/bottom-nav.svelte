<script lang="ts">
	import { onMount } from 'svelte';
	import { House, Users } from '@lucide/svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import Avatar from '#lib/components/avatar.svelte';
	import { getUser } from '#lib/auth.remote.ts';
	import { friends } from '#lib/social.remote.ts';

	// Phone tab bar (below md). No polling of its own: home and /friends poll friends(), and the
	// notification watcher (notify.svelte.ts) does elsewhere.
	const tab =
		'group flex min-h-(--nav-h) flex-col items-center justify-center gap-1 text-xs text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset aria-[current=page]:font-semibold aria-[current=page]:text-foreground';
	const icon =
		'relative flex h-7 w-14 items-center justify-center rounded-full transition-colors group-aria-[current=page]:bg-muted';
	const current = (id: string) => (page.route.id === id ? 'page' : undefined);

	// Optional extras, browser only: nothing is awaited, so SSR never waits or fails on them, and
	// `.current` keeps the last good value when a later refresh fails.
	let mounted = $state(false);
	onMount(() => void (mounted = true));
	// The query is made in its own $derived: a $derived doesn't track state created inside itself.
	const friendsQuery = $derived(mounted ? friends() : undefined);
	const userQuery = $derived(mounted ? getUser() : undefined);
	const list = $derived(friendsQuery?.current);
	const me = $derived(userQuery?.current);
	const unread = $derived(list?.friends.reduce((n, f) => n + f.unread, 0) ?? 0);
</script>

<nav
	data-bottom-nav
	aria-label="Main"
	class="fixed inset-x-0 bottom-0 z-40 grid grid-cols-3 border-t bg-card pb-[env(safe-area-inset-bottom)] [view-transition-name:bottom-nav] md:hidden"
>
	<a href={resolve('/')} aria-current={current('/')} class={tab}>
		<span class={icon}><House class="size-5" /></span>
		Home
	</a>
	<a href={resolve('/friends')} aria-current={current('/friends')} class={tab}>
		<span class={icon}>
			<Users class="size-5" />
			{#if unread > 0}
				<span
					class="absolute -top-0.5 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground tabular-nums"
				>
					{unread > 99 ? '99+' : unread}
				</span>
				<span class="sr-only">{unread} unread messages</span>
			{:else if list?.incoming.length}
				<span class="absolute top-0.5 right-3.5 size-2 rounded-full bg-primary"></span>
				<span class="sr-only">New friend requests</span>
			{/if}
		</span>
		Friends
	</a>
	<a href={resolve('/settings')} aria-current={current('/settings')} class={tab}>
		<span class={icon} aria-hidden="true">
			<Avatar name={me?.name ?? ' '} image={me?.image} class="size-6" />
		</span>
		You
	</a>
</nav>
