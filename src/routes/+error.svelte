<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '#lib/components/ui/button/index.js';
	import { reloadOn503 } from '#lib/reload503.ts';

	$effect(() => reloadOn503(page.status));
</script>

<svelte:head>
	<title>{page.status} · Burble</title>
</svelte:head>

<main class="flex h-dvh flex-col items-center justify-center gap-4 bg-background p-4 text-center">
	<h1 class="text-4xl font-semibold">{page.status}</h1>
	<p class="text-muted-foreground">{page.error?.message ?? 'Something went wrong.'}</p>
	<Button href="/" variant="outline">Back home</Button>
</main>
