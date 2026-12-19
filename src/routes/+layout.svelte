<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import { ModeWatcher, mode } from 'mode-watcher';
	import type { LayoutProps } from './$types';
	import { Toaster, toast } from '@yusufceng1z/ding-svelte';
	import DesktopUpdate from '#lib/components/desktop-update.svelte';
	import { onNavigate } from '$app/navigation';
	import { onMount } from 'svelte';
	import { isAndroidApp } from '#lib/android.ts';
	import { heartbeat } from '#lib/social.remote.ts';

	let { children }: LayoutProps = $props();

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
{@render children()}
