<script lang="ts">
	import { tick, type Component } from 'svelte';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { Copy } from '@lucide/svelte';
	import { REACTIONS, type Reaction } from '#lib/chat/protocol.ts';

	type Item = { label: string; icon: Component; run: () => void };
	type Options = {
		react?: (emoji: Reaction) => void;
		items?: Item[];
		copy?: string;
		/** Below Copy. */
		more?: Item[];
		/** Opened by a click, not a press and hold: move the focus into it (and back). */
		focus?: boolean;
		/** What the options are for. */
		label?: string;
	};

	// The long-press menu: one shared native popover, like reaction-picker. `manual`, because an
	// `auto` one is light-dismissed by the release of the very press that opened it.
	let el: HTMLDivElement;
	let shown = $state(false);
	let react: Options['react'] = $state.raw();
	let items: Item[] = $state.raw([]);
	let label = $state('');
	let back: HTMLElement | undefined;
	/** The button whose press just closed its own menu: the click that follows mustn't reopen it. */
	let toggled: HTMLElement | undefined;
	/** Whether the last press began on the menu. */
	let inside = false;

	export async function open(anchor: HTMLElement, options: Options) {
		if (options.focus && anchor === toggled) return void (toggled = undefined);
		const { copy } = options;
		react = options.react;
		label = options.label ?? 'Message options';
		items = [
			...(options.items ?? []),
			...(copy ? [{ label: 'Copy', icon: Copy, run: () => copyText(copy) }] : []),
			...(options.more ?? [])
		];
		if (!react && !items.length) return;
		el.showPopover();
		shown = true;
		await tick();
		const a = anchor.getBoundingClientRect();
		const { offsetWidth: w, offsetHeight: h } = el;
		const left = a.left + a.width / 2 - w / 2;
		const top = a.top - h - 4 >= 8 ? a.top - h - 4 : a.bottom + 4;
		el.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
		el.style.top = `${Math.max(8, Math.min(top, innerHeight - h - 8))}px`;
		back = options.focus ? anchor : undefined;
		if (back) el.querySelector('button')?.focus();
	}

	function close() {
		if (!shown) return;
		shown = false;
		if (el.contains(document.activeElement)) back?.focus();
		el.hidePopover();
	}

	function onpress(e: PointerEvent) {
		const target = e.target as Node;
		toggled = shown && back?.contains(target) ? back : undefined;
		inside = el.contains(target);
		if (!inside) close();
	}

	function run(fn: () => void) {
		close();
		fn();
	}

	async function copyText(text: string) {
		try {
			await navigator.clipboard.writeText(text);
			toast.success('Copied');
		} catch {
			toast.error("Couldn't copy");
		}
	}
</script>

<svelte:window
	onpointerdowncapture={onpress}
	onkeydown={(e) => {
		toggled = undefined;
		if (e.key === 'Escape') close();
	}}
	onresize={close}
/>

<!-- preventDefault on mousedown: the composer keeps focus (and the phone keyboard stays). -->
<div
	bind:this={el}
	popover="manual"
	role="group"
	aria-label={label}
	onfocusout={(e) => !el.contains(e.relatedTarget as Node | null) && close()}
	onclickcapture={(e) => {
		// It opened under the finger that is still holding the message: letting go picks nothing.
		if (e.detail && !inside) e.stopPropagation();
	}}
	class="fixed inset-auto m-0 flex-col gap-1 rounded-2xl border bg-popover p-1 text-popover-foreground shadow-md select-none open:flex"
	{@attach (node) => node.addEventListener('mousedown', (e) => e.preventDefault())}
>
	{#if react}
		<div class="flex gap-0.5">
			{#each REACTIONS as emoji (emoji)}
				<button
					type="button"
					class="flex size-10 items-center justify-center rounded-full text-xl focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none active:bg-muted"
					aria-label="React {emoji}"
					onclick={() => run(() => react?.(emoji))}
				>
					{emoji}
				</button>
			{/each}
		</div>
	{/if}
	{#each items as item (item.label)}
		<button
			type="button"
			class="flex min-h-10 min-w-40 items-center gap-3 rounded-xl px-3 text-sm hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none active:bg-muted"
			onclick={() => run(item.run)}
		>
			<item.icon class="size-4 text-muted-foreground" />
			{item.label}
		</button>
	{/each}
</div>
