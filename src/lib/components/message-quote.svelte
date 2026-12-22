<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import * as MessageScroller from '#lib/components/ui/message-scroller/index.js';
	import type { ChatMessage } from '#lib/chat/room.svelte.ts';

	// `target` is always my own copy of the message, never text a peer sent about it.
	let { target, onjump }: { target?: ChatMessage; onjump: (key: string) => void } = $props();

	const scroller = MessageScroller.useMessageScroller();
	const author = $derived(target?.mine ? 'You' : target?.name);
	const snippet = $derived(target?.image ? 'Photo' : target?.text.slice(0, 200));

	function jump(key: string) {
		scroller.scrollToMessage(key, {
			align: 'center',
			behavior: prefersReducedMotion.current ? 'auto' : 'smooth'
		});
		onjump(key);
	}
</script>

<!-- data-slot: Message.Content right-aligns it under my messages. -->
{#if target}
	<button
		type="button"
		data-slot="quote"
		onclick={() => jump(target.key)}
		class="flex max-w-[80%] min-w-0 flex-col rounded-lg border-l-2 border-muted-foreground/50 bg-muted/60 px-2.5 py-1 text-left text-xs transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none"
		aria-label="In reply to {author}: {snippet?.slice(0, 60)}"
		aria-live="off"
	>
		<span class="max-w-full truncate font-medium">
			{author}
			{#if target.relayed}<span class="font-normal text-muted-foreground">· earlier</span>{/if}
		</span>
		<span class="max-w-full truncate text-muted-foreground">{snippet}</span>
	</button>
{:else}
	<p
		data-slot="quote"
		class="rounded-lg bg-muted/60 px-2.5 py-1 text-xs text-muted-foreground"
		aria-live="off"
	>
		Message not available
	</p>
{/if}
