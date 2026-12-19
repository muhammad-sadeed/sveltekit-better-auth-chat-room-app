<script lang="ts">
	import { cn } from '#lib/utils.js';

	let {
		name,
		image = null,
		online = false,
		class: className
	}: { name: string; image?: string | null; online?: boolean; class?: string } = $props();

	let failed = $state(false);
	// A new image URL gets a fresh try.
	$effect(() => {
		void image;
		failed = false;
	});
</script>

<span class={cn('relative flex size-8 shrink-0 text-xs', className)}>
	<span
		class="flex size-full items-center justify-center overflow-hidden rounded-full bg-muted font-medium"
	>
		{#if image && !failed}
			<img
				src={image}
				alt=""
				referrerpolicy="no-referrer"
				loading="lazy"
				class="size-full object-cover"
				onerror={() => (failed = true)}
			/>
		{:else}
			{name?.[0]?.toUpperCase() ?? '?'}
		{/if}
	</span>
	{#if online}
		<span
			class="absolute right-0 bottom-0 size-[28%] min-h-2 min-w-2 rounded-full bg-emerald-500 ring-2 ring-background"
			title="Online"
		></span>
		<span class="sr-only">Online</span>
	{/if}
</span>
