<script lang="ts">
	import { tick } from 'svelte';
	import { REACTIONS, type Reaction } from '#lib/chat/protocol.ts';

	// One shared native popover: Escape and outside clicks close it for free, and being in the
	// top layer it isn't clipped by the message list.
	let el: HTMLDivElement;
	let pick: (emoji: Reaction) => void = () => {};

	export async function open(anchor: HTMLElement, onPick: (emoji: Reaction) => void) {
		pick = onPick;
		el.showPopover();
		await tick();
		const a = anchor.getBoundingClientRect();
		const { offsetWidth: w, offsetHeight: h } = el;
		const left = a.left + a.width / 2 - w / 2;
		el.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
		el.style.top = `${a.top - h - 4 >= 8 ? a.top - h - 4 : a.bottom + 4}px`;
		el.querySelector('button')?.focus();
	}
</script>

<div
	bind:this={el}
	popover="auto"
	role="group"
	aria-label="Reactions"
	class="fixed inset-auto m-0 gap-0.5 rounded-full border bg-popover p-1 text-popover-foreground shadow-md open:flex"
>
	{#each REACTIONS as emoji (emoji)}
		<button
			type="button"
			class="flex size-9 items-center justify-center rounded-full text-lg hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none"
			aria-label="React {emoji}"
			onclick={() => {
				el.hidePopover();
				pick(emoji);
			}}
		>
			{emoji}
		</button>
	{/each}
</div>
