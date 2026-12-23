<script lang="ts">
	import { onMount } from 'svelte';
	import { slide } from 'svelte/transition';
	import { prefersReducedMotion } from 'svelte/motion';
	import { RotateCcw, X } from '@lucide/svelte';
	import { resolve } from '$app/paths';
	import { Button } from '#lib/components/ui/button/index.js';
	import { forgetRoom, readLastRoom } from '#lib/last-room.ts';

	let { userId }: { userId: string } = $props();

	// Only this browser knows, so it appears after mount: on phones a row that slides open above the
	// cards, from md up a chip in the gap above them, which moves nothing.
	let code = $state<string | null>(null);
	onMount(() => {
		const read = () => (code = readLastRoom(userId));
		read();
		const timer = setInterval(read, 15_000); // it expires, and other tabs change it
		addEventListener('storage', read);
		return () => {
			clearInterval(timer);
			removeEventListener('storage', read);
		};
	});
</script>

{#if code}
	<div
		class="flex items-center gap-1 md:absolute md:right-0 md:bottom-full md:mb-1"
		transition:slide={{ duration: prefersReducedMotion.current ? 0 : 200 }}
	>
		<Button
			href={resolve('/room/[code]', { code })}
			variant="outline"
			size="xs"
			class="bg-card max-md:h-11 max-md:flex-1 max-md:gap-2 max-md:text-sm"
		>
			<RotateCcw />
			Rejoin
			<span class="font-mono tracking-wider"
				>{code.slice(0, Math.ceil(code.length / 2))} {code.slice(Math.ceil(code.length / 2))}</span
			>
		</Button>
		<Button
			variant="ghost"
			size="icon-xs"
			class="text-muted-foreground max-md:size-11"
			aria-label="Dismiss rejoin"
			title="Dismiss"
			onclick={() => {
				if (code) forgetRoom(code);
				code = null;
			}}
		>
			<X />
		</Button>
	</div>
{/if}
