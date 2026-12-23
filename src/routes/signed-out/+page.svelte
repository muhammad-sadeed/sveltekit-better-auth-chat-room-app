<script lang="ts">
	import { onMount } from 'svelte';
	import { Maximize2 } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';

	// Where a pop-out (desktop window, Android bubble) ends up when its session is over: see loginPath.
	let canExpand = $state(false);
	onMount(() => {
		canExpand = !!window.desktop?.overlay;
		document.documentElement.classList.add('overlay');
		return () => document.documentElement.classList.remove('overlay');
	});
</script>

<svelte:head><title>Signed out · Burble</title></svelte:head>

<main class="flex h-dvh flex-col p-1">
	<div class="flex min-h-0 flex-1 flex-col rounded-2xl border bg-background/75 shadow-lg">
		<!-- Frameless window: this bar is the drag handle. -->
		<header class="flex h-8 shrink-0 items-center justify-end pr-1 pl-3 [-webkit-app-region:drag]">
			{#if canExpand}
				<Button
					variant="ghost"
					size="icon-xs"
					class="text-muted-foreground [-webkit-app-region:no-drag]"
					onclick={() => window.desktop?.overlay?.close([])}
					title="Back to full window"
					aria-label="Back to full window"
				>
					<Maximize2 />
				</Button>
			{/if}
		</header>
		<div class="m-auto flex max-w-xs flex-col gap-1 px-6 pb-8 text-center">
			<h1 class="font-medium">You're signed out</h1>
			<p class="text-sm text-muted-foreground">
				{canExpand
					? 'Go back to the full window to sign in again.'
					: 'Sign in to Burble again, then reopen this chat.'}
			</p>
		</div>
	</div>
</main>
