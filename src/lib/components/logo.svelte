<script lang="ts">
	/** The burble mark (two overlapping squares, two peers; the shared part solid). `currentColor`, so it follows the theme. */
	let { class: className = 'size-5', wordmark = false }: { class?: string; wordmark?: boolean } =
		$props();
</script>

<span class="inline-flex items-center gap-2 align-middle">
	<svg
		viewBox="0 0 32 32"
		fill="currentColor"
		class={['block shrink-0', className]}
		aria-hidden={wordmark}
	>
		{#if !wordmark}<title>burble</title>{/if}
		<rect x="3" y="3" width="17" height="17" rx="4" fill-opacity=".4" />
		<rect x="12" y="12" width="17" height="17" rx="4" fill-opacity=".7" />
		<path d="M12 16a4 4 0 0 1 4-4h4v4a4 4 0 0 1-4 4h-4z" />
	</svg>
	{#if wordmark}<span class="text-lg font-semibold tracking-tight">burble</span>{/if}
</span>
