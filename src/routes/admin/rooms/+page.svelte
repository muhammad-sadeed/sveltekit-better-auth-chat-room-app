<script lang="ts">
	import { Trash2 } from '@lucide/svelte';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { SvelteSet, SvelteURLSearchParams } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { adminRooms, adminDeleteRooms, adminStats } from '#lib/admin.remote.ts';
	import Pager from '../pager.svelte';
	import { dateTime, errMsg, pageCount } from '../ui.ts';

	const PER_PAGE = 25;
	const q = $derived(page.url.searchParams.get('q') ?? '');
	const pageNo = $derived(Math.max(1, Number(page.url.searchParams.get('page')) || 1));
	let input = $state(page.url.searchParams.get('q') ?? '');
	let timer: ReturnType<typeof setTimeout>;
	const selected = new SvelteSet<string>();
	let busy = $state(false);

	function go(nq: string, p: number) {
		const sp = new SvelteURLSearchParams();
		if (nq) sp.set('q', nq);
		if (p > 1) sp.set('page', String(p));
		selected.clear();
		const qs = sp.toString();
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		goto(resolve('/admin/rooms') + (qs ? `?${qs}` : ''), { replace: true, reset: false });
	}

	function onInput() {
		clearTimeout(timer);
		timer = setTimeout(() => go(input.trim().toUpperCase(), 1), 300);
	}

	async function del(codes: string[]) {
		if (!confirm(`Delete ${codes.length} room(s)? People inside can't rejoin.`)) return;
		busy = true;
		try {
			const r = await adminDeleteRooms({ codes });
			toast.success(`${r.done} room(s) deleted`);
			selected.clear();
			await Promise.all([adminRooms({ page: pageNo - 1, q }).refresh(), adminStats().refresh()]);
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			busy = false;
		}
	}

	const fmt = (t: number | string | null) => (t ? dateTime.format(new Date(t)) : 'never');
</script>

<Input
	type="search"
	bind:value={input}
	oninput={onInput}
	placeholder="Search room code"
	aria-label="Search rooms"
	class="max-w-sm"
/>

{#if selected.size}
	<div class="flex items-center gap-2 rounded-xl border bg-card px-4 py-2 text-sm">
		<span class="mr-auto">{selected.size} selected</span>
		<Button variant="destructive" size="sm" loading={busy} onclick={() => del([...selected])}>
			<Trash2 />
			Delete
		</Button>
	</div>
{/if}

<svelte:boundary>
	{#snippet pending()}
		<Skeleton class="h-96 w-full rounded-xl" />
	{/snippet}

	{@const res = await adminRooms({ page: pageNo - 1, q })}
	{@const pages = pageCount(res.total, PER_PAGE)}
	{@const allOn = res.rooms.length > 0 && res.rooms.every((r) => selected.has(r.code))}

	<div class="overflow-x-auto rounded-xl border bg-card">
		<table class="w-full text-sm">
			<thead class="border-b text-left text-xs text-muted-foreground">
				<tr>
					<th class="w-8 px-4 py-2">
						<input
							type="checkbox"
							aria-label="Select all on page"
							checked={allOn}
							onchange={(e) => {
								if (e.currentTarget.checked) res.rooms.forEach((r) => selected.add(r.code));
								else selected.clear();
							}}
						/>
					</th>
					<th class="px-4 py-2 font-medium">Code</th>
					<th class="px-4 py-2 font-medium">Owner</th>
					<th class="px-4 py-2 font-medium">Created</th>
					<th class="px-4 py-2 font-medium">Last used</th>
					<th class="px-4 py-2"></th>
				</tr>
			</thead>
			<tbody>
				{#each res.rooms as r (r.code)}
					<tr class="border-b last:border-0 hover:bg-muted/50">
						<td class="px-4 py-2">
							<input
								type="checkbox"
								aria-label={`Select ${r.code}`}
								checked={selected.has(r.code)}
								onchange={(e) =>
									e.currentTarget.checked ? selected.add(r.code) : selected.delete(r.code)}
							/>
						</td>
						<td class="px-4 py-2 font-mono text-xs">{r.code}</td>
						<td class="px-4 py-2">
							<a
								href={resolve('/admin/users/[id]', { id: r.ownerId })}
								class="underline underline-offset-4"
							>
								{r.ownerName || r.ownerId}
							</a>
						</td>
						<td class="px-4 py-2 whitespace-nowrap text-muted-foreground">{fmt(r.createdAt)}</td>
						<td class="px-4 py-2 whitespace-nowrap text-muted-foreground">{fmt(r.lastUsedAt)}</td>
						<td class="px-4 py-2 text-right">
							<Button
								variant="ghost"
								size="icon-sm"
								aria-label={`Delete ${r.code}`}
								title="Delete"
								disabled={busy}
								onclick={() => del([r.code])}
							>
								<Trash2 />
							</Button>
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="6" class="px-4 py-8 text-center text-muted-foreground">No rooms.</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	<Pager total={res.total} label="rooms" {pageNo} {pages} go={(p) => go(q, p)} />
</svelte:boundary>
