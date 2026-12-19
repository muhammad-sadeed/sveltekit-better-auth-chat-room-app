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

	let { children }: LayoutProps = $props();

	// Follow the app's light/dark toggle, not just the OS setting.
	$effect(() => toast.configure({ theme: mode.current ?? 'system' }));

	// Records the Android app flag from `?source=twa` on first load.
	onMount(isAndroidApp);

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
