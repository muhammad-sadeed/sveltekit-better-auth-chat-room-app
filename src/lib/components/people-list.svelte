<script lang="ts">
	import { tick } from 'svelte';
	import { Mic, MicOff } from '@lucide/svelte';
	import FriendAction from '#lib/components/friend-action.svelte';
	import { friends } from '#lib/social.remote.ts';

	// Who's in the room. A native popover like person-menu.svelte, so Escape and outside clicks
	// close it and focus goes back to the button.
	let {
		people,
		voices
	}: {
		people: { key: string; name: string; verified: boolean }[];
		/** Name → muted, for those in voice. 'You' is me. */
		voices: Map<string, boolean>;
	} = $props();

	let el: HTMLDivElement;
	// Rows exist only while open: nothing is fetched before that.
	let shown = $state(false);

	export async function open(anchor: HTMLElement) {
		shown = true;
		el.showPopover();
		friends()
			.refresh()
			.catch(() => {}); // the buttons still work without it, the server decides
		await tick();
		const a = anchor.getBoundingClientRect();
		el.style.left = `${Math.max(8, Math.min(a.left, innerWidth - el.offsetWidth - 8))}px`;
		el.style.top = `${a.bottom + 4}px`;
		el.style.maxHeight = `min(24rem, ${innerHeight - a.bottom - 12}px)`;
		el.focus();
	}
</script>

{#snippet mic(name: string)}
	<span class="flex size-4 shrink-0 justify-center">
		{#if voices.get(name) === true}
			<MicOff class="size-3.5" aria-hidden="true" /><span class="sr-only">In voice, muted</span>
		{:else if voices.get(name) === false}
			<Mic class="size-3.5 text-emerald-500" aria-hidden="true" /><span class="sr-only"
				>In voice</span
			>
		{/if}
	</span>
{/snippet}

<div
	bind:this={el}
	popover="auto"
	tabindex="-1"
	role="dialog"
	aria-label="People here"
	ontoggle={(e) => (shown = e.newState === 'open')}
	class="fixed inset-auto m-0 w-72 max-w-[calc(100vw-1rem)] flex-col overflow-y-auto rounded-2xl border bg-popover p-2 text-popover-foreground shadow-md outline-none open:flex"
>
	{#if shown}
		<ul class="flex flex-col">
			<li class="flex min-h-10 shrink-0 items-center gap-2 px-1 text-sm">
				{@render mic('You')}
				<span class="font-medium">You</span>
			</li>
			{#each people as p (p.key)}
				<li class="flex min-h-10 shrink-0 items-center gap-2 px-1 text-sm">
					{@render mic(p.name)}
					<span class={['min-w-0 flex-1 truncate', !p.verified && 'text-muted-foreground']}>
						{p.name}
					</span>
					{#if p.verified}
						<!-- done: the button is gone, keep focus (and Escape's way back) in the list. -->
						<FriendAction
							username={p.name.slice(1)}
							compact
							done={() => el.matches(':popover-open') && el.focus()}
						/>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>
