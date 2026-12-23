<script lang="ts">
	// Signed-out /login HTML is edge-cached (Vercel-CDN-Cache-Control in hooks.server.ts) and served to
	// everyone: never add per-user data to its loads (this page's or the root layout's).
	import { onMount } from 'svelte';
	import Logo from '#lib/components/logo.svelte';
	import { resolve } from '$app/paths';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import ChatBackdrop from '#lib/components/chat-backdrop.svelte';
	import { signIn, signInWithGoogle, signUp } from '#lib/auth.remote.ts';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { startAscii } from '#lib/ascii.ts';

	let isSignUp = $state(false);
	const confirmValue = $derived(signUp.fields.confirm.value() ?? '');
	const mismatch = $derived(
		confirmValue !== '' && confirmValue !== (signUp.fields.password.value() ?? '')
	);

	$effect(() => {
		if (signUp.result?.error) {
			toast.error(signUp.result.error);
		}
		if (signIn.result?.error) {
			toast.error(signIn.result.error);
		}
	});

	let panel: HTMLDivElement;
	let pre: HTMLPreElement;
	onMount(() => startAscii(panel, pre));

	// Static (no user data): structured data for search engines.
	const jsonLd =
		'<script type="application/ld+json">' +
		JSON.stringify({
			'@context': 'https://schema.org',
			'@type': 'WebApplication',
			name: 'Burble',
			applicationCategory: 'CommunicationApplication',
			operatingSystem: 'Web, Windows, Android',
			description:
				'Private chat rooms that connect browser to browser over WebRTC, with friends and direct messages.',
			offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }
		}) +
		'</' +
		'script>';
</script>

<svelte:head>
	<title>Burble · Private chat rooms, browser to browser</title>
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- static string, no user data -->
	{@html jsonLd}
</svelte:head>

<div class="relative flex min-h-screen items-center justify-center px-6 py-10">
	<ChatBackdrop />

	<div
		class="relative grid w-full max-w-104 overflow-hidden rounded-3xl border border-foreground/10 bg-card shadow-2xl lg:max-w-208 lg:grid-cols-2"
	>
		<div
			bind:this={panel}
			class="relative hidden border-r border-foreground/10 bg-background/40 lg:block"
		>
			<pre
				bind:this={pre}
				aria-hidden="true"
				class="absolute inset-0 m-0 overflow-hidden font-mono text-[12px] leading-3.5 text-foreground/50 select-none"></pre>
		</div>

		<Card.Root
			class="animate-in rounded-none border-0 bg-transparent shadow-none ring-0 duration-300 fill-mode-both fade-in slide-in-from-bottom-1 motion-reduce:animate-none"
		>
			<div class="px-6 pt-2"><Logo wordmark class="size-6" /></div>
			<Card.Header>
				<Card.Title>{isSignUp ? 'Create an account' : 'Sign in'}</Card.Title>
				<Card.Description>
					{isSignUp
						? 'Private rooms and messages with your friends'
						: 'Start a room or pick up a conversation'}
				</Card.Description>
			</Card.Header>

			<Card.Content class="grid gap-6">
				<!-- Sliding segmented control for switching modes -->
				<div
					class="relative grid grid-cols-2 rounded-full bg-muted p-1 text-sm font-medium"
					role="group"
					aria-label="Switch between login and sign up"
				>
					<span
						class="pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-background shadow-sm ring-1 ring-foreground/5 transition-transform duration-300 ease-out motion-reduce:transition-none {isSignUp
							? 'translate-x-full'
							: 'translate-x-0'}"
					></span>
					<button
						type="button"
						aria-pressed={!isSignUp}
						class="relative z-10 rounded-full py-1.5 transition-colors {!isSignUp
							? 'text-foreground'
							: 'text-muted-foreground hover:text-foreground'}"
						onclick={() => (isSignUp = false)}
					>
						Login
					</button>
					<button
						type="button"
						aria-pressed={isSignUp}
						class="relative z-10 rounded-full py-1.5 transition-colors {isSignUp
							? 'text-foreground'
							: 'text-muted-foreground hover:text-foreground'}"
						onclick={() => (isSignUp = true)}
					>
						Sign up
					</button>
				</div>

				{#if isSignUp}
					<form id="auth-form" {...signUp}>
						<div class="flex flex-col gap-6">
							<div class="grid gap-2">
								<Label for="name">Name</Label>
								<Input
									{...signUp.fields.name.as('text')}
									id="name"
									placeholder="Your name"
									autocomplete="name"
									maxlength={40}
									required
								/>
								{#each signUp.fields.name.issues() ?? [] as issue (issue.message)}
									<p class="text-sm text-destructive">{issue.message}</p>
								{/each}
							</div>
							<div class="grid gap-2">
								<Label for="email">Email</Label>
								<Input
									{...signUp.fields.email.as('email')}
									id="email"
									placeholder="m@example.com"
									autocomplete="email"
									required
								/>
								{#each signUp.fields.email.issues() ?? [] as issue (issue.message)}
									<p class="text-sm text-destructive">{issue.message}</p>
								{/each}
							</div>
							<div class="grid gap-2">
								<Label for="password">Password</Label>
								<Input
									{...signUp.fields.password.as('password')}
									id="password"
									placeholder="Password"
									autocomplete="new-password"
									required
								/>
								{#each signUp.fields.password.issues() ?? [] as issue (issue.message)}
									<p class="text-sm text-destructive">{issue.message}</p>
								{:else}
									<p class="text-sm text-muted-foreground">At least 8 characters</p>
								{/each}
							</div>
							<div class="grid gap-2">
								<Label for="confirm">Confirm password</Label>
								<Input
									{...signUp.fields.confirm.as('password')}
									id="confirm"
									placeholder="Type it again"
									autocomplete="new-password"
									aria-invalid={mismatch || undefined}
									required
								/>
								{#if mismatch}
									<p class="text-sm text-destructive">Passwords don't match</p>
								{:else}
									{#each signUp.fields.confirm.issues() ?? [] as issue (issue.message)}
										<p class="text-sm text-destructive">{issue.message}</p>
									{/each}
								{/if}
							</div>
						</div>
					</form>
				{:else}
					<form id="auth-form" {...signIn}>
						<div class="flex flex-col gap-6">
							<div class="grid gap-2">
								<Label for="email">Email</Label>
								<Input
									{...signIn.fields.email.as('email')}
									id="email"
									placeholder="m@example.com"
									autocomplete="email"
									required
								/>
								{#each signIn.fields.email.issues() ?? [] as issue (issue.message)}
									<p class="text-sm text-destructive">{issue.message}</p>
								{/each}
							</div>
							<div class="grid gap-2">
								<div class="flex items-center justify-between">
									<Label for="password">Password</Label>
									<a
										href={resolve('/forgot')}
										class="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
									>
										Forgot password?
									</a>
								</div>
								<Input
									{...signIn.fields.password.as('password')}
									id="password"
									placeholder="Password"
									autocomplete="current-password"
									required
								/>
							</div>
						</div>
					</form>
				{/if}
			</Card.Content>

			<Card.Footer class="flex-col gap-4">
				<Button
					type="submit"
					form="auth-form"
					class="w-full"
					loading={isSignUp ? signUp.pending > 0 : signIn.pending > 0}
					disabled={isSignUp && mismatch}
				>
					{isSignUp ? 'Create account' : 'Login'}
				</Button>

				<div class="flex w-full items-center gap-3">
					<span class="h-px flex-1 bg-border"></span>
					<span class="text-xs text-muted-foreground">or</span>
					<span class="h-px flex-1 bg-border"></span>
				</div>

				<form {...signInWithGoogle} class="w-full">
					<Button
						type="submit"
						variant="outline"
						class="w-full"
						loading={signInWithGoogle.pending > 0}
					>
						Continue with Google
					</Button>
				</form>

				<!-- In both modes: Google also creates an account from "Sign in". -->
				<p class="text-center text-xs text-muted-foreground">
					By creating an account you agree to the
					<a href={resolve('/terms')} class="underline underline-offset-4 hover:text-foreground"
						>Terms</a
					>
					and
					<a href={resolve('/privacy')} class="underline underline-offset-4 hover:text-foreground"
						>Privacy Policy</a
					>
				</p>
			</Card.Footer>
		</Card.Root>
	</div>
</div>
