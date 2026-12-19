<script lang="ts">
	import { Trash2 } from '@lucide/svelte';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { adminCollections, adminDocs, adminDeleteDoc } from '#lib/admin.remote.ts';
	import Pager from '../pager.svelte';
	import { errMsg, fieldCls, pageCount } from '../ui.ts';

	const PER_PAGE = 20;
	const PROTECTED = ['user', 'account', 'adminlog', 'reports'];
	const sp = $derived(page.url.searchParams);
	const coll = $derived(sp.get('c') ?? '');
	const id = $derived(sp.get('id') || undefined);
	const field = $derived(sp.get('field') || undefined);
	const value = $derived(sp.get('value') ?? undefined);
	const pageNo = $derived(Math.max(1, Number(sp.get('page')) || 1));

	let idIn = $state(page.url.searchParams.get('id') ?? '');
	let fieldIn = $state(page.url.searchParams.get('field') ?? '');
	let valueIn = $state(page.url.searchParams.get('value') ?? '');
	let busy = $state('');

	function go(p: Record<string, string | number | undefined>) {
		const next = new SvelteURLSearchParams();
		for (const [k, v] of Object.entries(p))
			if (v !== undefined && v !== '' && !(k === 'page' && Number(v) <= 1)) next.set(k, String(v));
		const qs = next.toString();
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		goto(resolve('/admin/database') + (qs ? `?${qs}` : ''), { replace: true, reset: false });
	}

	function pick(c: string) {
		idIn = fieldIn = valueIn = '';
		go({ c });
	}

	function search(e: SubmitEvent) {
		e.preventDefault();
		const f = fieldIn.trim();
		go({
			c: coll,
			id: idIn.trim() || undefined,
			field: f || undefined,
			value: f ? valueIn : undefined
		});
	}

	async function del(docId: string) {
		if (!confirm(`Delete document ${docId} from ${coll}? Cleanup is skipped.`)) return;
		busy = docId;
		try {
			await adminDeleteDoc({ collection: coll, id: docId });
			await Promise.all([
				adminDocs({ collection: coll, page: pageNo - 1, id, field, value }).refresh(),
				adminCollections().refresh()
			]);
			toast.success('Document deleted');
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			busy = '';
		}
	}
</script>

<p class="text-sm text-amber-900 dark:text-amber-200">Raw data. Deleting here skips cleanup.</p>

<svelte:boundary>
	{#snippet pending()}
		<Skeleton class="h-96 w-full rounded-xl" />
	{/snippet}

	{@const cols = await adminCollections()}

	<div class="flex flex-col gap-4 md:flex-row">
		<aside class="md:w-56 md:shrink-0">
			<select
				class="{fieldCls} w-full md:hidden"
				aria-label="Collection"
				value={coll}
				onchange={(e) => pick(e.currentTarget.value)}
			>
				<option value="" disabled>Choose a collection</option>
				{#each cols as c (c.name)}
					<option value={c.name}>{c.name} ({c.count.toLocaleString()})</option>
				{/each}
			</select>
			<ul class="hidden flex-col gap-0.5 md:flex">
				{#each cols as c (c.name)}
					<li>
						<button
							type="button"
							aria-current={coll === c.name ? 'true' : undefined}
							class={[
								'flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-sm transition-colors',
								coll === c.name ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/50'
							]}
							onclick={() => pick(c.name)}
						>
							<span class="truncate">{c.name}</span>
							<span class="text-xs tabular-nums">{c.count.toLocaleString()}</span>
						</button>
					</li>
				{/each}
			</ul>
		</aside>

		<section class="flex min-w-0 flex-1 flex-col gap-3">
			{#if !coll}
				<p class="py-8 text-center text-sm text-muted-foreground">Pick a collection.</p>
			{:else}
				<form class="flex flex-wrap gap-2" onsubmit={search}>
					<Input bind:value={idIn} placeholder="_id" aria-label="Document id" class="w-40" />
					<Input bind:value={fieldIn} placeholder="field" aria-label="Field" class="w-36" />
					<Input bind:value={valueIn} placeholder="value" aria-label="Value" class="w-40" />
					<Button type="submit" variant="outline">Search</Button>
				</form>

				{@const res = await adminDocs({
					collection: coll,
					page: pageNo - 1,
					id,
					field,
					value
				})}
				{@const pages = pageCount(res.total, PER_PAGE)}

				<div class="flex flex-col gap-2">
					{#each res.docs as d (d.id)}
						<details class="rounded-xl border bg-card">
							<summary class="flex cursor-pointer items-center gap-2 px-4 py-2 text-sm">
								<span class="min-w-0 flex-1 truncate font-mono text-xs">{d.id}</span>
								{#if !PROTECTED.includes(coll)}
									<Button
										variant="ghost"
										size="icon-sm"
										aria-label="Delete document"
										title="Delete"
										loading={busy === d.id}
										onclick={(e) => {
											e.preventDefault();
											del(d.id);
										}}
									>
										<Trash2 />
									</Button>
								{/if}
							</summary>
							<pre
								class="max-h-80 overflow-auto border-t px-4 py-2 font-mono text-xs break-words whitespace-pre-wrap">{d.json}</pre>
						</details>
					{:else}
						<p class="py-8 text-center text-sm text-muted-foreground">No documents.</p>
					{/each}
				</div>

				{#if PROTECTED.includes(coll)}
					<p class="text-xs text-muted-foreground">
						{coll === 'user' || coll === 'account'
							? 'Delete users from the Users tab.'
							: 'Kept as the audit trail / evidence: read-only here.'}
					</p>
				{/if}

				<Pager
					total={res.total}
					label="documents"
					{pageNo}
					{pages}
					go={(p) => go({ c: coll, id, field, value, page: p })}
				/>
			{/if}
		</section>
	</div>
</svelte:boundary>
