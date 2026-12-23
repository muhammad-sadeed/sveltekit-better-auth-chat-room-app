<script lang="ts">
	import { tick } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import * as MessageScroller from '#lib/components/ui/message-scroller/index.js';

	// `target` is always my own copy of the message, never text a peer sent about it.
	// `load` brings a target that isn't in the list yet into it (DMs); false if it can't.
	type Target = {
		key: string;
		mine: boolean;
		name: string;
		text: string;
		image?: unknown;
		relayed?: boolean;
	};
	let {
		target,
		onjump,
		load
	}: {
		target?: Target;
		onjump: (key: string) => void;
		load?: (key: string) => Promise<boolean>;
	} = $props();

	const scroller = MessageScroller.useMessageScroller();
	const author = $derived(target?.mine ? 'You' : target?.name);
	const snippet = $derived(target?.image ? 'Photo' : target?.text.slice(0, 200));

	async function jump(key: string) {
		if (load) {
			if (!(await load(key))) return;
			await tick();
		}
		scroller.scrollToMessage(key, {
			align: 'center',
			// At once where more can load above: that would throw a smooth scroll off its target.
			behavior: load || prefersReducedMotion.current ? 'auto' : 'smooth'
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
		class="flex max-w-[80%] min-w-0 flex-col self-start rounded-lg border-l-2 border-muted-foreground/50 bg-muted/60 px-2.5 py-1 text-left text-xs transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none"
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
		class="self-start rounded-lg bg-muted/60 px-2.5 py-1 text-xs text-muted-foreground"
		aria-live="off"
	>
		Message not available
	</p>
{/if}
