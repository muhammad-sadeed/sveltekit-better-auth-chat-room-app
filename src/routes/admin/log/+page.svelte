<script lang="ts">
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { adminLog, adminActions } from '#lib/admin.remote.ts';
	import Pager from '../pager.svelte';
	import { dateTime, fieldCls, pageCount } from '../ui.ts';

	const PER_PAGE = 50;
	const action = $derived(page.url.searchParams.get('action') || undefined);
	const targetUserId = $derived(page.url.searchParams.get('target') || undefined);
	const pageNo = $derived(Math.max(1, Number(page.url.searchParams.get('page')) || 1));

	function go(a: string | undefined, p: number) {
		const sp = new SvelteURLSearchParams();
		if (a) sp.set('action', a);
		if (targetUserId) sp.set('target', targetUserId);
		if (p > 1) sp.set('page', String(p));
		const qs = sp.toString();
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		goto(resolve('/admin/log') + (qs ? `?${qs}` : ''), { replace: true });
	}
</script>

<svelte:boundary>
	{#snippet pending()}
		<Skeleton class="h-96 w-full rounded-xl" />
	{/snippet}

	{@const actions = await adminActions()}
	{@const res = await adminLog({ page: pageNo - 1, action, targetUserId })}
	{@const pages = pageCount(res.total, PER_PAGE)}

	<div class="flex flex-wrap items-center gap-3">
		<select
			class={fieldCls}
			aria-label="Filter by action"
			value={action ?? ''}
			onchange={(e) => go(e.currentTarget.value || undefined, 1)}
		>
			<option value="">All actions</option>
			{#each actions as a (a)}
				<option value={a}>{a}</option>
			{/each}
		</select>
		{#if targetUserId}
			<span class="text-sm text-muted-foreground">
				One user only.
				<a href={resolve('/admin/log')} class="underline underline-offset-4"> Clear </a>
			</span>
		{/if}
	</div>

	<div class="overflow-x-auto rounded-xl border bg-card">
		<table class="w-full text-sm">
			<thead class="border-b text-left text-xs text-muted-foreground">
				<tr>
					<th class="px-4 py-2 font-medium">Time</th>
					<th class="px-4 py-2 font-medium">Action</th>
					<th class="px-4 py-2 font-medium">Admin</th>
					<th class="px-4 py-2 font-medium">Target</th>
					<th class="px-4 py-2 font-medium">Detail</th>
				</tr>
			</thead>
			<tbody>
				{#each res.entries as e (e.id)}
					<tr class="border-b last:border-0 hover:bg-muted/50">
						<td class="px-4 py-2 whitespace-nowrap text-muted-foreground">
							{dateTime.format(new Date(e.at))}
						</td>
						<td class="px-4 py-2 font-mono text-xs">{e.action}</td>
						<td class="px-4 py-2">{e.admin?.name ?? '—'}</td>
						<td class="px-4 py-2">
							{#if e.target}
								<a
									href={resolve('/admin/users/[id]', { id: e.target.id })}
									class="underline underline-offset-4"
								>
									{e.target.name}{e.target.username ? ` (@${e.target.username})` : ''}
								</a>
							{:else}
								—
							{/if}
						</td>
						<td class="max-w-xs px-4 py-2 break-words text-muted-foreground">{e.detail ?? ''}</td>
					</tr>
				{:else}
					<tr>
						<td colspan="5" class="px-4 py-8 text-center text-muted-foreground">No entries.</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	<Pager total={res.total} label="entries" {pageNo} {pages} go={(p) => go(action, p)} />
</svelte:boundary>
