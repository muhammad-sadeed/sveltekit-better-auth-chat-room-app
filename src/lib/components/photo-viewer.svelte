<script lang="ts">
	import { fade } from 'svelte/transition';
	import { prefersReducedMotion } from 'svelte/motion';

	let { src = $bindable(null) }: { src: string | null } = $props();
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (src = null)} />

{#if src}
	<!-- Full-size image viewer: click anywhere or press Escape to close. -->
	<button
		type="button"
		class="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/80 p-4"
		onclick={() => (src = null)}
		aria-label="Close image"
		transition:fade={{ duration: prefersReducedMotion.current ? 0 : 150 }}
	>
		<img {src} alt="" class="max-h-full max-w-full rounded-lg object-contain" />
	</button>
{/if}
