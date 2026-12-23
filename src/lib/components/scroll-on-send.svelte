<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { useMessageScroller } from '#lib/components/ui/message-scroller/index.js';

	// Inside MessageScroller.Provider: the list only follows new messages while it's at the bottom,
	// but my own message should always be in view. `sends` counts what I sent.
	let { sends }: { sends: number } = $props();
	const { scrollToEnd } = useMessageScroller();
	$effect(() => {
		if (sends) void tick().then(() => untrack(() => scrollToEnd()));
	});
</script>
