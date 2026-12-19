<script lang="ts">
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';

	let {
		total,
		label,
		pageNo,
		pages,
		go
	}: {
		total: number;
		label: string;
		pageNo: number;
		pages: number;
		go: (p: number) => void;
	} = $props();
</script>

<div class="flex items-center justify-between text-sm text-muted-foreground">
	<span>{total.toLocaleString()} {label} · page {pageNo} of {pages}</span>
	<div class="flex gap-2">
		<Button variant="outline" size="sm" disabled={pageNo <= 1} onclick={() => go(pageNo - 1)}>
			<ChevronLeft />
			Prev
		</Button>
		<Button variant="outline" size="sm" disabled={pageNo >= pages} onclick={() => go(pageNo + 1)}>
			Next
			<ChevronRight />
		</Button>
	</div>
</div>
