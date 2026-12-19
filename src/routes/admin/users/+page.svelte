<script lang="ts">
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import Avatar from '#lib/components/avatar.svelte';
	import { adminUsers } from '#lib/admin.remote.ts';

	const PER_PAGE = 25;
	const q = $derived(page.url.searchParams.get('q') ?? '');
	const pageNo = $derived(Math.max(1, Number(page.url.searchParams.get('page')) || 1));
	let input = $state(page.url.searchParams.get('q') ?? '');
	let timer: ReturnType<typeof setTimeout>;

	function go(params: { q?: string; page?: number }) {
		const sp = new SvelteURLSearchParams();
		const nq = params.q ?? q;
		if (nq) sp.set('q', nq);
		if ((params.page ?? 1) > 1) sp.set('page', String(params.page));
		const qs = sp.toString();
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		goto(resolve('/admin/users') + (qs ? `?${qs}` : ''), { replace: true, reset: false });
	}

	function onInput() {
		clearTimeout(timer);
		timer = setTimeout(() => go({ q: input.trim(), page: 1 }), 300);
	}

	const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
</script>

<Input
	type="search"
	bind:value={input}
	oninput={onInput}
	placeholder="Search name, email or username"
	aria-label="Search users"
	class="max-w-sm"
/>

<svelte:boundary>
	{#snippet pending()}
		<Skeleton class="h-96 w-full rounded-xl" />
	{/snippet}

	{@const res = await adminUsers({ q, page: pageNo - 1 })}
	{@const pages = Math.max(1, Math.ceil(res.total / PER_PAGE))}

	<div class="overflow-x-auto rounded-xl border bg-card">
		<table class="w-full text-sm">
			<thead class="border-b text-left text-xs text-muted-foreground">
				<tr>
					<th class="px-4 py-2 font-medium">User</th>
					<th class="px-4 py-2 font-medium">Email</th>
					<th class="px-4 py-2 font-medium">Providers</th>
					<th class="px-4 py-2 text-right font-medium">Sessions</th>
					<th class="px-4 py-2 font-medium">Created</th>
				</tr>
			</thead>
			<tbody>
				{#each res.users as u (u.id)}
					<tr class="border-b last:border-0 hover:bg-muted/50">
						<td class="px-4 py-2">
							<a href={resolve('/admin/users/[id]', { id: u.id })} class="flex items-center gap-3">
								<Avatar name={u.name} image={u.image} />
								<span class="flex min-w-0 flex-col">
									<span class="truncate font-medium">{u.name}</span>
									<span class="truncate text-xs text-muted-foreground">
										{u.username ? `@${u.username}` : 'no username'}
									</span>
								</span>
							</a>
						</td>
						<td class="px-4 py-2">{u.email}</td>
						<td class="px-4 py-2 text-muted-foreground">{u.providers.join(', ')}</td>
						<td class="px-4 py-2 text-right tabular-nums">{u.sessions}</td>
						<td class="px-4 py-2 whitespace-nowrap text-muted-foreground">
							{dateFmt.format(u.createdAt)}
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="5" class="px-4 py-8 text-center text-muted-foreground">No users found.</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	<div class="flex items-center justify-between text-sm text-muted-foreground">
		<span>{res.total.toLocaleString()} users · page {pageNo} of {pages}</span>
		<div class="flex gap-2">
			<Button
				variant="outline"
				size="sm"
				disabled={pageNo <= 1}
				onclick={() => go({ page: pageNo - 1 })}
			>
				<ChevronLeft />
				Prev
			</Button>
			<Button
				variant="outline"
				size="sm"
				disabled={pageNo >= pages}
				onclick={() => go({ page: pageNo + 1 })}
			>
				Next
				<ChevronRight />
			</Button>
		</div>
	</div>
</svelte:boundary>
