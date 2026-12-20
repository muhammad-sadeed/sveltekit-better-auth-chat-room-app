<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import ChatBackdrop from '#lib/components/chat-backdrop.svelte';
	import { resetPassword } from '#lib/auth.remote.ts';

	const token = page.url.searchParams.get('token') ?? '';
	const confirmValue = $derived(resetPassword.fields.confirm.value() ?? '');
	const mismatch = $derived(
		confirmValue !== '' && confirmValue !== (resetPassword.fields.password.value() ?? '')
	);
	// Keep the token out of history once read (it's in the hidden field).
	onMount(() => {
		if (token) replaceState(resolve('/reset'), {});
	});
</script>

<svelte:head>
	<title>Set a new password · P2P Chat</title>
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<div class="relative flex min-h-screen items-center justify-center px-6 py-10">
	<ChatBackdrop />

	<div
		class="relative w-full max-w-104 overflow-hidden rounded-3xl border border-foreground/10 bg-card shadow-2xl"
	>
		<Card.Root
			class="animate-in rounded-none border-0 bg-transparent shadow-none ring-0 duration-300 fill-mode-both fade-in slide-in-from-bottom-1 motion-reduce:animate-none"
		>
			<Card.Header>
				<Card.Title>Set a new password</Card.Title>
				<Card.Description>
					{token
						? 'Choose a new password. Every other device will be signed out.'
						: 'This link is incomplete. Request a new one.'}
				</Card.Description>
			</Card.Header>

			{#if token}
				<form id="reset-form" {...resetPassword}>
					<Card.Content class="grid gap-6">
						<input {...resetPassword.fields.token.as('hidden', token)} />
						<div class="grid gap-2">
							<Label for="password">New password</Label>
							<Input
								{...resetPassword.fields.password.as('password')}
								id="password"
								placeholder="At least 8 characters"
								autocomplete="new-password"
								minlength={8}
								maxlength={128}
								autofocus
								required
							/>
							{#each resetPassword.fields.password.issues() ?? [] as issue (issue.message)}
								<p class="text-sm text-destructive">{issue.message}</p>
							{/each}
						</div>
						<div class="grid gap-2">
							<Label for="confirm">Confirm password</Label>
							<Input
								{...resetPassword.fields.confirm.as('password')}
								id="confirm"
								placeholder="Type it again"
								autocomplete="new-password"
								maxlength={128}
								aria-invalid={mismatch || undefined}
								required
							/>
							{#if mismatch}
								<p class="text-sm text-destructive">Passwords don't match</p>
							{:else}
								{#each resetPassword.fields.confirm.issues() ?? [] as issue (issue.message)}
									<p class="text-sm text-destructive">{issue.message}</p>
								{/each}
							{/if}
						</div>
						{#each resetPassword.fields.token.issues() ?? [] as issue (issue.message)}
							<p class="text-sm text-destructive">This link is invalid. Request a new one.</p>
						{/each}
					</Card.Content>
				</form>
			{/if}

			<Card.Footer class="flex-col gap-3">
				{#if token}
					<Button
						type="submit"
						form="reset-form"
						class="w-full"
						loading={resetPassword.pending > 0}
						disabled={mismatch}
					>
						Set password
					</Button>
				{/if}
				<a
					href={resolve('/forgot')}
					class="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
				>
					Request a new link
				</a>
			</Card.Footer>
		</Card.Root>
	</div>
</div>
