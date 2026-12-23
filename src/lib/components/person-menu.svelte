<script lang="ts">
	import { tick } from 'svelte';
	import { Ban } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import FriendAction from '#lib/components/friend-action.svelte';
	import { friends } from '#lib/social.remote.ts';

	// One shared native popover, like reaction-picker.svelte.
	let { onblock }: { onblock: (handle: string) => void } = $props();

	let el: HTMLDivElement;
	/** Without the @. Set on first open; nothing is fetched before that. */
	let username = $state('');

	/** `handle` is an @username from a verified ticket. */
	export async function open(anchor: HTMLElement, handle: string) {
		username = handle.slice(1);
		el.showPopover();
		friends()
			.refresh()
			.catch(() => {}); // the button still works without it, the server decides
		await tick();
		const a = anchor.getBoundingClientRect();
		const { offsetWidth: w, offsetHeight: h } = el;
		el.style.left = `${Math.max(8, Math.min(a.left, innerWidth - w - 8))}px`;
		// Pinned by the edge next to the name: the height changes when friends() answers.
		const below = a.bottom + 4 + h <= innerHeight - 8;
		el.style.top = below ? `${a.bottom + 4}px` : 'auto';
		el.style.bottom = below ? 'auto' : `${innerHeight - a.top + 4}px`;
		el.focus(); // not the button: it goes away if friends() says we're friends already
	}
</script>

<div
	bind:this={el}
	popover="auto"
	tabindex="-1"
	role="dialog"
	aria-labelledby="person-menu-name"
	class="fixed inset-auto m-0 w-56 flex-col gap-2 rounded-2xl border bg-popover p-3 text-popover-foreground shadow-md outline-none open:flex"
>
	<p id="person-menu-name" class="truncate text-sm font-medium">@{username}</p>
	{#if username}
		<FriendAction
			{username}
			shown={() => el.matches(':popover-open')}
			done={() => el.hidePopover()}
		/>
		<Button
			size="sm"
			variant="ghost"
			class="-mx-2 justify-start px-2 text-muted-foreground"
			onclick={() => {
				el.hidePopover(); // focus goes back to the name, and to it again after the dialog
				onblock(`@${username}`);
			}}
		>
			<Ban />
			Block
		</Button>
	{/if}
</div>
