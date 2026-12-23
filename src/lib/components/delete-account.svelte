<script lang="ts">
	import { toast } from '@yusufceng1z/ding-svelte';
	import { replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { accountSecurity, deleteAccount, signInAgain } from '#lib/auth.remote.ts';
	import { call } from '#lib/chat/call.svelte.ts';
	import { errorMessage } from '#lib/errors.ts';
	import { forgetPush } from '#lib/push.svelte.ts';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';

	let { username }: { username: string } = $props();

	const account = $derived(await accountSecurity());
	const { username: name, _password } = deleteAccount.fields;
	let open = $state(false);

	// Back from "Sign in again": with the @username it was for, or `failed`.
	let again = page.url.searchParams.get('again');
	$effect(() => {
		if (!again) return;
		if (again === 'failed')
			toast.error("Google sign-in didn't finish", {
				description: `You're still signed in as @${username}`
			});
		else if (again !== `@${username}`)
			toast.warning('That was a different Google account', {
				description: `You're now signed in as @${username}`
			});
		else open = true;
		again = null;
		replaceState(resolve('/settings'), page.state);
	});
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>Delete account</Card.Title>
		<Card.Description>
			{account.isAdmin
				? "Admin accounts can't be deleted here. Take yours off the admin list first"
				: "This can't be undone"}
		</Card.Description>
	</Card.Header>
	{#if open && !account.isAdmin}
		<Card.Content class="grid gap-4 text-sm">
			<div>
				<p class="font-medium">Deleted right away</p>
				<ul class="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
					<li>Your name, email, picture, password and sign-ins on every device</li>
					<li>
						Your direct messages and photos: the whole conversations, so your friends lose them too
					</li>
					<li>Your friends, friend requests and block list</li>
					<li>Rooms you created that are still open</li>
				</ul>
			</div>
			<div>
				<p class="font-medium">Kept</p>
				<ul class="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
					<li>Reports you sent, and reports about you with the messages they are about</li>
					<li>@{username}, for 30 days, so nobody can pose as you. You can't use it either</li>
					<li>What you wrote in rooms, on the screens of people who are still there</li>
				</ul>
			</div>
			{#if account.canDelete}
				<form
					id="delete-account"
					{...deleteAccount.enhance(async ({ submit }) => {
						try {
							// .updates() with nothing: this page's queries need the account that's gone
							if (!(await submit().updates())) return;
						} catch (e) {
							toast.error(errorMessage(e, "Couldn't delete your account"));
							return;
						}
						void call.hangup(undefined, false);
						void forgetPush().catch(() => {});
						toast.success('Your account is deleted');
					})}
					class="grid gap-4"
				>
					<div class="grid gap-2">
						<Label for="delete-username">Type @{username} to confirm</Label>
						<Input
							{...name.as('text')}
							id="delete-username"
							autocomplete="off"
							autocapitalize="none"
							spellcheck={false}
							required
						/>
						{#each name.issues() ?? [] as issue (issue.message)}
							<p class="text-destructive" role="alert">{issue.message}</p>
						{/each}
					</div>
					{#if account.hasPassword}
						<div class="grid gap-2">
							<div class="flex items-center justify-between">
								<Label for="delete-password">Password</Label>
								<a
									href={resolve('/forgot')}
									class="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
								>
									Forgot it?
								</a>
							</div>
							<Input
								{..._password.as('password')}
								id="delete-password"
								autocomplete="current-password"
								maxlength={128}
								required
							/>
							{#each _password.issues() ?? [] as issue (issue.message)}
								<p class="text-destructive" role="alert">{issue.message}</p>
							{/each}
						</div>
					{/if}
				</form>
			{:else}
				<p>
					You signed in more than a day ago. To make sure it's you, sign in with Google again, then
					come back here.
				</p>
			{/if}
		</Card.Content>
	{/if}
	{#if !account.isAdmin}
		<Card.Footer class="flex-wrap gap-2">
			{#if !open}
				<Button variant="destructive" class="w-full" onclick={() => (open = true)}>
					Delete account…
				</Button>
			{:else}
				<Button variant="outline" class="flex-1" onclick={() => (open = false)}>Cancel</Button>
				{#if account.canDelete}
					<Button
						type="submit"
						form="delete-account"
						variant="destructive"
						class="flex-1"
						loading={deleteAccount.pending > 0}
					>
						Delete account
					</Button>
				{:else}
					<form {...signInAgain} class="flex flex-1">
						<Button
							type="submit"
							variant="outline"
							class="flex-1"
							loading={signInAgain.pending > 0}
						>
							Sign in again
						</Button>
					</form>
				{/if}
			{/if}
		</Card.Footer>
	{/if}
</Card.Root>
