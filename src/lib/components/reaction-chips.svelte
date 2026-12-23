<script lang="ts">
	import { REACTIONS, type Reaction, type Reactions } from '#lib/chat/protocol.ts';

	let {
		reactions,
		name,
		onreact
	}: {
		reactions: Reactions;
		/** Who an id stands for ('' is me). */
		name: (id: string) => string;
		onreact: (emoji: Reaction, on: boolean) => void;
	} = $props();
</script>

<!-- data-slot: Message.Content right-aligns it under my messages. -->
<!-- aria-live off: don't read chips out as new log entries. -->
<div data-slot="reactions" class="flex max-w-full flex-wrap gap-1" aria-live="off">
	{#each REACTIONS as emoji (emoji)}
		{@const ids = reactions[emoji]}
		{#if ids}
			{@const mine = ids.includes('')}
			{@const label = `${emoji} reaction, ${ids.length}: ${ids.map((id) => (id ? name(id) : 'You')).join(', ')}`}
			<button
				type="button"
				onclick={() => onreact(emoji, !mine)}
				class={[
					'flex h-6 animate-in items-center gap-1 rounded-full border px-2 text-xs tabular-nums duration-200 zoom-in-50 focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none motion-reduce:animate-none',
					mine ? 'border-primary/60 bg-primary/10 font-medium' : 'bg-card'
				]}
				aria-pressed={mine}
				aria-label={label}
				title={label}
			>
				<span>{emoji}</span>{ids.length}
			</button>
		{/if}
	{/each}
</div>
