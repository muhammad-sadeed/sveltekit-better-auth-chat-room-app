<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import { ModeWatcher, mode } from 'mode-watcher';
	import type { LayoutProps } from './$types';
	import { Toaster, toast } from '@yusufceng1z/ding-svelte';
	import DesktopUpdate from '#lib/components/desktop-update.svelte';
	import { page } from '$app/state';
	import { X } from '@lucide/svelte';
	import { onNavigate } from '$app/navigation';
	import { onMount } from 'svelte';
	import { isAndroidApp } from '#lib/android.ts';
	import { heartbeat } from '#lib/social.remote.ts';

	let { data, children }: LayoutProps = $props();

	const SEO_DESCRIPTION =
		'Create a private chat room, share its code, and talk browser to browser over WebRTC. Add friends by username and send direct messages.';
	const PUBLIC_PATHS = ['/login'];

	// Site banner: dismissible per browser session, keyed by its text. Never on pop-out overlays.
	let dismissed = $state('');
	onMount(() => (dismissed = sessionStorage.getItem('banner-dismissed') ?? ''));
	const banner = $derived(
		data.banner && page.url.searchParams.get('overlay') !== '1' && dismissed !== data.banner.text
			? data.banner
			: null
	);
	function dismiss() {
		if (!banner) return;
		const text = banner.text; // read first: setting `dismissed` makes `banner` null
		dismissed = text;
		sessionStorage.setItem('banner-dismissed', text);
	}

	// Follow the app's light/dark toggle, not just the OS setting.
	$effect(() => toast.configure({ theme: mode.current ?? 'system' }));

	// Records the Android app flag from `?source=twa` on first load.
	onMount(isAndroidApp);

	// Presence for friends' online dots: ping while this tab is visible (no-op when signed out).
	onMount(() => {
		const ping = () => {
			// /login: nobody to mark online.
			if (document.visibilityState === 'visible' && location.pathname !== '/login')
				heartbeat().catch(() => {});
		};
		ping();
		const timer = setInterval(ping, 60_000);
		document.addEventListener('visibilitychange', ping);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', ping);
		};
	});

	// Crossfade between pages with the native View Transitions API (no-op where unsupported).
	onNavigate((navigation) => {
		if (!document.startViewTransition) return;
		return new Promise((resolve) => {
			document.startViewTransition(async () => {
				resolve();
				await navigation.complete;
			});
		});
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<meta name="description" content={SEO_DESCRIPTION} />
	<meta property="og:site_name" content="P2P Chat" />
	<meta property="og:type" content="website" />
	<meta property="og:title" content="P2P Chat · Private chat rooms, browser to browser" />
	<meta property="og:description" content={SEO_DESCRIPTION} />
	<meta property="og:url" content={page.url.origin + page.url.pathname} />
	<meta property="og:image" content={page.url.origin + '/og.png'} />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta property="og:image:alt" content="P2P Chat: a room chat with a shareable code" />
	<meta name="twitter:card" content="summary_large_image" />
	{#if PUBLIC_PATHS.includes(page.url.pathname)}
		<link rel="canonical" href={page.url.origin + page.url.pathname} />
	{:else}
		<!-- Signed-in / one-off pages (rooms, DMs, reset links) stay out of search results. -->
		<meta name="robots" content="noindex" />
	{/if}
</svelte:head>

<ModeWatcher />
<Toaster position="bottom-right" />
<DesktopUpdate />
{#if banner}
	<div
		role="status"
		class={[
			'flex items-center gap-2 px-4 py-1.5 text-sm',
			banner.tone === 'warning'
				? 'bg-amber-500/15 text-amber-900 dark:text-amber-200'
				: 'bg-primary/10 text-foreground'
		]}
	>
		<span class="min-w-0 flex-1 text-center break-words">{banner.text}</span>
		<button
			type="button"
			class="shrink-0 opacity-70 hover:opacity-100"
			aria-label="Dismiss"
			onclick={dismiss}
		>
			<X class="size-4" />
		</button>
	</div>
{/if}
{@render children()}
