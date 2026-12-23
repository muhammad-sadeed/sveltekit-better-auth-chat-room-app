<script lang="ts">
	import { onMount } from 'svelte';
	import { slide } from 'svelte/transition';
	import { prefersReducedMotion } from 'svelte/motion';
	import { X } from '@lucide/svelte';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { declinePush, hasChosen, push, turnOnPush } from '#lib/push.svelte.ts';

	// Offered to each account until it's answered or dismissed once; Settings keeps the switch.
	let { userId }: { userId: string } = $props();
	let undecided = $state(false);
	let busy = $state(false);
	onMount(() => void (undecided = !hasChosen(userId)));

	function dismiss() {
		undecided = false;
		declinePush(userId);
	}

	async function turnOn() {
		busy = true;
		try {
			await turnOnPush();
			if (push.state === 'on') toast.success('Notifications are on');
		} catch {
			toast.error("Couldn't turn on notifications");
		} finally {
			busy = false;
		}
	}
</script>

{#if undecided && push.state === 'off'}
	<div
		class="flex items-center gap-2 rounded-2xl border bg-card py-2 pr-2 pl-4 text-sm shadow-xs"
		transition:slide={{ duration: prefersReducedMotion.current ? 0 : 200 }}
	>
		<span class="min-w-0 flex-1">Get notified when friends message you</span>
		<Button size="sm" loading={busy} onclick={turnOn}>Turn on</Button>
		<Button
			variant="ghost"
			size="icon-sm"
			class="text-muted-foreground"
			aria-label="Dismiss"
			title="Dismiss"
			onclick={dismiss}
		>
			<X />
		</Button>
	</div>
{/if}
