<script lang="ts">
	import { cn } from '#lib/utils.js';

	let {
		name,
		image = null,
		class: className
	}: { name: string; image?: string | null; class?: string } = $props();

	let failed = $state(false);
	// A new image URL gets a fresh try.
	$effect(() => {
		void image;
		failed = false;
	});
</script>

<span
	class={cn(
		'flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-xs font-medium',
		className
	)}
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
