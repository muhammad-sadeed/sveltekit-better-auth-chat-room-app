<script lang="ts">
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import {
		adminReports,
		adminSetReportStatus,
		adminStats,
		adminDeleteReportedMessage
	} from '#lib/admin.remote.ts';

	const PER_PAGE = 25;
	const status = $derived(page.url.searchParams.get('status') === 'resolved' ? 'resolved' : 'open');
	const pageNo = $derived(Math.max(1, Number(page.url.searchParams.get('page')) || 1));

	function go(s: 'open' | 'resolved', p: number) {
		const sp = new SvelteURLSearchParams({ status: s });
		if (p > 1) sp.set('page', String(p));
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		goto(`${resolve('/admin/reports')}?${sp}`, { replace: true });
	}

	let busy = $state('');
	async function toggle(id: string, to: 'open' | 'resolved') {
		busy = id;
		try {
			await adminSetReportStatus({ id, status: to });
			await Promise.all([
				adminReports({ status, page: pageNo - 1 }).refresh(),
				adminStats().refresh()
			]);
		} catch (e) {
			toast.error((e as { body?: { message?: string } })?.body?.message ?? 'Something went wrong');
		} finally {
			busy = '';
		}
	}

	async function delMsg(id: string) {
		if (!confirm('Delete the reported message from the conversation?')) return;
		busy = id;
		try {
			await adminDeleteReportedMessage(id);
			await adminReports({ status, page: pageNo - 1 }).refresh();
			toast.success('Message deleted');
		} catch (e) {
			toast.error((e as { body?: { message?: string } })?.body?.message ?? 'Something went wrong');
		} finally {
			busy = '';
		}
	}

	const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
	const kindLabel = { bug: 'Bug', user: 'User', message: 'Message' } as const;
</script>

<div class="flex gap-1" role="group" aria-label="Report status">
	{#each ['open', 'resolved'] as const as s (s)}
		<Button
			variant={status === s ? 'secondary' : 'ghost'}
			size="sm"
			aria-pressed={status === s}
			onclick={() => go(s, 1)}
		>
			{s === 'open' ? 'Open' : 'Resolved'}
		</Button>
	{/each}
</div>

{#snippet who(label: string, p: { id: string; name: string; username: string | null } | null)}
	<span class="text-xs text-muted-foreground">
		{label}:
		{#if p}
			<a
				href={resolve('/admin/users/[id]', { id: p.id })}
				class="font-medium text-foreground underline underline-offset-4"
			>
				{p.name}{p.username ? ` (@${p.username})` : ''}
			</a>
		{:else}
			unknown
		{/if}
	</span>
{/snippet}

{#snippet photo(id: string | null | undefined)}
	{#if id}
		<details class="mt-2">
			<summary class="w-fit cursor-pointer text-sm font-medium">Show photo</summary>
			<img
				src="/api/report-photo/{id}"
				alt="Reported"
				loading="lazy"
				class="mt-2 max-h-80 max-w-full rounded-lg"
			/>
		</details>
	{:else if id === null}
		<p class="mt-2 text-sm text-muted-foreground">
			No photo kept: there was no room for a copy, or it has been deleted.
		</p>
	{/if}
{/snippet}

<svelte:boundary>
	{#snippet pending()}
		<Skeleton class="h-40 w-full rounded-xl" />
		<Skeleton class="h-40 w-full rounded-xl" />
	{/snippet}

	{@const res = await adminReports({ status, page: pageNo - 1 })}
	{@const pages = Math.max(1, Math.ceil(res.total / PER_PAGE))}

	<div class="flex flex-col gap-3">
		{#each res.reports as r (r.id)}
			<article class="flex flex-col gap-3 rounded-xl border bg-card p-4">
				<div class="flex flex-wrap items-center gap-2">
					<span
						class="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground"
					>
						{kindLabel[r.kind]}
					</span>
					<span class="text-sm font-medium capitalize">{r.reason}</span>
					<time
						class="text-xs text-muted-foreground"
						datetime={new Date(r.createdAt).toISOString()}
					>
						{dateFmt.format(r.createdAt)}
					</time>
					<Button
						size="sm"
						variant={r.status === 'open' ? 'default' : 'outline'}
						class="ml-auto"
						loading={busy === r.id}
						onclick={() => toggle(r.id, r.status === 'open' ? 'resolved' : 'open')}
					>
						{r.status === 'open' ? 'Resolve' : 'Reopen'}
					</Button>
				</div>

				<div class="flex flex-wrap gap-x-6 gap-y-1">
					{@render who('Reporter', r.reporter)}
					{#if r.kind !== 'bug'}
						{@render who('Target', r.target)}
					{/if}
				</div>

				{#if r.message}
					<blockquote class="border-l-2 pl-3 text-sm">
						<p class="break-words whitespace-pre-wrap">{r.message.text}</p>
						<footer class="mt-1 text-xs text-muted-foreground">
							{dateFmt.format(r.message.ts)}
						</footer>
						{@render photo(r.message.photo)}
					</blockquote>
					<div class="flex items-center gap-2">
						{#if r.messageDeleted}
							<span class="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
								Message deleted
							</span>
						{:else}
							<Button
								variant="destructive"
								size="sm"
								loading={busy === r.id}
								onclick={() => delMsg(r.id)}
							>
								Delete message
							</Button>
						{/if}
					</div>
				{/if}

				{#if r.messages && !r.messages.length}
					<p class="text-sm text-muted-foreground">No messages to the reporter are kept.</p>
				{:else if r.messages}
					<details>
						<summary class="w-fit cursor-pointer text-sm font-medium">
							Their newest messages to the reporter ({r.messages.length})
						</summary>
						<ul class="mt-2 flex max-h-96 flex-col gap-3 overflow-y-auto border-l-2 pl-3 text-sm">
							{#each r.messages as m, i (i)}
								<li>
									<p class="break-words whitespace-pre-wrap">{m.text}</p>
									<time
										class="text-xs text-muted-foreground"
										datetime={new Date(m.ts).toISOString()}
									>
										{dateFmt.format(m.ts)}
									</time>
									{@render photo(m.photo)}
								</li>
							{/each}
						</ul>
					</details>
				{/if}

				{#if r.kind === 'user' && r.target}
					<div>
						<Button
							variant="outline"
							size="sm"
							href={resolve('/admin/users/[id]', { id: r.target.id })}
						>
							Open user
						</Button>
					</div>
				{/if}

				{#if r.details}
					<p class="text-sm break-words whitespace-pre-wrap">{r.details}</p>
				{/if}

				{#if r.page || r.userAgent}
					<p class="text-xs break-all text-muted-foreground">
						{#if r.page}Page: {r.page}{/if}
						{#if r.page && r.userAgent}
							·
						{/if}
						{#if r.userAgent}{r.userAgent}{/if}
					</p>
				{/if}
			</article>
		{:else}
			<p class="py-8 text-center text-sm text-muted-foreground">No {status} reports.</p>
		{/each}
	</div>

	<div class="flex items-center justify-between text-sm text-muted-foreground">
		<span>{res.total.toLocaleString()} reports · page {pageNo} of {pages}</span>
		<div class="flex gap-2">
			<Button
				variant="outline"
				size="sm"
				disabled={pageNo <= 1}
				onclick={() => go(status, pageNo - 1)}
			>
				<ChevronLeft />
				Prev
			</Button>
			<Button
				variant="outline"
				size="sm"
				disabled={pageNo >= pages}
				onclick={() => go(status, pageNo + 1)}
			>
				Next
				<ChevronRight />
			</Button>
		</div>
	</div>
</svelte:boundary>
