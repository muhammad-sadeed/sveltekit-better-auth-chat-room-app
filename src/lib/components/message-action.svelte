<script lang="ts">
	import type { HTMLButtonAttributes } from 'svelte/elements';

	// The small buttons beside a message: shown on hover or focus. On touch they're only for
	// keyboards and screen readers (press and hold opens the menu instead).
	let { children, ...rest }: HTMLButtonAttributes = $props();
</script>

<button
	type="button"
	aria-live="off"
	class="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-[opacity,background-color] group-focus-within/msg:opacity-100 group-hover/msg:opacity-100 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none [@media(hover:none)]:[&:not(:focus-visible)]:sr-only"
	{...rest}
>
	{@render children?.()}
</button>
