<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button, type ButtonProps } from '#lib/components/ui/button/index.js';
	import { signOut } from '#lib/auth.remote.ts';
	import { call } from '#lib/chat/call.svelte.ts';
	import { forgetPush } from '#lib/push.svelte.ts';

	let { children, ...props }: ButtonProps & { children: Snippet } = $props();
</script>

<form
	{...signOut.enhance(async ({ submit }) => {
		// .updates() with nothing: no refresh of this page's queries (they 401 once signed out and flashed the error page)
		await call.hangup(); // end any call while still signed in
		void forgetPush().catch(() => {}); // the server drops this browser's subscription with the session
		await submit().updates();
	})}
>
	<Button {...props} type="submit" loading={signOut.pending > 0}>
		{@render children()}
	</Button>
</form>
