<script lang="ts">
	import { ArrowLeft } from '@lucide/svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { Button } from '#lib/components/ui/button/index.js';

	let { children } = $props();

	const tabs = [
		{ href: '/admin', label: 'Overview' },
		{ href: '/admin/users', label: 'Users' },
		{ href: '/admin/sessions', label: 'Sessions' },
		{ href: '/admin/rooms', label: 'Rooms' },
		{ href: '/admin/reports', label: 'Reports' },
		{ href: '/admin/log', label: 'Log' },
		{ href: '/admin/database', label: 'Database' },
		{ href: '/admin/site', label: 'Site' }
	] as const;

	const active = (href: string) =>
		href === '/admin' ? page.url.pathname === '/admin' : page.url.pathname.startsWith(href);
</script>

<svelte:head><title>Admin · P2P Chat</title></svelte:head>

<div class="mx-auto flex min-h-dvh w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
	<header class="flex flex-col gap-4">
		<div class="flex items-center gap-3">
			<Button variant="ghost" size="icon-sm" href="/" aria-label="Back to app" title="Back to app">
				<ArrowLeft />
			</Button>
			<h1 class="text-2xl font-semibold tracking-tight">Admin</h1>
		</div>
		<nav aria-label="Admin sections" class="flex gap-1 overflow-x-auto border-b">
			{#each tabs as t (t.href)}
				<a
					href={resolve(t.href)}
					aria-current={active(t.href) ? 'page' : undefined}
					class={[
						'-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
						active(t.href)
							? 'border-primary text-foreground'
							: 'border-transparent text-muted-foreground hover:text-foreground'
					]}
				>
					{t.label}
				</a>
			{/each}
		</nav>
	</header>

	<main class="flex flex-col gap-6">
		{@render children()}
	</main>
</div>
