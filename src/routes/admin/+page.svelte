<script lang="ts">
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { adminStats } from '#lib/admin.remote.ts';

	function size(n: number | null) {
		if (n === null) return '—';
		const units = ['B', 'KB', 'MB', 'GB', 'TB'];
		let i = 0;
		while (n >= 1024 && i < units.length - 1) {
			n /= 1024;
			i++;
		}
		return `${i ? n.toFixed(1) : n} ${units[i]}`;
	}
</script>

<svelte:boundary>
	{#snippet pending()}
		<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
			{#each [1, 2, 3, 4, 5, 6] as i (i)}
				<Skeleton class="h-20 rounded-xl" />
			{/each}
		</div>
		<Skeleton class="h-64 w-full rounded-xl" />
	{/snippet}

	{@const s = await adminStats()}
	{@const cards = [
		['Users', s.users],
		['DMs', s.dms],
		['Rooms', s.rooms],
		['Open reports', s.reportsOpen],
		['Sessions', s.sessions],
		['Avatars', s.avatars]
	] as const}

	<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
		{#each cards as [label, value] (label)}
			<div class="flex flex-col gap-1 rounded-xl border bg-card p-4">
				<span class="text-xs text-muted-foreground">{label}</span>
				<span class="text-2xl font-semibold tabular-nums">{value.toLocaleString()}</span>
			</div>
		{/each}
	</div>

	<section class="flex flex-col gap-2">
		<h2 class="text-sm font-medium text-muted-foreground">Collections</h2>
		<div class="overflow-x-auto rounded-xl border bg-card">
			<table class="w-full text-sm">
				<thead class="border-b text-left text-xs text-muted-foreground">
					<tr>
						<th class="px-4 py-2 font-medium">Name</th>
						<th class="px-4 py-2 text-right font-medium">Documents</th>
						<th class="px-4 py-2 text-right font-medium">Size</th>
					</tr>
				</thead>
				<tbody>
					{#each s.collections as c (c.name)}
						<tr class="border-b last:border-0">
							<td class="px-4 py-2 font-mono text-xs">{c.name}</td>
							<td class="px-4 py-2 text-right tabular-nums">{c.count.toLocaleString()}</td>
							<td class="px-4 py-2 text-right tabular-nums">{size(c.sizeBytes)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>
</svelte:boundary>
