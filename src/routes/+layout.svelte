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
