<script lang="ts">
	import { LogOut, Trash2 } from '@lucide/svelte';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { SvelteSet, SvelteURLSearchParams } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import Avatar from '#lib/components/avatar.svelte';
	import { adminUsers, adminBulkUsers, adminStats } from '#lib/admin.remote.ts';
	import Pager from '../pager.svelte';
	import { errMsg, fieldCls, pageCount } from '../ui.ts';

	const PER_PAGE = 25;
	type Tri = 'any' | 'yes' | 'no';
	const sp = $derived(page.url.searchParams);
	const tri = (k: string): Tri =>
		sp.get(k) === 'yes' || sp.get(k) === 'no' ? (sp.get(k) as Tri) : 'any';
	const q = $derived(sp.get('q') ?? '');
	const pageNo = $derived(Math.max(1, Number(sp.get('page')) || 1));
	const date = (k: string) =>
		/^\d{4}-\d{2}-\d{2}$/.test(sp.get(k) ?? '') ? sp.get(k)! : undefined;
	const filter = $derived({
		verified: tri('verified'),
		username: tri('username'),
		provider: (['credential', 'google'].includes(sp.get('provider') ?? '')
			? sp.get('provider')
			: 'any') as 'any' | 'credential' | 'google',
		joinedAfter: date('after'),
		joinedBefore: date('before')
	});

	let input = $state(page.url.searchParams.get('q') ?? '');
	let timer: ReturnType<typeof setTimeout>;
	const selected = new SvelteSet<string>();
	let busy = $state('');

	function go(params: Record<string, string | number | undefined>, keepPage = false) {
		const next = new SvelteURLSearchParams(page.url.search);
		for (const [k, v] of Object.entries(params)) {
			if (v === undefined || v === '' || v === 'any' || (k === 'page' && Number(v) <= 1))
				next.delete(k);
			else next.set(k, String(v));
		}
		if (!keepPage && !('page' in params)) next.delete('page');
		selected.clear();
		const qs = next.toString();
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		goto(resolve('/admin/users') + (qs ? `?${qs}` : ''), { replace: true, reset: false });
	}

	function onInput() {
		clearTimeout(timer);
		timer = setTimeout(() => go({ q: input.trim() }), 300);
	}

	const onSel = (k: string) => (e: Event) =>
		go({ [k]: (e.currentTarget as HTMLSelectElement).value });

	async function bulk(action: 'delete' | 'signout') {
		const ids = [...selected];
		const ask =
			action === 'delete'
				? `Permanently delete ${ids.length} account(s)? This cannot be undone.`
				: `Sign ${ids.length} user(s) out of every device?`;
		if (!confirm(ask)) return;
		busy = action;
		try {
			const r = await adminBulkUsers({ ids, action });
			const skipped = r.skipped.length
				? ` Skipped ${r.skipped.length}: ${r.skipped.map((s) => s.reason).join('; ')}`
				: '';
			(r.skipped.length ? toast.error : toast.success)(`${r.done} done.${skipped}`);
			selected.clear();
			await Promise.all([
				adminUsers({ q, page: pageNo - 1, filter }).refresh(),
				adminStats().refresh()
			]);
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			busy = '';
		}
	}

	const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
</script>

<div class="flex flex-wrap items-end gap-3">
	<Input
		type="search"
		bind:value={input}
		oninput={onInput}
		placeholder="Search name, email or username"
		aria-label="Search users"
		class="max-w-sm"
	/>
	<label class="flex flex-col gap-1 text-xs text-muted-foreground">
		Verified
		<select class={fieldCls} value={filter.verified} onchange={onSel('verified')}>
			<option value="any">Any</option>
			<option value="yes">Yes</option>
			<option value="no">No</option>
		</select>
	</label>
	<label class="flex flex-col gap-1 text-xs text-muted-foreground">
		Username
		<select class={fieldCls} value={filter.username} onchange={onSel('username')}>
			<option value="any">Any</option>
			<option value="yes">Has one</option>
			<option value="no">None</option>
		</select>
	</label>
	<label class="flex flex-col gap-1 text-xs text-muted-foreground">
		Provider
		<select class={fieldCls} value={filter.provider} onchange={onSel('provider')}>
			<option value="any">Any</option>
			<option value="credential">Email</option>
			<option value="google">Google</option>
		</select>
	</label>
	<label class="flex flex-col gap-1 text-xs text-muted-foreground">
		Joined after
		<input
			type="date"
			class={fieldCls}
			value={filter.joinedAfter ?? ''}
			onchange={onSel('after')}
		/>
	</label>
	<label class="flex flex-col gap-1 text-xs text-muted-foreground">
		Joined before
		<input
			type="date"
			class={fieldCls}
			value={filter.joinedBefore ?? ''}
			onchange={onSel('before')}
		/>
	</label>
</div>

{#if selected.size}
	<div class="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-2 text-sm">
		<span class="mr-auto">{selected.size} selected</span>
		<Button
			variant="outline"
			size="sm"
			loading={busy === 'signout'}
			onclick={() => bulk('signout')}
		>
			<LogOut />
			Sign out
		</Button>
		<Button
			variant="destructive"
			size="sm"
			loading={busy === 'delete'}
			onclick={() => bulk('delete')}
		>
			<Trash2 />
			Delete
		</Button>
	</div>
{/if}

<svelte:boundary>
	{#snippet pending()}
		<Skeleton class="h-96 w-full rounded-xl" />
	{/snippet}

	{@const res = await adminUsers({ q, page: pageNo - 1, filter })}
	{@const pages = pageCount(res.total, PER_PAGE)}
	{@const allOn = res.users.length > 0 && res.users.every((u) => selected.has(u.id))}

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
								if (e.currentTarget.checked) res.users.forEach((u) => selected.add(u.id));
								else selected.clear();
							}}
						/>
					</th>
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
							<input
								type="checkbox"
								aria-label={`Select ${u.name}`}
								checked={selected.has(u.id)}
								onchange={(e) =>
									e.currentTarget.checked ? selected.add(u.id) : selected.delete(u.id)}
							/>
						</td>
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
						<td class="px-4 py-2">
							{u.email}
							{#if !u.emailVerified}
								<span class="ml-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
									Unverified
								</span>
							{/if}
						</td>
						<td class="px-4 py-2 text-muted-foreground">{u.providers.join(', ')}</td>
						<td class="px-4 py-2 text-right tabular-nums">{u.sessions}</td>
						<td class="px-4 py-2 whitespace-nowrap text-muted-foreground">
							{dateFmt.format(new Date(u.createdAt))}
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="6" class="px-4 py-8 text-center text-muted-foreground">No users found.</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	<Pager total={res.total} label="users" {pageNo} {pages} go={(p) => go({ page: p }, true)} />
</svelte:boundary>
