<script lang="ts">
	import { CONTACT_EMAIL, OPERATOR } from '#lib/legal.ts';
</script>

<p>
	Who runs Burble: {OPERATOR}. Write to
	<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- not a page -->
	<a href="mailto:{CONTACT_EMAIL}" class="break-words">{CONTACT_EMAIL}</a>, or, when you're signed
	in, use "Report a problem" in Settings.
</p>
