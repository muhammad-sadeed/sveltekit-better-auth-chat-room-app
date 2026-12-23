<script lang="ts">
	import type { HTMLTextareaAttributes } from 'svelte/elements';
	import { cn } from '#lib/utils.js';

	// The message box: looks like ui/input, grows to about six lines, then scrolls.
	// With a mouse Enter sends and Shift+Enter adds a line; on touch Enter adds a line and the send
	// button sends. Ctrl/Cmd+Enter always sends (tablets with a keyboard).
	let {
		value = $bindable(''),
		ref = $bindable(null),
		class: className,
		onkeydown,
		...rest
	}: HTMLTextareaAttributes & { value?: string; ref?: HTMLTextAreaElement | null } = $props();

	let width = $state(0);

	// By hand: Safari and Firefox don't all have `field-sizing`.
	$effect(() => {
		void value;
		void width; // wrapping changes with it
		if (!ref) return;
		ref.style.height = 'auto';
		if (value) ref.style.height = `${ref.scrollHeight + ref.offsetHeight - ref.clientHeight}px`;
	});

	function keydown(e: KeyboardEvent & { currentTarget: EventTarget & HTMLTextAreaElement }) {
		// Confirming an IME candidate is not a send (Safari reports keyCode 229, not isComposing).
		if (e.isComposing || e.keyCode === 229) return;
		onkeydown?.(e);
		if (e.defaultPrevented || e.key !== 'Enter') return;
		const mouse = matchMedia('(hover: hover) and (pointer: fine)').matches;
		if (e.ctrlKey || e.metaKey || (mouse && !e.shiftKey)) {
			e.preventDefault();
			e.currentTarget.form?.requestSubmit();
		}
	}
</script>

<textarea
	bind:this={ref}
	bind:value
	bind:clientWidth={width}
	rows="1"
	enterkeyhint="enter"
	data-slot="input"
	class={cn(
		'max-h-40 min-h-10 w-full min-w-0 resize-none rounded-[1.25rem] border border-transparent bg-input/50 px-3 py-[7px] text-base leading-6 transition-[color,box-shadow,background-color] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50 md:pointer-fine:py-[9px] md:pointer-fine:text-sm md:pointer-fine:leading-5',
		className
	)}
	onkeydown={keydown}
	{...rest}></textarea>
