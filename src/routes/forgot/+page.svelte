<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { toast } from '@yusufceng1z/ding-svelte';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import ChatBackdrop from '#lib/components/chat-backdrop.svelte';
	import { requestReset } from '#lib/auth.remote.ts';

	let email = $state(page.url.searchParams.get('email')?.trim() ?? '');
	let sent = $state(false);
	let sending = $state(false);
	let cooldown = $state(0);

	onMount(() => {
		const t = setInterval(() => {
			if (cooldown > 0) cooldown--;
		}, 1000);
		return () => clearInterval(t);
	});

	async function send(e?: SubmitEvent) {
		e?.preventDefault();
		if (!email.trim() || cooldown > 0) return;
		sending = true;
		try {
			await requestReset({ email: email.trim() });
			if (sent) toast.success('New link sent');
			sent = true;
			cooldown = 60;
		} catch (err) {
			const x = err as { status?: number; body?: { message?: string } };
			if (x.status === 429) cooldown = 60;
			toast.error(x.body?.message ?? 'Could not send a link');
		} finally {
			sending = false;
		}
	}
</script>

<svelte:head><title>Reset password · P2P Chat</title></svelte:head>

<div class="relative flex min-h-screen items-center justify-center px-6 py-10">
	<ChatBackdrop />

	<div
		class="relative w-full max-w-104 overflow-hidden rounded-3xl border border-foreground/10 bg-card shadow-2xl"
	>
		<Card.Root
			class="animate-in rounded-none border-0 bg-transparent shadow-none ring-0 duration-300 fill-mode-both fade-in slide-in-from-bottom-1 motion-reduce:animate-none"
		>
			<Card.Header>
				<Card.Title>{sent ? 'Check your email' : 'Reset your password'}</Card.Title>
				<Card.Description>
					{#if sent}
						If <span class="font-medium text-foreground">{email.trim()}</span> has an account, we sent
						it a link to set a new password. It expires in 1 hour.
					{:else}
						Enter your account's email and we'll send you a link.
					{/if}
				</Card.Description>
			</Card.Header>

			{#if !sent}
				<form id="send-form" onsubmit={send}>
					<Card.Content class="grid gap-2">
						<Label for="email">Email</Label>
						<Input
							id="email"
							type="email"
							bind:value={email}
							placeholder="m@example.com"
							autocomplete="email"
							autofocus
							required
						/>
					</Card.Content>
				</form>
			{:else}
				<Card.Content>
					<p class="text-xs text-muted-foreground">
						Check spam if you don't see it. Resetting signs you out on every other device.
					</p>
				</Card.Content>
			{/if}

			<Card.Footer class="flex-col gap-3">
				{#if !sent}
					<Button type="submit" form="send-form" class="w-full" loading={sending}>Send link</Button>
				{:else}
					<Button
						type="button"
						variant="outline"
						class="w-full"
						loading={sending}
						disabled={cooldown > 0}
						onclick={() => send()}
					>
						{cooldown > 0 ? `Resend link in ${cooldown}s` : 'Resend link'}
					</Button>
					<button
						type="button"
						class="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
						onclick={() => ((sent = false), (cooldown = 0))}
					>
						Use a different email
					</button>
				{/if}
				<a
					href={resolve('/login')}
					class="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
				>
					Back to login
				</a>
			</Card.Footer>
		</Card.Root>
	</div>
</div>
