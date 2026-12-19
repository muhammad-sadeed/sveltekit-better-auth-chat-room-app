<script lang="ts">
	import { toast } from '@yusufceng1z/ding-svelte';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { adminSessions, adminRevokeSession } from '#lib/admin.remote.ts';
	import Pager from '../pager.svelte';
	import { dateTime, errMsg, pageCount } from '../ui.ts';

	const PER_PAGE = 25;
	const userId = $derived(page.url.searchParams.get('user') ?? undefined);
	const pageNo = $derived(Math.max(1, Number(page.url.searchParams.get('page')) || 1));
	let busy = $state('');

	function go(p: number) {
		const sp = new SvelteURLSearchParams();
		if (userId) sp.set('user', userId);
		if (p > 1) sp.set('page', String(p));
		const qs = sp.toString();
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		goto(resolve('/admin/sessions') + (qs ? `?${qs}` : ''), { replace: true });
	}

	async function revoke(id: string) {
		if (!confirm('Revoke this session? The device will be signed out.')) return;
		busy = id;
		try {
			await adminRevokeSession(id);
			await adminSessions({ page: pageNo - 1, userId }).refresh();
			toast.success('Session revoked');
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			busy = '';
		}
	}
</script>

{#if userId}
	<p class="text-sm text-muted-foreground">
		Filtered to one user.
		<a href={resolve('/admin/sessions')} class="underline underline-offset-4">Show all</a>
	</p>
{/if}

<svelte:boundary>
	{#snippet pending()}
		<Skeleton class="h-96 w-full rounded-xl" />
	{/snippet}

	{@const res = await adminSessions({ page: pageNo - 1, userId })}
	{@const pages = pageCount(res.total, PER_PAGE)}

	<div class="overflow-x-auto rounded-xl border bg-card">
		<table class="w-full text-sm">
			<thead class="border-b text-left text-xs text-muted-foreground">
				<tr>
					<th class="px-4 py-2 font-medium">User</th>
					<th class="px-4 py-2 font-medium">Created</th>
					<th class="px-4 py-2 font-medium">Expires</th>
					<th class="px-4 py-2 font-medium">IP</th>
					<th class="px-4 py-2 font-medium">User agent</th>
					<th class="px-4 py-2"></th>
				</tr>
			</thead>
			<tbody>
				{#each res.sessions as s (s.id)}
					<tr class="border-b last:border-0 hover:bg-muted/50">
						<td class="px-4 py-2">
							<a
								href={resolve('/admin/users/[id]', { id: s.userId })}
								class="flex min-w-0 flex-col"
							>
								<span class="truncate font-medium">{s.userName}</span>
								<span class="truncate text-xs text-muted-foreground">{s.userEmail}</span>
							</a>
						</td>
						<td class="px-4 py-2 whitespace-nowrap text-muted-foreground">
							{dateTime.format(new Date(s.createdAt))}
						</td>
						<td class="px-4 py-2 whitespace-nowrap text-muted-foreground">
							{dateTime.format(new Date(s.expiresAt))}
						</td>
						<td class="px-4 py-2 font-mono text-xs">{s.ipAddress || '—'}</td>
						<td class="max-w-xs truncate px-4 py-2" title={s.userAgent ?? ''}>
							{s.userAgent || '—'}
						</td>
						<td class="px-4 py-2 text-right">
							<Button
								variant="outline"
								size="sm"
								loading={busy === s.id}
								onclick={() => revoke(s.id)}
							>
								Revoke
							</Button>
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="6" class="px-4 py-8 text-center text-muted-foreground">No sessions.</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	<Pager total={res.total} label="sessions" {pageNo} {pages} {go} />
</svelte:boundary>
