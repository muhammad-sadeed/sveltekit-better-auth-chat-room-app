<script lang="ts">
	import { tick } from 'svelte';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { resolve } from '$app/paths';
	import { accountSecurity, changePassword, requestReset } from '#lib/auth.remote.ts';
	import { errorMessage } from '#lib/errors.ts';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';

	let { email }: { email: string } = $props();

	const account = $derived(await accountSecurity());
	const { _current, _password, _confirm } = changePassword.fields;
	const typed = $derived(_confirm.value() ?? '');
	const mismatch = $derived(typed !== '' && typed !== (_password.value() ?? ''));

	let sending = $state(false);
	let sent = $state(false);
	/** No password yet (Google sign-in): the reset link sets the first one. */
	async function sendLink() {
		sending = true;
		try {
			await requestReset({ email });
			sent = true;
		} catch (e) {
			toast.error(errorMessage(e, "Couldn't send the link"));
		} finally {
			sending = false;
		}
	}
</script>

<Card.Root>
	{#if account.hasPassword}
		<form
			{...changePassword.enhance(async ({ element, submit }) => {
				try {
					if (!(await submit())) return;
				} catch (e) {
					toast.error(errorMessage(e, "Couldn't change your password"));
					return;
				}
				if (changePassword.result?.othersOut)
					toast.success('Password changed', { description: 'Your other devices are signed out' });
				else
					toast.warning('Password changed, but your other devices are still signed in', {
						description: 'Use "Sign out all other devices" below'
					});
				await tick();
				if (element.isConnected) HTMLFormElement.prototype.reset.call(element);
			})}
			class="flex flex-col gap-6"
		>
			<Card.Header>
				<Card.Title>Password</Card.Title>
				<Card.Description>Changing it signs you out on your other devices</Card.Description>
			</Card.Header>
			<Card.Content class="grid gap-4">
				<!-- For password managers -->
				<input type="text" value={email} autocomplete="username" readonly class="hidden" />
				<div class="grid gap-2">
					<div class="flex items-center justify-between">
						<Label for="current-password">Current password</Label>
						<a
							href={resolve(`/forgot?email=${encodeURIComponent(email)}`)}
							class="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
						>
							Forgot it?
						</a>
					</div>
					<Input
						{..._current.as('password')}
						id="current-password"
						autocomplete="current-password"
						maxlength={128}
						required
					/>
					{#each _current.issues() ?? [] as issue (issue.message)}
						<p class="text-sm text-destructive" role="alert">{issue.message}</p>
					{/each}
				</div>
				<div class="grid gap-2">
					<Label for="new-password">New password</Label>
					<Input
						{..._password.as('password')}
						id="new-password"
						autocomplete="new-password"
						maxlength={128}
						required
					/>
					{#each _password.issues() ?? [] as issue (issue.message)}
						<p class="text-sm text-destructive" role="alert">{issue.message}</p>
					{:else}
						<p class="text-sm text-muted-foreground">At least 8 characters</p>
					{/each}
				</div>
				<div class="grid gap-2">
					<Label for="confirm-password">Confirm new password</Label>
					<Input
						{..._confirm.as('password')}
						id="confirm-password"
						autocomplete="new-password"
						maxlength={128}
						aria-invalid={mismatch || undefined}
						required
					/>
					{#if mismatch}
						<p class="text-sm text-destructive">Passwords don't match</p>
					{:else}
						{#each _confirm.issues() ?? [] as issue (issue.message)}
							<p class="text-sm text-destructive" role="alert">{issue.message}</p>
						{/each}
					{/if}
				</div>
			</Card.Content>
			<Card.Footer>
				<Button
					type="submit"
					class="w-full"
					disabled={mismatch}
					loading={changePassword.pending > 0}
				>
					Change password
				</Button>
			</Card.Footer>
		</form>
	{:else}
		<Card.Header>
			<Card.Title>Password</Card.Title>
			<Card.Description>
				{#if sent}
					We sent a link to <span class="font-medium break-all text-foreground">{email}</span>. It
					works for 1 hour. Setting the password signs you out on your other devices
				{:else}
					You sign in with Google. With a password you can also sign in with your email
				{/if}
			</Card.Description>
		</Card.Header>
		<Card.Footer>
			<Button variant="outline" class="w-full" loading={sending} disabled={sent} onclick={sendLink}>
				{sent ? 'Check your email' : 'Set a password'}
			</Button>
		</Card.Footer>
	{/if}
</Card.Root>
