<script lang="ts">
	import type { Snippet } from 'svelte';
	import { browser } from '$app/env';

	// A <svelte:boundary> whose `pending` skeleton is client-only. With a pending snippet the server
	// renders only the skeleton, so the page hydrated and then fetched every query (one more round trip
	// after the JS loaded). Without it, SSR awaits the queries and ships their results in the HTML.
	let {
		pending,
		failed,
		children
	}: { pending?: Snippet; failed?: Snippet<[unknown, () => void]>; children: Snippet } = $props();
</script>

<svelte:boundary pending={browser ? pending : undefined} {failed}>
	{@render children()}
</svelte:boundary>
