<script lang="ts">
	import { page } from '$app/state';

	let { children } = $props();
</script>

<!-- One page per room: going straight from one room to another (an invite link in a chat, Back) must
leave the first, or messages would still go to the people there. -->
{#key page.params.code}
	{@render children()}
{/key}
