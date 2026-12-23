<script lang="ts">
	import { Mic, MicOff, Phone, PhoneOff } from '@lucide/svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { Button } from '#lib/components/ui/button/index.js';
	import Avatar from '#lib/components/avatar.svelte';
	import { call } from '#lib/chat/call.svelte.ts';

	// Ticks the duration timer only while connected.
	let now = $state(Date.now());
	$effect(() => {
		if (!call.connectedAt) return;
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});

	const duration = $derived.by(() => {
		const s = Math.max(0, Math.floor((now - (call.connectedAt ?? now)) / 1000));
		const m = Math.floor(s / 60);
		return `${m}:${String(s % 60).padStart(2, '0')}`;
	});

	const talking = $derived(!!call.room?.voiceList.some((v) => v.speaking));
	const meTalking = $derived(!!call.room?.selfSpeaking);
	const glow = 'ring-2 ring-emerald-500 shadow-[0_0_8px] shadow-emerald-500/60';

	// The DM page shows its own banner for that friend's ring.
	const ring = $derived(
		call.incoming &&
			call.incoming.username !== call.friend?.username &&
			page.url.pathname !== `/dm/${call.incoming.username}`
			? call.incoming
			: null
	);
	// Below md the bar is in flow; full-height pages subtract it (--call-bar-h) so their composer stays on screen.
	let barH = $state(0);
	$effect(() => {
		const root = document.documentElement.style;
		root.setProperty('--call-bar-h', `${barH}px`);
		return () => root.removeProperty('--call-bar-h');
	});
</script>

{#if call.friend || ring}
	<div
		bind:offsetHeight={barH}
		class="sticky top-0 z-50 flex flex-col border-b bg-card max-md:[view-transition-name:call-bar] md:fixed md:top-2 md:left-1/2 md:w-max md:max-w-[calc(100%-2rem)] md:-translate-x-1/2 md:gap-1 md:border-0 md:bg-transparent"
	>
		{#if call.friend}
			{@const f = call.friend}
			<div
				role="status"
				class="flex items-center gap-2 bg-card py-1 pr-2 pl-4 text-sm md:rounded-full md:border md:pr-1 md:pl-3 md:shadow-md"
			>
				<span
					class={[
						'size-2 shrink-0 rounded-full',
						call.status === 'connected' ? 'bg-emerald-500' : 'animate-pulse bg-amber-500'
					]}
				></span>
				<a
					href={resolve('/dm/[username]', { username: f.username })}
					class={[
						'min-w-0 truncate rounded-full px-1.5 font-medium transition-shadow hover:underline',
						talking && glow
					]}
					title={talking ? `${f.name} is speaking` : undefined}>{f.name}</a
				>
				<span class="flex-1 shrink-0 text-muted-foreground tabular-nums md:flex-none">
					{call.status === 'connected'
						? duration
						: call.status === 'ringing'
							? 'Ringing…'
							: 'Connecting…'}
				</span>
				<Button
					variant={call.muted ? 'secondary' : 'ghost'}
					size="icon-sm"
					class={['rounded-full text-muted-foreground', meTalking && glow]}
					data-speaking={meTalking || undefined}
					onclick={() => call.toggleMute()}
					disabled={!call.room?.inVoice}
					aria-pressed={call.muted}
					title={call.muted ? 'Unmute' : 'Mute'}
					aria-label="Mute microphone"
				>
					{#if call.muted}<MicOff />{:else}<Mic />{/if}
				</Button>
				<Button
					variant="destructive"
					size="icon-sm"
					class="rounded-full"
					onclick={() => call.hangup()}
					title="Hang up"
					aria-label="Hang up"
				>
					<PhoneOff />
				</Button>
			</div>
		{/if}
		{#if ring}
			<div
				role="alert"
				class="flex items-center gap-2 bg-card py-1 pr-2 pl-4 text-sm md:rounded-full md:border md:pr-1 md:pl-1 md:shadow-md"
			>
				<Avatar name={ring.name} image={ring.image} class="size-7" />
				<span class="min-w-0 flex-1 truncate md:flex-none"
					><span class="font-medium">{ring.name}</span> is calling</span
				>
				<Button
					size="icon-sm"
					class="rounded-full bg-emerald-600 text-white hover:bg-emerald-600/90"
					onclick={() => call.accept(ring.username, ring.name)}
					title="Accept"
					aria-label="Accept call from {ring.name}"
				>
					<Phone />
				</Button>
				<Button
					variant="destructive"
					size="icon-sm"
					class="rounded-full"
					onclick={() => call.decline(ring.username)}
					title="Decline"
					aria-label="Decline call from {ring.name}"
				>
					<PhoneOff />
				</Button>
			</div>
		{/if}
	</div>
{/if}
