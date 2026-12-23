<script lang="ts">
	import { toast } from '@yusufceng1z/ding-svelte';
	import { errorMessage } from '#lib/errors.ts';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import Avatar from '#lib/components/avatar.svelte';
	import { blockedPeople, unblockUser } from '#lib/social.remote.ts';

	const people = $derived(await blockedPeople());
	let busy = $state('');

	async function unblock(p: { id: string; username: string }) {
		busy = p.id;
		try {
			await unblockUser(p.id);
			toast.success(`Unblocked @${p.username}`);
		} catch (e) {
			toast.error(errorMessage(e));
		} finally {
			busy = '';
		}
	}
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>Blocked people</Card.Title>
		<Card.Description>
			{people.length
				? "Unblocking doesn't make you friends again"
				: "You haven't blocked anyone. You can from your friends list, a chat or a room"}
		</Card.Description>
	</Card.Header>
	{#if people.length}
		<Card.Content>
			<ul class="flex max-h-80 flex-col gap-3 overflow-y-auto">
				{#each people as p (p.id)}
					<li class="flex shrink-0 items-center gap-3">
						<Avatar name={p.name} />
						<span class="flex min-w-0 flex-1 flex-col">
							<span class="truncate text-sm font-medium">{p.name}</span>
							<span class="truncate text-xs text-muted-foreground">@{p.username}</span>
						</span>
						<Button
							size="sm"
							variant="outline"
							loading={busy === p.id}
							aria-label="Unblock @{p.username}"
							onclick={() => unblock(p)}
						>
							Unblock
						</Button>
					</li>
				{/each}
			</ul>
		</Card.Content>
	{/if}
</Card.Root>
