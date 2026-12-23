<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '#lib/components/ui/button/index.js';
	import { reloadOn503 } from '#lib/reload503.ts';
	import { forgetRoom } from '#lib/last-room.ts';

	$effect(() => reloadOn503(page.status));

	const noRoom = $derived(page.status === 404 && page.route.id === '/room/[code]');
	// Don't offer to rejoin it again.
	$effect(() => {
		if (noRoom) forgetRoom(page.params.code?.toUpperCase() ?? '');
	});
</script>

<svelte:head>
	<title>{noRoom ? 'Room not found' : page.status} · Burble</title>
</svelte:head>

<main class="flex h-dvh flex-col items-center justify-center gap-4 bg-background p-4 text-center">
	{#if noRoom}
		<h1 class="text-3xl font-semibold tracking-tight">Room not found</h1>
		<p class="max-w-sm text-muted-foreground">
			This room has closed or the code is wrong. Rooms close about 30 minutes after everyone leaves.
		</p>
	{:else}
		<h1 class="text-4xl font-semibold">{page.status}</h1>
		<p class="text-muted-foreground">{page.error?.message ?? 'Something went wrong.'}</p>
	{/if}
	<Button href="/" variant="outline">Back home</Button>
</main>
