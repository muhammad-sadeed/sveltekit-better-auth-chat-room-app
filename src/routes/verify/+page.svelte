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
	import { resendCode, verifyEmail } from '#lib/auth.remote.ts';

	const email = page.url.searchParams.get('email')?.trim() ?? '';
	let manualEmail = $state('');
	const target = $derived(email || manualEmail.trim());

	let formEl: HTMLFormElement | undefined = $state();
	let code = $state('');
	// Sign-up/sign-in just sent a code; the server gate (`send=1`) didn't, so ask for one on load.
	const sendOnLoad = page.url.searchParams.has('send');
	let cooldown = $state(sendOnLoad ? 0 : 60);
	let resending = $state(false);

	onMount(() => {
		if (sendOnLoad) void resend();
		const t = setInterval(() => {
			if (cooldown > 0) cooldown--;
		}, 1000);
		return () => clearInterval(t);
	});

	function onInput(e: Event & { currentTarget: HTMLInputElement }) {
		code = e.currentTarget.value.replace(/\D/g, '').slice(0, 6);
		e.currentTarget.value = code;
		if (code.length === 6 && target) formEl?.requestSubmit();
	}

	async function resend() {
		if (!target || cooldown > 0) return;
		resending = true;
		try {
			await resendCode({ email: target });
			toast.success('New code sent');
			cooldown = 60;
		} catch (e) {
			const err = e as { status?: number; body?: { message?: string } };
			if (err.status === 429) cooldown = 60;
			toast.error(err.body?.message ?? 'Could not send a new code');
		} finally {
			resending = false;
		}
	}
</script>

<svelte:head><title>Check your email · P2P Chat</title></svelte:head>

<div class="relative flex min-h-screen items-center justify-center px-6 py-10">
	<ChatBackdrop />

	<div
		class="relative w-full max-w-104 overflow-hidden rounded-3xl border border-foreground/10 bg-card shadow-2xl"
	>
		<Card.Root
			class="animate-in rounded-none border-0 bg-transparent shadow-none ring-0 duration-300 fill-mode-both fade-in slide-in-from-bottom-1 motion-reduce:animate-none"
		>
			<Card.Header>
				<Card.Title>Check your email</Card.Title>
				<Card.Description>
					{#if email}
						We sent a 6-digit code to <span class="font-medium text-foreground">{email}</span>
					{:else}
						Enter your email and the 6-digit code we sent you.
					{/if}
				</Card.Description>
			</Card.Header>

			<form id="verify-form" bind:this={formEl} {...verifyEmail}>
				<Card.Content class="grid gap-6">
					{#if !email}
						<div class="grid gap-2">
							<Label for="email">Email</Label>
							<Input
								id="email"
								type="email"
								bind:value={manualEmail}
								placeholder="m@example.com"
								autocomplete="email"
								required
							/>
						</div>
					{/if}
					<input {...verifyEmail.fields.email.as('hidden', target)} />
					<div class="grid gap-2">
						<Label for="otp" class="sr-only">6-digit code</Label>
						<Input
							{...verifyEmail.fields.otp.as('text')}
							id="otp"
							oninput={onInput}
							inputmode="numeric"
							autocomplete="one-time-code"
							maxlength={6}
							placeholder="000000"
							class="h-14 text-center font-mono text-2xl tracking-[0.5em]"
							autofocus
							required
						/>
						{#each verifyEmail.fields.otp.issues() ?? [] as issue (issue.message)}
							<p class="text-sm text-destructive">{issue.message}</p>
						{/each}
					</div>
					<p class="text-xs text-muted-foreground">
						The code expires in 10 minutes. Check spam if you don't see it.
					</p>
				</Card.Content>
			</form>

			<Card.Footer class="flex-col gap-3">
				<Button
					type="submit"
					form="verify-form"
					class="w-full"
					loading={verifyEmail.pending > 0}
					disabled={code.length !== 6 || !target}
				>
					Verify
				</Button>
				<Button
					type="button"
					variant="outline"
					class="w-full"
					loading={resending}
					disabled={cooldown > 0 || !target}
					onclick={resend}
				>
					{cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
				</Button>
				<a
					href={resolve('/login')}
					class="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
				>
					Use a different email
				</a>
			</Card.Footer>
		</Card.Root>
	</div>
</div>
