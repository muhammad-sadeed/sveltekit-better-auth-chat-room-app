<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import ChatBackdrop from '#lib/components/chat-backdrop.svelte';
	import { call } from '#lib/chat/call.svelte.ts';
	import { forgetPush } from '#lib/push.svelte.ts';
	import { signOut } from '#lib/auth.remote.ts';
	import { setUsername } from '#lib/social.remote.ts';
</script>

<svelte:head><title>Pick a username · Burble</title></svelte:head>

<div class="relative flex min-h-screen items-center justify-center px-6 py-10">
	<ChatBackdrop />

	<div
		class="relative w-full max-w-104 overflow-hidden rounded-3xl border border-foreground/10 bg-card shadow-2xl"
	>
		<Card.Root
			class="animate-in rounded-none border-0 bg-transparent shadow-none ring-0 duration-300 fill-mode-both fade-in slide-in-from-bottom-1 motion-reduce:animate-none"
		>
			<Card.Header>
				<Card.Title>Pick a username</Card.Title>
				<Card.Description>
					Friends find and add you by it. Use 3–20 letters, numbers or _. You can change it later in
					Settings.
				</Card.Description>
			</Card.Header>

			<form
				id="username-form"
				{...setUsername.enhance(async ({ submit }) => {
					await submit();
					if (!setUsername.fields.username.issues()?.length) await goto(resolve('/'));
				})}
			>
				<Card.Content class="grid gap-2">
					<Label for="username">Username</Label>
					<Input
						{...setUsername.fields.username.as('text')}
						id="username"
						autocomplete="off"
						maxlength={21}
						required
					/>
					{#each setUsername.fields.username.issues() ?? [] as issue (issue.message)}
						<p class="text-sm text-destructive">{issue.message}</p>
					{/each}
				</Card.Content>
			</form>

			<Card.Footer class="flex-col gap-4">
				<Button type="submit" form="username-form" class="w-full" loading={setUsername.pending > 0}>
					Continue
				</Button>
				<form
					{...signOut.enhance(async ({ submit }) => {
						// .updates() with nothing: no refresh of this page's queries (they 401 once signed out and flashed the error page)
						await call.hangup(); // end any call while still signed in
						void forgetPush().catch(() => {}); // the server drops this browser's subscription with the session
						await submit().updates();
					})}
				>
					<button
						type="submit"
						class="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
					>
						Wrong account? Sign out
					</button>
				</form>
			</Card.Footer>
		</Card.Root>
	</div>
</div>
