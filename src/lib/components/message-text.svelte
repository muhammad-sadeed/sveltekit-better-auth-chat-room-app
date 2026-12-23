<script lang="ts">
	import { page } from '$app/state';
	import { splitMessage } from '#lib/chat/links.ts';

	let { text, mentions = false }: { text: string; mentions?: boolean } = $props();

	// Our own links (room invites) stay in this window: in the desktop app a new one would join the
	// room as a second person. The pop-out and Android bubble hold one chat: plain text there.
	const own = (url: string) => new URL(url).origin === page.url.origin;
	const plain = (url: string) => own(url) && page.url.searchParams.has('overlay');
</script>

<!-- One line on purpose: the bubble keeps whitespace. A link's text is its address; dir keeps bidi
characters around it from reordering it. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -- links typed by people, not app routes -->
<!-- prettier-ignore -->
{#each splitMessage(text, mentions) as s, i (i)}{#if s.link && !plain(s.text)}<a href={s.text} target={own(s.text) ? undefined : '_blank'} rel="noopener noreferrer nofollow" dir="ltr" class="rounded-sm underline underline-offset-2 [overflow-wrap:anywhere] focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none">{s.text}</a>{:else if s.mention}<span class="font-medium" data-mention>{s.text}</span>{:else}{s.text}{/if}{/each}
