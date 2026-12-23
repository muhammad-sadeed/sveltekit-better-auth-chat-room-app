<script lang="ts">
	import { ArrowLeft, ImageOff, LogOut, Trash2, UserPen } from '@lucide/svelte';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import Avatar from '#lib/components/avatar.svelte';
	import {
		adminUser,
		adminDeleteUser,
		adminRevokeSessions,
		adminResetUsername,
		adminRemoveAvatar,
		adminRevokeSession
	} from '#lib/admin.remote.ts';

	let { params } = $props();

	let busy = $state('');
	const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

	async function act(key: string, ask: string, fn: () => Promise<unknown>, done: string) {
		if (!confirm(ask)) return;
		busy = key;
		try {
			await fn();
			if (key === 'delete') {
				toast.success(done);
				await goto(resolve('/admin/users'));
				return;
			}
			await adminUser(params.id).refresh();
			toast.success(done);
		} catch (e) {
			toast.error((e as { body?: { message?: string } })?.body?.message ?? 'Something went wrong');
		} finally {
			busy = '';
		}
	}
</script>

<div>
	<Button variant="ghost" size="sm" href="/admin/users" class="-ml-2 text-muted-foreground">
		<ArrowLeft />
		Users
	</Button>
</div>

<svelte:boundary>
	{#snippet pending()}
		<Skeleton class="h-64 w-full rounded-xl" />
	{/snippet}

	{#snippet failed()}
		<p class="text-sm text-muted-foreground">User not found.</p>
	{/snippet}

	{@const u = await adminUser(params.id)}
	{@const label = u.username ? `@${u.username}` : u.email}

	<section class="flex flex-col gap-4 rounded-xl border bg-card p-5">
		<div class="flex items-center gap-4">
			<Avatar name={u.name} image={u.image} class="size-16 text-xl" />
			<div class="flex min-w-0 flex-col">
				<span class="truncate text-lg font-semibold">{u.name}</span>
				<span class="truncate text-sm text-muted-foreground">
					{u.username ? `@${u.username}` : 'no username'}
				</span>
			</div>
		</div>

		<dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
			{#each [['ID', u.id], ['Email', `${u.email}${u.emailVerified ? ' (verified)' : ' (unverified)'}`], ['Providers', u.providers.join(', ') || '—'], ['Created', dateFmt.format(u.createdAt)], ['Last seen', u.lastSeen ? dateFmt.format(u.lastSeen) : 'never'], ['Friends', String(u.friends)], ['Rooms', String(u.rooms)], ['Reports against', String(u.reportsAgainst)], ['Reports filed', String(u.reportsBy)], ['Blocked by', String(u.blockedBy)]] as [k, v] (k)}
				<div class="flex flex-col">
					<dt class="text-xs text-muted-foreground">{k}</dt>
					<dd class="break-all">{v}</dd>
				</div>
			{/each}
		</dl>
	</section>

	<section class="flex flex-col gap-2">
		<h2 class="text-sm font-medium text-muted-foreground">Sessions ({u.sessions.length})</h2>
		<div class="overflow-x-auto rounded-xl border bg-card">
			<table class="w-full text-sm">
				<thead class="border-b text-left text-xs text-muted-foreground">
					<tr>
						<th class="px-4 py-2 font-medium">User agent</th>
						<th class="px-4 py-2 font-medium">IP</th>
						<th class="px-4 py-2 font-medium">Created</th>
						<th class="px-4 py-2 font-medium">Expires</th>
						<th class="px-4 py-2"></th>
					</tr>
				</thead>
				<tbody>
					{#each u.sessions as s (s.id)}
						<tr class="border-b last:border-0">
							<td class="max-w-xs truncate px-4 py-2" title={s.userAgent}>{s.userAgent || '—'}</td>
							<td class="px-4 py-2 font-mono text-xs">{s.ipAddress || '—'}</td>
							<td class="px-4 py-2 whitespace-nowrap text-muted-foreground">
								{dateFmt.format(s.createdAt)}
							</td>
							<td class="px-4 py-2 whitespace-nowrap text-muted-foreground">
								{dateFmt.format(s.expiresAt)}
							</td>
							<td class="px-4 py-2 text-right">
								<Button
									variant="outline"
									size="sm"
									loading={busy === `s${s.id}`}
									onclick={() =>
										act(
											`s${s.id}`,
											'Revoke this session?',
											() => adminRevokeSession(s.id),
											'Session revoked'
										)}
								>
									Revoke
								</Button>
							</td>
						</tr>
					{:else}
						<tr>
							<td colspan="5" class="px-4 py-6 text-center text-muted-foreground">No sessions.</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>

	<section class="flex flex-wrap gap-2">
		<Button
			variant="outline"
			loading={busy === 'sessions'}
			onclick={() =>
				act(
					'sessions',
					`Sign ${label} out of every device?`,
					() => adminRevokeSessions(u.id),
					'Signed out everywhere'
				)}
		>
			<LogOut />
			Sign out everywhere
		</Button>
		<Button
			variant="outline"
			loading={busy === 'username'}
			onclick={() =>
				act(
					'username',
					`Reset the username of ${label}? They will have to pick a new one.`,
					() => adminResetUsername(u.id),
					'Username reset'
				)}
		>
			<UserPen />
			Reset username
		</Button>
		{#if u.image}
			<Button
				variant="outline"
				loading={busy === 'avatar'}
				onclick={() =>
					act(
						'avatar',
						`Remove the avatar of ${label}?`,
						() => adminRemoveAvatar(u.id),
						'Avatar removed'
					)}
			>
				<ImageOff />
				Remove avatar
			</Button>
		{/if}
		<Button
			variant="destructive"
			loading={busy === 'delete'}
			onclick={() =>
				act(
					'delete',
					`Permanently delete the account of ${label} (${u.email})? This cannot be undone.`,
					() => adminDeleteUser(u.id),
					'Account deleted'
				)}
		>
			<Trash2 />
			Delete account
		</Button>
	</section>
</svelte:boundary>
