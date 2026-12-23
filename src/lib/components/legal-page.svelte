<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import Logo from '#lib/components/logo.svelte';
	import { LEGAL_UPDATED } from '#lib/legal.ts';

	// Edge-cached for everyone, like /login: no user data here.
	let { title, children }: { title: string; children: Snippet } = $props();
	const link = 'underline-offset-4 hover:text-foreground hover:underline';
</script>

<svelte:head><title>{title} · Burble</title></svelte:head>

<div class="mx-auto flex w-full max-w-2xl flex-col px-6 py-8">
	<header class="flex items-center justify-between gap-4">
		<a
			href={resolve('/')}
			aria-label="burble home"
			class="rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
		>
			<Logo wordmark />
		</a>
		<nav class="flex gap-4 text-sm text-muted-foreground">
			<a href={resolve('/privacy')} class={link}>Privacy</a>
			<a href={resolve('/terms')} class={link}>Terms</a>
		</nav>
	</header>

	<main
		class="py-10 leading-relaxed break-words [&_a]:underline [&_a]:underline-offset-4 [&_h2]:mt-10 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:tracking-tight [&_li]:pl-1 [&_p]:mt-3 [&_strong]:font-medium [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5"
	>
		<h1 class="text-3xl font-semibold tracking-tight">{title}</h1>
		<p class="text-sm text-muted-foreground">Last updated {LEGAL_UPDATED}</p>
		{@render children()}
	</main>
</div>
