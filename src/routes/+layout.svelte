<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import { ModeWatcher } from 'mode-watcher';
	import type { LayoutProps } from './$types';
	import { Toaster } from '#lib/components/ui/sonner/index.js';
	import DesktopUpdate from '#lib/components/desktop-update.svelte';
	import { onNavigate } from '$app/navigation';

	let { children }: LayoutProps = $props();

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
<Toaster />
<DesktopUpdate />
{@render children()}
