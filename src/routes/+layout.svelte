<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import { ModeWatcher, mode } from 'mode-watcher';
	import type { LayoutProps } from './$types';
	import { Toaster, toast } from '@yusufceng1z/ding-svelte';
	import DesktopUpdate from '#lib/components/desktop-update.svelte';
	import BottomNav from '#lib/components/bottom-nav.svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import Logo from '#lib/components/logo.svelte';
	import { X } from '@lucide/svelte';
	import { goto, onNavigate } from '$app/navigation';
	import { onMount, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { isAndroidApp } from '#lib/android.ts';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { heartbeat } from '#lib/social.remote.ts';
	import { call } from '#lib/chat/call.svelte.ts';
	import { watchNotifications } from '#lib/notify.svelte.ts';
	import { refreshPush, watchPush } from '#lib/push.svelte.ts';
	import { LEGAL_PAGES } from '#lib/legal.ts';

	let { data, children }: LayoutProps = $props();

	const SEO_DESCRIPTION =
		'Create a private chat room, share its code, and talk browser to browser over WebRTC. Add friends by username and send direct messages.';
	const PUBLIC_PATHS = ['/login', ...LEGAL_PAGES];

	// Site banner: dismissible per browser session, keyed by its text. Never on pop-out overlays.
	let dismissed = $state('');
	onMount(() => (dismissed = sessionStorage.getItem('banner-dismissed') ?? ''));
	const banner = $derived(
		data.banner && page.url.searchParams.get('overlay') !== '1' && dismissed !== data.banner.text
			? data.banner
			: null
	);
	// In flow above the page: full-height pages subtract it, so their composer stays on screen.
	let bannerH = $state(0);
	$effect(() => {
		document.documentElement.style.setProperty('--banner-h', `${banner ? bannerH : 0}px`);
	});
	function dismiss() {
		if (!banner) return;
		const text = banner.text; // read first: setting `dismissed` makes `banner` null
		dismissed = text;
		sessionStorage.setItem('banner-dismissed', text);
	}

	const desktop = new MediaQuery('(min-width: 768px)');
	const sidebar = $derived(
		(page.route.id === '/' || page.route.id === '/dm/[username]') &&
			!page.url.searchParams.has('overlay')
	);

	// Phone tab bar: only on the tab pages themselves (not their error pages or pop-outs).
	const TABS = ['/', '/friends', '/settings'];
	const tabs = $derived(
		TABS.includes(page.route.id ?? '') && !page.error && !page.url.searchParams.has('overlay')
	);

	// Follow the app's light/dark toggle, not just the OS setting.
	$effect(() => toast.configure({ theme: mode.current ?? 'system' }));

	// Records the Android app flag from `?source=twa` on first load.
	onMount(isAndroidApp);

	// Voice calls: no call bar (or ring polling) in pop-outs or before the user is fully signed in.
	const NO_CALLS = ['/login', '/verify', '/welcome', '/forgot', '/reset'];
	const callsOff = $derived(
		page.url.searchParams.has('overlay') ||
			NO_CALLS.includes(page.url.pathname) ||
			// Often signed-out visitors, and asking for friends or calls would send them to /login.
			// Someone here during a call keeps it.
			((LEGAL_PAGES.includes(page.url.pathname) || !!page.error) && !call.friend)
	);
	onMount(() => call.watch(() => callsOff));
	// Friend requests, new DMs and missed calls as toasts (same pages as calls; one watcher per tab).
	onMount(() => watchNotifications(() => callsOff));

	// Notifications while Burble is closed (Web Push). Again after each sign-in or sign-out, also where
	// those land on /login, /verify or /welcome: the account may differ.
	onMount(watchPush);
	$effect(() => {
		void (callsOff && page.url.pathname);
		// Untracked: it reads the page's address, which would repeat it on every navigation.
		untrack(refreshPush).catch(() => {}); // next load tries again
	});
	// A clicked notification: the service worker asks which tab can take it, then tells it where to go.
	onMount(() => {
		const onMessage = (e: MessageEvent) => {
			if (e.data?.free && page.route.id !== '/room/[code]' && !page.url.searchParams.has('overlay'))
				e.ports[0]?.postMessage(true);
			else if (typeof e.data?.goto === 'string' && e.data.goto !== location.pathname)
				void goto(e.data.goto);
		};
		navigator.serviceWorker?.addEventListener('message', onMessage);
		return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
	});

	// Connectivity. Rooms show their own offline status, so no toast there (shown after leaving, if
	// still offline). Offline shorter than 2s (flapping) shows nothing; "Back online" only follows a
	// shown "You're offline".
	let offline = $state(false);
	let offlineShown = false;
	onMount(() => {
		offline = !navigator.onLine;
		const down = () => (offline = true);
		const up = () => {
			offline = false;
			if (!offlineShown) return;
			offlineShown = false;
			toast.dismiss('offline');
			toast.success('Back online', { id: 'online' });
		};
		addEventListener('offline', down);
		addEventListener('online', up);
		return () => {
			removeEventListener('offline', down);
			removeEventListener('online', up);
		};
	});
	$effect(() => {
		if (!offline || page.route.id === '/room/[code]') return;
		const t = setTimeout(() => {
			offlineShown = true;
			toast.warning("You're offline", {
				id: 'offline',
				duration: 0,
				description: 'Waiting for the network'
			});
		}, 2000);
		return () => clearTimeout(t);
	});

	// Presence for friends' online dots: ping while this tab is visible (no-op when signed out).
	onMount(() => {
		const ping = () => {
			// Public pages: nobody to mark online.
			if (document.visibilityState === 'visible' && !PUBLIC_PATHS.includes(location.pathname))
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
	// Between phone tabs the pages slide instead, in the direction of the tab.
	onNavigate((navigation) => {
		if (!document.startViewTransition) return;
		const from = TABS.indexOf(navigation.from?.route.id ?? '');
		const to = TABS.indexOf(navigation.to?.route.id ?? '');
		if (from >= 0 && from === to) return; // the current tab again: nothing to animate
		const slides = !desktop.current && from >= 0 && to >= 0;
		return new Promise((resolve) => {
			document.startViewTransition(async () => {
				resolve();
				await navigation.complete;
				// Kept until the next navigation: removing it earlier would replay the page's own fade-in.
				if (slides) document.documentElement.dataset.slide = to > from ? 'right' : 'left';
				else delete document.documentElement.dataset.slide;
			});
		});
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<meta name="description" content={SEO_DESCRIPTION} />
	<meta property="og:site_name" content="Burble" />
	<meta property="og:type" content="website" />
	<meta property="og:title" content="Burble · Private chat rooms, browser to browser" />
	<meta property="og:description" content={SEO_DESCRIPTION} />
	<meta property="og:url" content={page.url.origin + page.url.pathname} />
	<meta property="og:image" content={page.url.origin + '/og.png'} />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta property="og:image:alt" content="Burble: a room chat with a shareable code" />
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
<div class={sidebar ? 'md:flex md:h-dvh md:flex-col' : 'contents'}>
	<!-- Loaded on first call or ring: most page views never need the call bar's code. -->
	{#if !callsOff && (call.friend || call.incoming)}
		{#await import('#lib/components/call-bar.svelte') then { default: CallBar }}
			<CallBar />
		{/await}
	{/if}
	{#if banner}
		<div
			bind:offsetHeight={bannerH}
			role="status"
			class={[
				'flex items-center gap-2 px-4 py-1.5 text-sm max-md:[view-transition-name:site-banner]',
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
	<!-- Desktop: friends sidebar beside home and DMs (not the pop-out overlay). The column is rendered server-side (CSS shows it from md up) so nothing shifts on hydration; the list itself mounts only on desktop. -->
	{#if sidebar}
		<div class="md:flex md:min-h-0 md:flex-1">
			<aside class="hidden w-75 shrink-0 border-r bg-card md:block">
				{#snippet sidebarSkeleton()}
					<div class="box-content flex h-8 items-center justify-between px-4 pt-4">
						<a href={resolve('/')} aria-label="Home"><Logo wordmark /></a>
						<span class="size-8"></span>
					</div>
					<h2 class="px-4 pt-3 pb-2 text-lg font-semibold tracking-tight">Chats</h2>
					{#each [0, 1, 2, 3] as i (i)}
						<div class="flex items-center gap-3 px-4 py-2.5">
							<Skeleton class="size-10 rounded-full" />
							<div class="flex flex-1 flex-col gap-1.5">
								<Skeleton class="h-3.5 w-24" />
								<Skeleton class="h-3 w-36" />
							</div>
						</div>
					{/each}
				{/snippet}
				<!-- The list's code loads only on desktop (mobile never shows it). -->
				{#if desktop.current}
					{#await import('#lib/components/friends-sidebar.svelte')}
						{@render sidebarSkeleton()}
					{:then { default: FriendsSidebar }}
						<FriendsSidebar />
					{/await}
				{:else}
					{@render sidebarSkeleton()}
				{/if}
			</aside>
			<div class="min-w-0 md:flex-1 md:overflow-y-auto">{@render children()}</div>
		</div>
	{:else}
		{@render children()}
	{/if}
</div>
{#if tabs}
	<BottomNav />
{/if}
